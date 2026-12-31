import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import path from 'path';
import { fileURLToPath } from 'url';
import * as schema from './schema.js';
import { config } from '../config.js';
import { poolSizing } from './poolSizing.js';
import { databaseConnection } from './ssl.js';
import { migrateLedgerAndMaterializedBalances } from '../scripts/migrate_ledger_and_materialized_balances.js';
import { installOpeningCarryTrigger, ensureOpeningCarryTrigger, OPENING_CARRY_TRIGGER } from './openingCarry.js';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isRemoteDb = Boolean(
  config.databaseUrl && (
    config.databaseUrl.includes('supabase.co') ||
    config.databaseUrl.includes('supabase.com') ||
    config.databaseUrl.includes('pooler.supabase.com') ||
    config.databaseUrl.includes('sslmode=require') ||
    (config.isProduction && !config.databaseUrl.includes('localhost') && !config.databaseUrl.includes('127.0.0.1'))
  )
);

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

/** Connection settings shared by the pool and any one-off client (e.g. the salary job's lock). */
export const connectionOptions = databaseConnection(config.databaseUrl, {
  remote: isRemoteDb,
  caCert: process.env.DATABASE_CA_CERT
});

export const pool = new Pool({
  ...connectionOptions,
  ...poolSizing({ serverless: isServerless, production: config.isProduction })
});

// A dropped connection is reported as an 'error' event, which stops the process when
// nobody listens. The pool replaces the connection, and the query in flight fails by itself.
const logLostConnection = (err) => console.warn('Database connection lost:', err.message);
pool.on('error', logLostConnection);
pool.on('connect', (client) => client.on('error', logLostConnection));

const rootDb = drizzle(pool, { schema });

/**
 * Database transactions for multi-step money updates.
 *
 * withTransaction(fn) runs fn on one connection inside BEGIN/COMMIT, and rolls
 * everything back if fn throws. While it runs, `db` and `query` below use that
 * connection, so the services' existing code joins the transaction without
 * passing a handle around. A nested withTransaction (or db.transaction) joins
 * the outer one.
 *
 * Inside a transaction a failed statement aborts the whole transaction, so code
 * that catches a database error and carries on must run the risky part through
 * savepoint(fn), which undoes just that part.
 */
const txContext = new AsyncLocalStorage();
const savepointLevel = new AsyncLocalStorage();

export function inTransaction() {
  return Boolean(txContext.getStore());
}

export async function withTransaction(fn) {
  if (txContext.getStore()) return fn();
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const ctx = { db: drizzle(client, { schema }), client, lockedUsers: new Set(), savepoints: 0, savepointRoot: { queue: Promise.resolve() } };
    const result = await txContext.run(ctx, fn);
    // Postgres answers COMMIT with ROLLBACK when a statement inside failed and the
    // error was caught: report that instead of returning as if it were saved.
    const commit = await client.query('COMMIT');
    if (commit.command === 'ROLLBACK') {
      throw new Error('Transaction was rolled back: a database error inside it was caught but not run through savepoint()');
    }
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw err;
  } finally {
    // A connection that could not roll back is dropped rather than reused
    client.release(broken);
  }
}

/**
 * Runs fn so that a database error inside it undoes only its own statements.
 *
 * Savepoints form a stack on the one connection, so two started side by side
 * (Promise.all) would release each other. Calls at the same level therefore
 * take turns; a savepoint opened inside fn nests under this one.
 */
export async function savepoint(fn) {
  const ctx = txContext.getStore();
  if (!ctx) return fn();
  const level = savepointLevel.getStore() || ctx.savepointRoot;
  const previous = level.queue;
  let done;
  level.queue = new Promise((resolve) => { done = resolve; });
  await previous;
  const name = `sp_${++ctx.savepoints}`;
  try {
    await ctx.client.query(`SAVEPOINT ${name}`);
    try {
      const result = await savepointLevel.run({ queue: Promise.resolve() }, fn);
      await ctx.client.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (err) {
      await ctx.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
      await ctx.client.query(`RELEASE SAVEPOINT ${name}`);
      throw err;
    }
  } finally {
    done();
  }
}

/**
 * Makes one user's writes take turns: the lock is held until the open transaction ends.
 *
 * Two saves at the same moment each worked out balances, "salary already logged" and
 * "left to refund" from a state that didn't include the other, so balances drifted and
 * salaries or refunds went in twice. A no-op outside a transaction, and when this
 * transaction already holds the lock. Different users never wait for each other.
 */
export async function lockUserWrites(userId) {
  const ctx = txContext.getStore();
  if (!ctx || typeof userId !== 'string' || !userId || ctx.lockedUsers.has(userId)) return;
  ctx.lockedUsers.add(userId);
  await ctx.client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`budget-user-writes:${userId}`]);
}

/** One transaction in which the user's other writes wait (see lockUserWrites). */
export function withUserTransaction(userId, fn) {
  return withTransaction(async () => {
    await lockUserWrites(userId);
    return fn();
  });
}

