#!/usr/bin/env node
// Brings an existing database's tables up to the rules a new one gets, and adds what both lack.
// Nothing calls this: not the server's start-up, not a deploy. It only runs by hand.
//
//   1. Links: a refund's link to its spend and a card's "pays from" account become foreign keys,
//      emptied when the target is deleted. Old links to a row that is gone are listed and left as
//      they are; the key then holds for new and changed links only (NOT VALID).
//   2. Rules: adds each missing CHECK and unique index. One that existing rows break is listed and
//      skipped, never forced.
//   3. The index idx_months_user_lookup goes: uq_user_year_month covers the same columns.
//   4. The app's own database functions get a fixed search_path. Others are not touched.
//
// It never inserts, updates or deletes a row.
//
// Usage:  node src/scripts/tidy_tables.js            dry run in a read-only transaction
//         node src/scripts/tidy_tables.js --apply    makes the changes in one transaction and prints how to undo them
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from '../config.js';

export const LINKS = [
  { name: 'fk_transactions_refund_target', table: 'transactions', column: 'refund_target_transaction_id', target: 'transactions' },
  { name: 'fk_accounts_pay_from', table: 'accounts', column: 'pay_from_account_id', target: 'accounts' }
];

// Same rules as db/index.js and drizzle/0000 (a test compares them with a new database)
export const CHECKS = [
  ['accounts', 'chk_account_type', "type IN ('bank', 'wallet', 'cash', 'credit_card')"],
  ['accounts', 'chk_card_statement_day', 'statement_day IS NULL OR (statement_day BETWEEN 1 AND 31)'],
  ['accounts', 'chk_card_due_day', 'due_day IS NULL OR (due_day BETWEEN 1 AND 31)'],
  ['months', 'chk_months_month_range', 'month BETWEEN 1 AND 12'],
  ['salary_templates', 'chk_salary_credit_day_valid', 'expected_credit_day BETWEEN 1 AND 31'],
  ['transactions', 'chk_tx_distinct_transfer_accounts',
    "origin != 'transfer' OR (account_id IS NOT NULL AND destination_account_id IS NOT NULL AND account_id != destination_account_id)"],
  ['transfers', 'chk_transfer_amount_positive', 'amount > 0'],
  ['transfers', 'chk_transfers_distinct_accounts', 'source_account_id != destination_account_id'],
  ['person_funds', 'chk_person_fund_direction', "direction IN ('held', 'lent')"],
  ['person_funds', 'chk_person_fund_status', "status IN ('open', 'settled')"],
  ['card_statements', 'chk_card_statement_status', "status IN ('draft', 'open', 'paid', 'carried')"],
  ['idempotency_keys', 'chk_idempotency_state', "state IN ('pending', 'done')"],
  ['detections', 'chk_detection_amount', 'amount > 0'],
  ['detections', 'chk_detection_direction', "direction IN ('debit', 'credit')"],
  ['detections', 'chk_detection_status', "status IN ('pending', 'confirmed', 'ignored', 'merged')"],
  ['user_banks', 'chk_user_bank_status', "status IN ('tracked', 'ignored')"]
].map(([table, name, rule]) => ({ table, name, rule }));

export const UNIQUES = [
  ['users', 'users_email_unique', 'email'],
  ['months', 'uq_user_year_month', 'user_id, year, month'],
  ['month_account_openings', 'uq_openings_month_account', 'month_id, account_id'],
  ['accounts', 'uq_user_primary_bank', 'user_id', "type = 'bank' AND is_primary = true AND is_archived = false"],
  ['card_statements', 'uq_card_statement_cycle', 'account_id, cycle_end'],
  ['detections', 'uq_detections_user_fingerprint', 'user_id, fingerprint'],
  ['user_banks', 'uq_user_banks', 'user_id, bank_code']
].map(([table, name, columns, where]) => ({ table, name, columns, where }));

const DUPLICATE_INDEX = 'idx_months_user_lookup';
export const FUNCTIONS = [
  'recompute_account_balance(uuid)',
  'transactions_sync_balance()',
  'transaction_effect_on(public.transactions, uuid)',
  'shift_later_openings(public.transactions, uuid, integer)',
  'transactions_carry_openings()'
];

