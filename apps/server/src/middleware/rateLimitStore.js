import { config } from '../config.js';
import { pool } from '../db/index.js';

/**
 * express-rate-limit store kept in Postgres, so every Vercel instance counts
 * against the same limit. The default memory store gives each instance its
 * own counter, which lets an attacker spread guesses across instances.
 *
 * One row per (limiter, client key): hits in the current window and when the
 * window ends. A single upsert counts the hit and starts a new window once
 * the old one has ended, so concurrent requests cannot both read a stale count.
 */
const CREATE_TABLE = `
  CREATE TABLE IF NOT EXISTS "rate_limits" (
    "key" text PRIMARY KEY,
    "hits" integer NOT NULL,
    "reset_at" timestamp with time zone NOT NULL
  );
  CREATE INDEX IF NOT EXISTS "idx_rate_limits_reset" ON "rate_limits" ("reset_at");
  ALTER TABLE "rate_limits" ENABLE ROW LEVEL SECURITY;
`;

/** Drops the counts of windows that have ended: their keys hold addresses and emails. */
export async function dropEndedWindows(pgPool) {
  await pgPool.query(`DELETE FROM "rate_limits" WHERE "reset_at" < now()`);
}

export class PgRateLimitStore {
  /**
   * @param {{ pool: import('pg').Pool, prefix: string }} options
   */
  constructor({ pool: pgPool, prefix }) {
    this.pool = pgPool;
    this.prefix = `${prefix}:`;
    this.localKeys = false;
    this.windowMs = 60_000;
    this.ready = null;
  }

  init(options) {
    this.windowMs = options.windowMs;
  }

  ensureTable() {
    if (!this.ready) {
      this.ready = (async () => {
        await this.pool.query(CREATE_TABLE);
        // Rows of windows that have ended carry no information: clear them once per instance
        await dropEndedWindows(this.pool);
      })().catch((err) => {
        this.ready = null;
        throw err;
      });
    }
    return this.ready;
  }

  async get(key) {
    await this.ensureTable();
    const { rows } = await this.pool.query(
      `SELECT "hits", "reset_at" FROM "rate_limits" WHERE "key" = $1 AND "reset_at" > now()`,
      [this.prefix + key]
    );
    if (!rows.length) return undefined;
    return { totalHits: rows[0].hits, resetTime: new Date(rows[0].reset_at) };
  }

  async increment(key) {
    await this.ensureTable();
    const { rows } = await this.pool.query(
      `INSERT INTO "rate_limits" ("key", "hits", "reset_at")
       VALUES ($1, 1, now() + ($2 || ' milliseconds')::interval)
       ON CONFLICT ("key") DO UPDATE SET
         "hits" = CASE WHEN "rate_limits"."reset_at" <= now() THEN 1 ELSE "rate_limits"."hits" + 1 END,
         "reset_at" = CASE WHEN "rate_limits"."reset_at" <= now() THEN EXCLUDED."reset_at" ELSE "rate_limits"."reset_at" END
       RETURNING "hits", "reset_at"`,
      [this.prefix + key, String(this.windowMs)]
    );
    return { totalHits: rows[0].hits, resetTime: new Date(rows[0].reset_at) };
  }

  async decrement(key) {
    await this.ensureTable();
    await this.pool.query(
      `UPDATE "rate_limits" SET "hits" = GREATEST("hits" - 1, 0) WHERE "key" = $1 AND "reset_at" > now()`,
      [this.prefix + key]
    );
  }

  async resetKey(key) {
    await this.ensureTable();
    await this.pool.query(`DELETE FROM "rate_limits" WHERE "key" = $1`, [this.prefix + key]);
  }
}

/**
 * The shared store for one limiter, or undefined (express-rate-limit's memory
 * store) when there is no database, as in local runs without Postgres.
 * @param {string} prefix - names the limiter, so limits on the same IP stay separate
 */
export function sharedRateLimitStore(prefix) {
  if (!config.databaseUrl) return undefined;
  return new PgRateLimitStore({ pool, prefix });
}