/** pool.query, or the open transaction's connection when there is one. */
export function query(text, params) {
  const ctx = txContext.getStore();
  return (ctx ? ctx.client : pool).query(text, params);
}

/**
 * Wraps the named methods of a service object so each call is one transaction, run
 * one at a time per user. Every wrapped method takes the user's id as its first argument.
 * @param {object} service
 * @param {string[]} methodNames
 */
export function transactional(service, methodNames) {
  for (const name of methodNames) {
    const original = service[name];
    if (typeof original !== 'function') throw new Error(`transactional: ${name} is not a method`);
    service[name] = function transactionalMethod(...args) {
      return withUserTransaction(args[0], () => original.apply(this, args));
    };
  }
  return service;
}

export const db = new Proxy(rootDb, {
  get(target, prop) {
    // db.transaction(fn) joins the ambient transaction (or opens one) and hands fn the same db
    if (prop === 'transaction') return (fn) => withTransaction(() => fn(db));
    const source = txContext.getStore()?.db || target;
    const value = Reflect.get(source, prop, source);
    return typeof value === 'function' ? value.bind(source) : value;
  }
});

export async function healPrematurelyClosedMonths() {
  try {
    const res = await pool.query(`
      UPDATE months 
      SET is_closed = false, closed_at = NULL, closing_balances = NULL 
      WHERE is_closed = true 
        AND (
          end_date >= TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
          OR (end_date IS NULL AND (year > EXTRACT(YEAR FROM CURRENT_DATE) OR (year = EXTRACT(YEAR FROM CURRENT_DATE) AND month >= EXTRACT(MONTH FROM CURRENT_DATE))))
          OR (year = EXTRACT(YEAR FROM CURRENT_DATE) AND month = EXTRACT(MONTH FROM CURRENT_DATE))
        );
    `);
    if (res.rowCount > 0) {
      console.log(`Auto-healed ${res.rowCount} prematurely closed active month(s) to open status.`);
    }
  } catch (err) {
    console.warn('Could not run healPrematurelyClosedMonths:', err.message);
  }
}

export async function pruneEmptyFutureMonths() {
  try {
    // 1. Reassign any goals from ghost future months that have no items/transactions to active current month
    await pool.query(`
      UPDATE goals g
      SET month_id = m_curr.id
      FROM months m_future
      JOIN months m_curr ON m_curr.user_id = m_future.user_id 
        AND (
          (m_curr.start_date <= TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD') AND m_curr.end_date >= TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD'))
          OR (m_curr.year = EXTRACT(YEAR FROM CURRENT_DATE) AND m_curr.month = EXTRACT(MONTH FROM CURRENT_DATE))
        )
      WHERE g.month_id = m_future.id
        AND (
          m_future.start_date > TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
          OR (m_future.year > EXTRACT(YEAR FROM CURRENT_DATE) OR (m_future.year = EXTRACT(YEAR FROM CURRENT_DATE) AND m_future.month > EXTRACT(MONTH FROM CURRENT_DATE)))
        )
        AND NOT EXISTS (SELECT 1 FROM items WHERE items.month_id = m_future.id)
        AND NOT EXISTS (SELECT 1 FROM month_account_openings WHERE month_account_openings.month_id = m_future.id);
    `);

    // 2. Only delete genuinely empty ghost future months:
    // A ghost future month has NO user items, NO manual transactions, and NO account openings.
    const res = await pool.query(`
      DELETE FROM months 
      WHERE (
        start_date > TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
        OR (year > EXTRACT(YEAR FROM CURRENT_DATE) OR (year = EXTRACT(YEAR FROM CURRENT_DATE) AND month > EXTRACT(MONTH FROM CURRENT_DATE)))
      )
      AND NOT EXISTS (
        SELECT 1 FROM items WHERE items.month_id = months.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM month_account_openings WHERE month_account_openings.month_id = months.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM transactions 
        WHERE transactions.month_id = months.id 
          AND transactions.origin != 'salary'
      );
    `);
    if (res.rowCount > 0) {
      console.log(`Pruned ${res.rowCount} premature empty ghost future month(s).`);
    }
  } catch (err) {
    console.warn('Could not run pruneEmptyFutureMonths:', err.message);
  }
}

export async function syncPlannedItemsToTransactions() {
  try {
    const res = await pool.query(`
      INSERT INTO "transactions" (
        "id", "user_id", "month_id", "name", "status", "origin", "amount", "date", 
        "planned_amount", "planned_date", "category", "note", "is_income", "account_id", 
        "planned_item_id", "legacy_item_id", "created_at", "updated_at"
      )
      SELECT 
        gen_random_uuid(), i."user_id", i."month_id", i."name", 
        CASE WHEN i."is_paid" = true THEN 'successful' ELSE 'planned' END,
        'planned', i."amount", i."date", i."amount", i."date",
        COALESCE(i."category", 'General'), '', COALESCE(i."is_income", false), i."account_id",
        i."id", i."id", i."created_at", i."updated_at"
      FROM "items" i
      WHERE NOT EXISTS (
        SELECT 1 FROM "transactions" tx 
        WHERE tx."planned_item_id" = i."id" OR tx."legacy_item_id" = i."id"
      );
    `);
    if (res.rowCount > 0) {
      console.log(`Synced ${res.rowCount} planned item(s) from items table to transactions table.`);
    }
  } catch (err) {
    console.warn('Could not run syncPlannedItemsToTransactions:', err.message);
  }
}