/** What there is to do: [{ sql, undo, note }], and what is left alone: [text]. Only reads. */
export async function planTidy(client) {
  const steps = [];
  const skipped = [];
  const one = async (sql, params) => (await client.query(sql, params)).rows[0];
  const hasTable = async (table) => (await one('SELECT to_regclass($1) IS NOT NULL AS yes', [`public.${table}`])).yes;
  const hasIndex = async (name) => (await one("SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = $1) AS yes", [name])).yes;
  const hasConstraint = async (table, name) =>
    (await one('SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = $1::regclass AND conname = $2) AS yes', [`public.${table}`, name])).yes;

  for (const { name, table, column, target } of LINKS) {
    if (await hasConstraint(table, name)) continue;
    const { rows: broken } = await client.query(
      `SELECT a.id FROM public.${table} a WHERE a.${column} IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.${target} b WHERE b.id = a.${column}) ORDER BY a.id`);
    if (broken.length) {
      skipped.push(`${table}.${column}: ${broken.length} old link(s) to a deleted row stay as they are (${broken.map((r) => r.id).join(', ')})`);
    }
    steps.push({
      note: `link ${table}.${column} to ${target}${broken.length ? ', for new and changed rows only' : ''}`,
      sql: `ALTER TABLE public.${table} ADD CONSTRAINT ${name} FOREIGN KEY (${column}) REFERENCES public.${target}(id) ON DELETE SET NULL${broken.length ? ' NOT VALID' : ''}`,
      undo: `ALTER TABLE public.${table} DROP CONSTRAINT ${name}`
    });
  }

  for (const { table, name, rule } of CHECKS) {
    if (!(await hasTable(table)) || await hasConstraint(table, name)) continue;
    const { n } = await one(`SELECT count(*)::int AS n FROM public.${table} WHERE NOT (${rule})`);
    if (n) {
      skipped.push(`rule ${name}: ${n} row(s) in ${table} break it, so it is not added`);
      continue;
    }
    steps.push({
      note: `add rule ${name} on ${table}`,
      sql: `ALTER TABLE public.${table} ADD CONSTRAINT ${name} CHECK (${rule})`,
      undo: `ALTER TABLE public.${table} DROP CONSTRAINT ${name}`
    });
  }

  for (const { table, name, columns, where } of UNIQUES) {
    if (!(await hasTable(table)) || await hasIndex(name)) continue;
    const filter = where ? ` WHERE ${where}` : '';
    const { n } = await one(`SELECT count(*)::int AS n FROM (SELECT 1 FROM public.${table}${filter} GROUP BY ${columns} HAVING count(*) > 1) d`);
    if (n) {
      skipped.push(`unique index ${name}: ${n} set(s) of duplicate rows in ${table}, so it is not added`);
      continue;
    }
    steps.push({
      note: `add unique index ${name} on ${table}`,
      sql: `CREATE UNIQUE INDEX ${name} ON public.${table} (${columns})${filter}`,
      undo: `DROP INDEX public.${name}`
    });
  }

  if (await hasIndex(DUPLICATE_INDEX)) {
    if (await hasIndex('uq_user_year_month') || steps.some((s) => s.sql.includes(' uq_user_year_month '))) {
      steps.push({
        note: `drop ${DUPLICATE_INDEX}, a copy of uq_user_year_month`,
        sql: `DROP INDEX public.${DUPLICATE_INDEX}`,
        undo: `CREATE INDEX ${DUPLICATE_INDEX} ON public.months (user_id, year, month)`
      });
    } else {
      skipped.push(`${DUPLICATE_INDEX} is kept: uq_user_year_month is missing here`);
    }
  }

  for (const signature of FUNCTIONS) {
    const fn = await one(
      `SELECT EXISTS (SELECT 1 FROM unnest(proconfig) c WHERE c LIKE 'search_path=%') AS fixed
       FROM pg_proc WHERE oid = to_regprocedure($1)`, [`public.${signature}`]);
    if (!fn || fn.fixed) continue;
    steps.push({
      note: `fix the search path of ${signature}`,
      sql: `ALTER FUNCTION public.${signature} SET search_path = public, pg_temp`,
      undo: `ALTER FUNCTION public.${signature} RESET search_path`
    });
  }
  return { steps, skipped };
}

/** One transaction: all the steps or none. A dry run is read-only, so Postgres refuses any change. */
export async function tidyTables(client, { apply = false } = {}) {
  await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    // Give up rather than hold up the app when a table is busy
    await client.query("SET LOCAL lock_timeout = '5s'");
    const plan = await planTidy(client);
    if (apply) for (const step of plan.steps) await client.query(step.sql);
    await client.query('COMMIT');
    return plan;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--apply');
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(' ')}`);
  const apply = args.includes('--apply');
  if (!config.databaseUrl) throw new Error('DATABASE_URL is not set');
  const { hostname } = new URL(config.databaseUrl);
  const isLocal = ['localhost', '127.0.0.1'].includes(hostname);
  console.log(`Database: ${hostname} (${apply ? 'APPLY' : 'dry run'})`);
  const client = new pg.Client({ connectionString: config.databaseUrl, ssl: isLocal ? false : { rejectUnauthorized: false } });
  await client.connect();
  try {
    const { steps, skipped } = await tidyTables(client, { apply });
    console.log(steps.length ? `${steps.length} change(s)${apply ? ' made' : ' to make'}:` : 'Nothing to change.');
    for (const s of steps) console.log(`  ${s.note}\n    ${s.sql};`);
    if (skipped.length) console.log('Left alone:');
    for (const line of skipped) console.log(`  ${line}`);
    if (steps.length && apply) console.log(`To undo:\n${[...steps].reverse().map((s) => `  ${s.undo};`).join('\n')}`);
    else if (steps.length) console.log('Dry run, nothing was changed. Re-run with --apply to make these changes.');
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Table clean-up failed, nothing was changed:', err.message);
    process.exit(1);
  });
}