export async function syncTransferSchema() {
  try {
    await pool.query(`
      ALTER TABLE "transactions" 
      ADD COLUMN IF NOT EXISTS "destination_account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL;
      
      CREATE INDEX IF NOT EXISTS "idx_transactions_dest_account" ON "transactions" ("destination_account_id");
    `);

    const checkTransfers = await pool.query(`
      SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'transfers');
    `);

    if (checkTransfers.rows[0].exists) {
      const res = await pool.query(`
        INSERT INTO "transactions" (
          "id",
          "user_id",
          "month_id",
          "name",
          "status",
          "origin",
          "amount",
          "date",
          "category",
          "note",
          "is_income",
          "account_id",
          "destination_account_id",
          "transfer_id",
          "created_at",
          "updated_at"
        )
        SELECT
          gen_random_uuid(),
          t."user_id",
          t."month_id",
          'Inter-Account Transfer',
          'successful',
          'transfer',
          t."amount",
          t."date",
          'Transfer',
          COALESCE(t."note", ''),
          false,
          t."source_account_id",
          t."destination_account_id",
          t."id",
          t."created_at",
          t."updated_at"
        FROM "transfers" t
        WHERE NOT EXISTS (
          SELECT 1 FROM "transactions" tx WHERE tx."transfer_id" = t."id"
        );
      `);
      if (res.rowCount > 0) {
        console.log(`Auto-backfilled ${res.rowCount} transfer(s) into transactions table with origin='transfer'.`);
      }
    }
  } catch (err) {
    console.warn('Could not run syncTransferSchema:', err.message);
  }
}

/**
 * Held & Lent money (ADR 0069): the person_funds table and the transactions.person_fund_id link.
 * Idempotent, so it is safe on every boot.
 */
export async function syncPersonFundsSchema() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "person_funds" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "person_name" text NOT NULL,
        "direction" text NOT NULL,
        "note" text DEFAULT '' NOT NULL,
        "expected_settle_date" text,
        "status" text DEFAULT 'open' NOT NULL,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE INDEX IF NOT EXISTS "idx_person_funds_user" ON "person_funds" ("user_id", "status");

      ALTER TABLE "transactions"
      ADD COLUMN IF NOT EXISTS "person_fund_id" uuid REFERENCES "person_funds"("id") ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS "idx_transactions_person_fund" ON "transactions" ("person_fund_id");
    `);

    const constraints = [
      `ALTER TABLE "person_funds" ADD CONSTRAINT "chk_person_fund_direction" CHECK (direction IN ('held', 'lent'))`,
      `ALTER TABLE "person_funds" ADD CONSTRAINT "chk_person_fund_status" CHECK (status IN ('open', 'settled'))`
    ];
    for (const sql of constraints) {
      try {
        await pool.query(sql);
      } catch (e) {
        if (e.code !== '42710') console.warn('Constraint check note:', e.message);
      }
    }
  } catch (err) {
    console.warn('Could not run syncPersonFundsSchema:', err.message);
  }
}

/**
 * Credit cards (ADR 0070): card columns on accounts, the card_statements table,
 * and 'credit_card' in the account type check. Idempotent, so it is safe on every boot.
 */
/**
 * Recurring plans: their day of the month, series and Fixed/Variable mode.
 * "scheduled" rows (no month yet) are first occurrences held for a later cycle.
 */
export async function syncRecurringPlanSchema() {
  await pool.query(`
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "recurrence_day" integer;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "series_id" uuid;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "is_fixed" boolean DEFAULT true NOT NULL;
    CREATE INDEX IF NOT EXISTS "idx_transactions_series" ON "transactions" ("user_id", "series_id");
  `);
}

/** Optional place tag on entries. Nullable, no default, so adding it is a metadata-only change. Idempotent. */
export async function syncEntryLocationSchema() {
  await pool.query(`
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "location" text;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "location_lat" double precision;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "location_lng" double precision;
  `);
}

/** The number every login must match (ADR 0081). Constant default, so adding it is a metadata-only change. Idempotent. */
export async function syncSessionVersionSchema() {
  await pool.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" integer DEFAULT 0 NOT NULL;`);
}

/**
 * Gmail connections for bank emails (ADR 0105). Only adds a table. Idempotent. The lock is held for
 * the whole query: two servers starting together would otherwise both create it, and one would fail.
 */
export async function syncGmailSchema() {
  await pool.query(`
    SELECT pg_advisory_xact_lock(hashtextextended('schema:gmail_connections', 0));
    CREATE TABLE IF NOT EXISTS "gmail_connections" (
      "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
      "email" text NOT NULL,
      "refresh_token_enc" text NOT NULL,
      "status" text DEFAULT 'active' NOT NULL,
      "connected_at" timestamp with time zone DEFAULT now() NOT NULL,
      "checked_until" timestamp with time zone DEFAULT now() NOT NULL,
      "last_checked_at" timestamp with time zone,
      CONSTRAINT "chk_gmail_status" CHECK (status IN ('active', 'broken'))
    );
    ALTER TABLE "gmail_connections" ENABLE ROW LEVEL SECURITY;
  `);
}

/** Email codes and when an email was confirmed (ADR 0092). Only adds a table and a nullable column. Idempotent. */
export async function syncEmailCodesSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "email_codes" (
      "key" text PRIMARY KEY,
      "email" text NOT NULL,
      "code_hash" text NOT NULL,
      "attempts" integer DEFAULT 0 NOT NULL,
      "expires_at" timestamp with time zone NOT NULL
    );
    ALTER TABLE "email_codes" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp with time zone;
  `);
}

/** A connected Google account, and accounts without a password (ADR 0107). Nullable columns only. Idempotent. */
export async function syncGoogleSignInSchema() {
  await pool.query(`
    ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "google_email" text;
    ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;
    ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "google_sub" text CONSTRAINT "users_google_sub_unique" UNIQUE;
  `);
}

/** Profiles and following (ADR 0094). Only adds tables. Idempotent. */
export async function syncProfilesSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "profiles" (
      "user_id" uuid PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
      "handle" text NOT NULL UNIQUE,
      "name" text NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE TABLE IF NOT EXISTS "follows" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "follower_id" uuid NOT NULL REFERENCES "profiles"("user_id") ON DELETE CASCADE,
      "followed_id" uuid NOT NULL REFERENCES "profiles"("user_id") ON DELETE CASCADE,
      "status" text DEFAULT 'pending' NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "chk_follow_status" CHECK (status IN ('pending', 'accepted')),
      CONSTRAINT "chk_follow_not_self" CHECK (follower_id <> followed_id)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_follows_pair" ON "follows" ("follower_id", "followed_id");
    CREATE INDEX IF NOT EXISTS "idx_follows_followed" ON "follows" ("followed_id");
    CREATE TABLE IF NOT EXISTS "follow_records" (
      "person_fund_id" uuid PRIMARY KEY REFERENCES "person_funds"("id") ON DELETE CASCADE,
      "follow_id" uuid NOT NULL REFERENCES "follows"("id") ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS "idx_follow_records_follow" ON "follow_records" ("follow_id");
    ALTER TABLE "profiles" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "follows" ENABLE ROW LEVEL SECURITY;
    ALTER TABLE "follow_records" ENABLE ROW LEVEL SECURITY;
  `);
}

/** Holdings for the balance sheet (ADR 0098). Only adds a table. Idempotent. */
export async function syncHoldingsSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "holdings" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "kind" text NOT NULL,
      "type" text NOT NULL,
      "name" text NOT NULL,
      "value" bigint NOT NULL,
      "valued_on" text NOT NULL,
      "monthly_income" bigint DEFAULT 0 NOT NULL,
      "rate" double precision,
      "covers_entries_to" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "chk_holding_kind" CHECK (kind IN ('investment', 'asset', 'loan')),
      CONSTRAINT "chk_holding_value" CHECK (value >= 0 AND monthly_income >= 0)
    );
    CREATE INDEX IF NOT EXISTS "idx_holdings_user" ON "holdings" ("user_id");
    ALTER TABLE "holdings" ENABLE ROW LEVEL SECURITY;
  `);
}

/** Entries linked to a holding, and what it cost (ADR 0101). Nullable columns: metadata-only. Idempotent. */
export async function syncHoldingMovesSchema() {
  await pool.query(`
    ALTER TABLE "holdings" ADD COLUMN IF NOT EXISTS "cost" bigint;
    ALTER TABLE "holdings" ADD COLUMN IF NOT EXISTS "value_set_at" timestamp with time zone;
    ALTER TABLE "holdings" ADD COLUMN IF NOT EXISTS "closed_move_id" uuid;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "holding_id" uuid;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "holding_role" text;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "holding_move_id" uuid;
    ALTER TABLE "transactions" ADD COLUMN IF NOT EXISTS "holding_at" timestamp with time zone;
    CREATE INDEX IF NOT EXISTS "idx_transactions_holding" ON "transactions" ("holding_id") WHERE "holding_id" IS NOT NULL;
  `);
}

/** A goal may have no month (ADR 0082). Only drops a constraint, so no row changes. Idempotent. */
export async function syncGoalWithoutMonthSchema() {
  await pool.query(`ALTER TABLE "goals" ALTER COLUMN "month_id" DROP NOT NULL;`);
}

/** Transfer hints and the alert-time location on detections. Nullable or defaulted: metadata-only. Idempotent. */
export async function syncDetectionTransferSchema() {
  await pool.query(`
    ALTER TABLE "detections" ADD COLUMN IF NOT EXISTS "is_transfer" boolean DEFAULT false NOT NULL;
    ALTER TABLE "detections" ADD COLUMN IF NOT EXISTS "other_last4" text;
    ALTER TABLE "detections" ADD COLUMN IF NOT EXISTS "other_account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL;
    ALTER TABLE "detections" ADD COLUMN IF NOT EXISTS "location_lat" double precision;
    ALTER TABLE "detections" ADD COLUMN IF NOT EXISTS "location_lng" double precision;
  `);
}

/** Detected Transactions, confirmed banks and capture tokens (ADR 0078). Idempotent. */
export async function syncCaptureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "detections" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "source" text NOT NULL,
      "fingerprint" text NOT NULL,
      "direction" text NOT NULL,
      "amount" bigint NOT NULL,
      "currency" text DEFAULT 'INR' NOT NULL,
      "txn_date" text NOT NULL,
      "received_at" timestamp with time zone NOT NULL,
      "account_id" uuid REFERENCES "accounts"("id") ON DELETE SET NULL,
      "bank_code" text,
      "last4" text,
      "instrument" text,
      "counterparty" text DEFAULT '' NOT NULL,
      "reference" text,
      "balance_after" bigint,
      "status" text DEFAULT 'pending' NOT NULL,
      "merged_into_id" uuid,
      "transaction_id" uuid REFERENCES "transactions"("id") ON DELETE SET NULL,
      "snippet" text DEFAULT '' NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "chk_detection_direction" CHECK (direction IN ('debit', 'credit')),
      CONSTRAINT "chk_detection_status" CHECK (status IN ('pending', 'confirmed', 'ignored', 'merged')),
      CONSTRAINT "chk_detection_amount" CHECK (amount > 0)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_detections_user_fingerprint" ON "detections" ("user_id", "fingerprint");
    CREATE INDEX IF NOT EXISTS "idx_detections_user_status" ON "detections" ("user_id", "status", "received_at");

    CREATE TABLE IF NOT EXISTS "user_banks" (
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "bank_code" text NOT NULL,
      "sender_headers" text[] DEFAULT '{}' NOT NULL,
      "status" text DEFAULT 'tracked' NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "chk_user_bank_status" CHECK (status IN ('tracked', 'ignored'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS "uq_user_banks" ON "user_banks" ("user_id", "bank_code");

    CREATE TABLE IF NOT EXISTS "capture_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "device_name" text DEFAULT '' NOT NULL,
      "revoked_at" timestamp with time zone,
      "last_used_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX IF NOT EXISTS "idx_capture_tokens_user" ON "capture_tokens" ("user_id");
  `);
}

export async function syncCreditCardSchema() {
  try {
    await pool.query(`
      ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "credit_limit" bigint;
      ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "statement_day" integer;
      ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "due_day" integer;
      ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "pay_from_account_id" uuid;

      CREATE TABLE IF NOT EXISTS "card_statements" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
        "cycle_start" text NOT NULL,
        "cycle_end" text NOT NULL,
        "due_date" text NOT NULL,
        "new_spend" bigint DEFAULT 0 NOT NULL,
        "computed_amount" bigint DEFAULT 0 NOT NULL,
        "statement_amount" bigint,
        "minimum_due" bigint,
        "status" text DEFAULT 'draft' NOT NULL,
        "confirmed_at" timestamp with time zone,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        "updated_at" timestamp with time zone DEFAULT now() NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_card_statement_cycle" ON "card_statements" ("account_id", "cycle_end");
      CREATE INDEX IF NOT EXISTS "idx_card_statements_user" ON "card_statements" ("user_id", "account_id");

      ALTER TABLE "accounts" DROP CONSTRAINT IF EXISTS "chk_account_type";
      ALTER TABLE "accounts" ADD CONSTRAINT "chk_account_type" CHECK (type IN ('bank', 'wallet', 'cash', 'credit_card'));
    `);
    const constraints = [
      `ALTER TABLE "accounts" ADD CONSTRAINT "chk_card_statement_day" CHECK (statement_day IS NULL OR statement_day BETWEEN 1 AND 31)`,
      `ALTER TABLE "accounts" ADD CONSTRAINT "chk_card_due_day" CHECK (due_day IS NULL OR due_day BETWEEN 1 AND 31)`,
      `ALTER TABLE "card_statements" ADD CONSTRAINT "chk_card_statement_status" CHECK (status IN ('draft', 'open', 'paid', 'carried'))`
    ];
    for (const sql of constraints) {
      try {
        await pool.query(sql);
      } catch (e) {
        if (e.code !== '42710') console.warn('Constraint check note:', e.message);
      }
    }
  } catch (err) {
    console.warn('Could not run syncCreditCardSchema:', err.message);
  }
}

/**
 * Idempotent writes (middleware/idempotency.js): one row per (user, Idempotency-Key).
 * Idempotent, so it is safe on every boot.
 */
export async function syncIdempotencySchema() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS "idempotency_keys" (
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "key" text NOT NULL,
        "fingerprint" text NOT NULL,
        "state" text DEFAULT 'pending' NOT NULL,
        "status_code" integer,
        "content_type" text,
        "response_body" text,
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        PRIMARY KEY ("user_id", "key")
      );
      CREATE INDEX IF NOT EXISTS "idx_idempotency_keys_created" ON "idempotency_keys" ("created_at");
    `);
    try {
      await pool.query(`ALTER TABLE "idempotency_keys" ADD CONSTRAINT "chk_idempotency_state" CHECK (state IN ('pending', 'done'))`);
    } catch (e) {
      if (e.code !== '42710') console.warn('Constraint check note:', e.message);
    }
  } catch (err) {
    console.warn('Could not run syncIdempotencySchema:', err.message);
  }
}

export async function syncDatabaseNormalFormsAndConstraints() {
  try {
    // 1. De-duplicate any existing rows in month_account_openings before creating unique index
    await pool.query(`
      DELETE FROM month_account_openings a
      USING month_account_openings b
      WHERE a.id < b.id 
        AND a.month_id = b.month_id 
        AND a.account_id = b.account_id;
    `);

    // 2. Create 2NF composite unique index on month_account_openings
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_openings_month_account" 
      ON "month_account_openings" ("month_id", "account_id");
    `);

    // 3. Create BCNF partial unique index for single primary bank account per user
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "uq_user_primary_bank" 
      ON "accounts" ("user_id") 
      WHERE "type" = 'bank' AND "is_primary" = true AND "is_archived" = false;
    `);

    // 4. Create compound index for transactions query optimization
    await pool.query(`
      CREATE INDEX IF NOT EXISTS "idx_transactions_month_origin_status" 
      ON "transactions" ("month_id", "origin", "status");
    `);

    // 5. Add idempotent CHECK constraints
    const constraints = [
      'ALTER TABLE "transactions" ADD CONSTRAINT "chk_tx_distinct_transfer_accounts" CHECK (origin != \'transfer\' OR (account_id IS NOT NULL AND destination_account_id IS NOT NULL AND account_id != destination_account_id))',
      'ALTER TABLE "transfers" ADD CONSTRAINT "chk_transfers_distinct_accounts" CHECK (source_account_id != destination_account_id)',
      'ALTER TABLE "transfers" ADD CONSTRAINT "chk_transfer_amount_positive" CHECK (amount > 0)',
      'ALTER TABLE "months" ADD CONSTRAINT "chk_months_month_range" CHECK (month BETWEEN 1 AND 12)',
      'ALTER TABLE "salary_templates" ADD CONSTRAINT "chk_salary_credit_day_valid" CHECK (expected_credit_day BETWEEN 1 AND 31)',
      'ALTER TABLE "accounts" ADD CONSTRAINT "chk_account_type" CHECK (type IN (\'bank\', \'wallet\', \'cash\', \'credit_card\'))'
    ];

    for (const sql of constraints) {
      try {
        await pool.query(sql);
      } catch (e) {
        if (e.code !== '42710') {
          // 42710 = duplicate_object in postgres, safe to ignore
          console.warn('Constraint check note:', e.message);
        }
      }
    }

    console.log('Database normal forms, composite unique keys, and domain constraints synced successfully.');
  } catch (err) {
    console.warn('Could not run syncDatabaseNormalFormsAndConstraints:', err.message);
  }
}

export const CORE_APP_TABLES = [
  'users',
  'accounts',
  'months',
  'month_account_openings',
  'items',
  'transfers',
  'transactions',
  'goals',
  'salary_templates',
  'settings',
  'person_funds',
  'card_statements',
  'idempotency_keys',
  'email_codes',
  'gmail_connections',
  'profiles',
  'follows',
  'follow_records',
  'holdings'
];

// Supabase serves the public schema over its REST API to the anon and authenticated roles.
// This app never uses that API: the server connects as the table owner, which RLS does not
// restrict (no FORCE). So every table gets RLS on with no policies, and those two roles lose
// their grants, including on tables created later. Tables added after the first bootstrap
// (person_funds, card_statements, idempotency_keys) were missed before, so this runs on every
// cold start too; it only issues statements when something needs fixing.
export async function ensureRowLevelSecurity() {
  const { rows: openTables } = await pool.query(`
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity;
  `);
  for (const { relname } of openTables) {
    try {
      await pool.query(`ALTER TABLE public."${relname.replace(/"/g, '""')}" ENABLE ROW LEVEL SECURITY;`);
      console.log(`[Security] Enabled row level security on public.${relname}`);
    } catch (err) {
      console.warn(`[Security] Could not enable row level security on public.${relname}:`, err.message);
    }
  }

  const { rows: apiRoles } = await pool.query(
    `SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated');`
  );
  for (const { rolname } of apiRoles) {
    try {
      const { rows } = await pool.query(`
        SELECT EXISTS (
          SELECT 1 FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND grantee = $1
        ) AS has_grants;
      `, [rolname]);
      if (!rows[0]?.has_grants) continue;
      await pool.query(`
        REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${rolname};
        REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${rolname};
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM ${rolname};
        ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${rolname};
      `);
      console.log(`[Security] Revoked ${rolname} access to public tables`);
    } catch (err) {
      console.warn(`[Security] Could not revoke ${rolname} access:`, err.message);
    }
  }
}

export async function runMigrations() {
  const migrationsFolder = path.resolve(__dirname, '../../drizzle');
  try {
    // 1. Proactive catalog namespace cleanup: Purge any conflicting views or custom types in public
    for (const table of CORE_APP_TABLES) {
      try {
        const liveTable = await pool.query(`
          SELECT 1 FROM pg_class c 
          JOIN pg_namespace n ON n.oid = c.relnamespace 
          WHERE n.nspname = 'public' AND c.relname = $1 AND c.relkind = 'r';
        `, [table]);

        if (liveTable.rows.length === 0) {
          await pool.query(`DROP VIEW IF EXISTS public."${table}" CASCADE;`);
          await pool.query(`DROP MATERIALIZED VIEW IF EXISTS public."${table}" CASCADE;`);
          await pool.query(`DROP TYPE IF EXISTS public."${table}" CASCADE;`);
        }
      } catch (e) {
        // Safe skip
      }
    }

    // 2. Apply Drizzle migration history
    await migrate(db, { migrationsFolder });
    console.log('PostgreSQL database migrations applied successfully.');

    // 3. Synchronize cross-references and normal forms
    await syncTransferSchema();
    await syncPersonFundsSchema();
    await syncCreditCardSchema();
    await syncIdempotencySchema();
    await syncRecurringPlanSchema();
    await syncEntryLocationSchema();
    await syncCaptureSchema();
    await syncDetectionTransferSchema();
    await syncSessionVersionSchema();
    await syncEmailCodesSchema();
    await syncGmailSchema();
    await syncGoogleSignInSchema();
    await syncProfilesSchema();
    await syncHoldingsSchema();
    await syncHoldingMovesSchema();
    await syncGoalWithoutMonthSchema();
    await syncPlannedItemsToTransactions();
    await syncDatabaseNormalFormsAndConstraints();
    await migrateLedgerAndMaterializedBalances();
    await healPrematurelyClosedMonths();
    await pruneEmptyFutureMonths();
    // Last, so the one-off data syncs above don't shift later months' openings
    await installOpeningCarryTrigger(pool);

    // 4. Supabase defense in depth: RLS on every table, no direct access for anon/authenticated
    await ensureRowLevelSecurity();
  } catch (err) {
    console.error('Failed to apply PostgreSQL migrations:', err);
    throw err;
  }
}

let isInitialized = false;
let initPromise = null;
let lastInitAttemptTime = 0;
const INIT_RETRY_COOLDOWN_MS = 15000;

export function isDatabaseInitialized() {
  return isInitialized;
}

// Account balances follow the ledger through this trigger; without it no write moves a balance.
// Serverless deploys never run runMigrations on an existing database, so install it here.
export async function ensureBalanceTrigger() {
  const { rows } = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_transactions_sync_balance') AS has_balance_trigger;`
  );
  if (!rows[0]?.has_balance_trigger) {
    console.log('[DevOps Auto-Init] Installing the ledger balance trigger and recomputing balances...');
    await migrateLedgerAndMaterializedBalances();
  }
}

/**
 * Everything ensureDatabaseInitialized checks on an existing database, read in
 * one query. Each flag is true when that part is already in place, except the
 * last two, which are true when ensureRowLevelSecurity has work to do.
 */
export async function readSchemaState() {
  const { rows } = await pool.query(`
    SELECT
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'users') AS has_users,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'accounts') AS has_accounts,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'person_fund_id') AS has_person_fund_column,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'accounts' AND column_name = 'statement_day') AS has_card_columns,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'idempotency_keys') AS has_idempotency_keys,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'series_id') AS has_series_column,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'location_lng') AS has_location_column,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'capture_tokens') AS has_capture_tables,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'detections' AND column_name = 'location_lng') AS has_detection_transfer_columns,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'session_version') AS has_session_version,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'email_verified_at') AS has_email_codes,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'gmail_connections') AS has_gmail_connections,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'google_sub') AS has_google_sign_in,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'follow_records') AS has_profiles,
      EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'holdings') AS has_holdings,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'holding_at') AS has_holding_moves,
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'goals' AND column_name = 'month_id' AND is_nullable = 'NO') AS goal_month_required,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_transactions_sync_balance') AS has_balance_trigger,
      EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = $1) AS has_opening_trigger,
      EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
      ) AS has_table_without_rls,
      EXISTS (
        SELECT 1 FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated')
      ) AS api_roles_have_grants;
  `, [OPENING_CARRY_TRIGGER]);
  return rows[0] || {};
}

export async function ensureDatabaseInitialized() {
  if (isInitialized) {
    return;
  }
  if (!config.databaseUrl) {
    return;
  }
  if (initPromise) {
    return initPromise;
  }
  const now = Date.now();
  if (lastInitAttemptTime > 0 && now - lastInitAttemptTime < INIT_RETRY_COOLDOWN_MS) {
    return;
  }

  initPromise = (async () => {
    try {
      lastInitAttemptTime = Date.now();
      // One round trip tells which start-up repairs are needed. On a serverless
      // cold start every query here waits on the single pooled connection, and
      // the first API request waits on all of them, so ask once and only run
      // the repairs that something is missing for.
      const state = await readSchemaState();

      if (!state.has_users || !state.has_accounts) {
        console.log('[DevOps Auto-Init] Core tables not found in public schema. Auto-bootstrapping schema in production...');
        await runMigrations();
        console.log('[DevOps Auto-Init] Database schema bootstrap completed successfully.');
      } else {
        // Existing databases (e.g. serverless deploys that never run runMigrations):
        // add the schema the ORM now selects, before any query uses it.
        if (!state.has_person_fund_column) {
          console.log('[DevOps Auto-Init] Adding Held & Lent schema (person_funds)...');
          await syncPersonFundsSchema();
        }
        if (!state.has_card_columns) {
          console.log('[DevOps Auto-Init] Adding credit card schema (card_statements)...');
          await syncCreditCardSchema();
        }
        if (!state.has_idempotency_keys) {
          console.log('[DevOps Auto-Init] Adding idempotency_keys table...');
          await syncIdempotencySchema();
        }
        if (!state.has_series_column) {
          console.log('[DevOps Auto-Init] Adding recurring plan columns...');
          await syncRecurringPlanSchema();
        }
        if (!state.has_location_column) {
          console.log('[DevOps Auto-Init] Adding entry location column...');
          await syncEntryLocationSchema();
        }
        if (!state.has_capture_tables) {
          console.log('[DevOps Auto-Init] Adding capture schema (detections)...');
          await syncCaptureSchema();
        }
        if (!state.has_detection_transfer_columns) {
          console.log('[DevOps Auto-Init] Adding detection transfer and location columns...');
          await syncDetectionTransferSchema();
        }
        if (!state.has_session_version) {
          console.log('[DevOps Auto-Init] Adding the session version column...');
          await syncSessionVersionSchema();
        }
        if (!state.has_email_codes) {
          console.log('[DevOps Auto-Init] Adding the email codes table and column...');
          await syncEmailCodesSchema();
        }
        if (!state.has_gmail_connections) {
          console.log('[DevOps Auto-Init] Adding the Gmail connections table...');
          await syncGmailSchema();
        }
        if (!state.has_google_sign_in) {
          console.log('[DevOps Auto-Init] Adding the Google sign-in columns...');
          await syncGoogleSignInSchema();
        }
        if (!state.has_profiles) {
          console.log('[DevOps Auto-Init] Adding the profile and follow tables...');
          await syncProfilesSchema();
        }
        if (!state.has_holdings) {
          console.log('[DevOps Auto-Init] Adding the holdings table...');
          await syncHoldingsSchema();
        }
        if (!state.has_holding_moves) {
          console.log('[DevOps Auto-Init] Adding the columns that link entries to holdings...');
          await syncHoldingMovesSchema();
        }
        if (state.goal_month_required) {
          console.log('[DevOps Auto-Init] Allowing goals without a month...');
          await syncGoalWithoutMonthSchema();
        }
        if (!state.has_balance_trigger) await ensureBalanceTrigger();
        if (!state.has_opening_trigger) await ensureOpeningCarryTrigger(pool);
        if (state.has_table_without_rls || state.api_roles_have_grants) {
          try {
            await ensureRowLevelSecurity();
          } catch (rlsErr) {
            console.warn('[Security] Row level security check deferred:', rlsErr.message);
          }
        }
      }

      isInitialized = true;
    } catch (err) {
      console.warn('[DevOps Auto-Init] Database auto-initialization error:', err.message || err);
      if (err.message && err.message.includes('EMAXCONNSESSION')) {
        console.warn('[Data Engineer Advice] Supabase connection pool in session mode reached limit (15). Recommendation: configure DATABASE_URL to use transaction pooler port 6543 (?pgbouncer=true) or ensure serverless max pool is 1.');
      }
      throw err;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

export { schema };
