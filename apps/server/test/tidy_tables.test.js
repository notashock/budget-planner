import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { pool, runMigrations } from '../src/db/index.js';
import { tidyTables, LINKS, CHECKS, UNIQUES, FUNCTIONS } from '../src/scripts/tidy_tables.js';

// Every test runs inside its own schema changes and undoes them, so later test files see a normal database.
describe('Table clean-up script', () => {
  let client;
  let userId;
  const undo = [];
  const definitions = async () => ({
    rules: (await client.query(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE connamespace = 'public'::regnamespace AND contype IN ('c', 'f') ORDER BY 1`)).rows,
    indexes: (await client.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1")).rows
  });
  const apply = async () => {
    const plan = await tidyTables(client, { apply: true });
    undo.push(...plan.steps.map((s) => s.undo));
    return plan;
  };
  const undoAll = async () => { while (undo.length) await client.query(undo.pop()); };
  const addEntry = async (fields = {}) => {
    const { rows } = await client.query(
      `INSERT INTO transactions (user_id, name, amount, date, origin, status, refund_target_transaction_id)
       VALUES ($1, 'Entry', 100, '2026-12-01', 'unplanned', 'successful', $2) RETURNING id`, [userId, fields.refundOf || null]);
    return rows[0].id;
  };
  const refundTarget = async (id) =>
    (await client.query('SELECT refund_target_transaction_id AS target FROM transactions WHERE id = $1', [id])).rows[0].target;

  beforeAll(async () => {
    await runMigrations();
    client = await pool.connect();
    userId = (await client.query("INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id",
      [`tidy_${randomUUID()}@example.com`])).rows[0].id;
  });
  afterAll(async () => {
    await undoAll();
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    client.release();
  });

  it('finds every rule on a new database, and a dry run changes nothing', async () => {
    const before = await definitions();
    const { steps, skipped } = await tidyTables(client);
    expect(skipped).toEqual([]);
    expect(steps).toHaveLength(LINKS.length + 1 + FUNCTIONS.length);
    expect(steps.some((s) => /CHECK|UNIQUE/.test(s.sql))).toBe(false);
    expect(await definitions()).toEqual(before);
  });

  it('puts back missing rules exactly as a new database has them', async () => {
    const before = await definitions();
    for (const { table, name } of CHECKS) await client.query(`ALTER TABLE ${table} DROP CONSTRAINT ${name}`);
    for (const { table, name } of UNIQUES) {
      await client.query(name === 'users_email_unique' ? `ALTER TABLE ${table} DROP CONSTRAINT ${name}` : `DROP INDEX ${name}`);
    }
    await apply();
    const after = await definitions();
    const links = LINKS.map((l) => l.name);
    expect(after.rules.filter((r) => !links.includes(r.conname))).toEqual(before.rules);
    expect(after.indexes).toEqual(before.indexes.filter((i) => i.indexname !== 'idx_months_user_lookup'));
    expect((await tidyTables(client)).steps).toEqual([]);

    // Back to the start: only the links, the index and the functions are undone here
    undo.splice(0, undo.length, ...undo.filter((sql) => !CHECKS.some((c) => sql.includes(c.name)) && !UNIQUES.some((u) => sql.endsWith(`.${u.name}`))));
    await undoAll();
    expect(await definitions()).toEqual(before);
  });

  it('empties the link when the refunded spend is deleted, and keeps the refund', async () => {
    await apply();
    const spend = await addEntry();
    const refund = await addEntry({ refundOf: spend });
    await client.query('DELETE FROM transactions WHERE id = $1', [spend]);
    expect(await refundTarget(refund)).toBeNull();
    await expect(addEntry({ refundOf: randomUUID() })).rejects.toThrow(/fk_transactions_refund_target/);
    await undoAll();
  });

  it('lists old links to a deleted spend and leaves those entries as they are', async () => {
    const gone = randomUUID();
    const refund = await addEntry({ refundOf: gone });
    const { skipped } = await apply();
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toContain(refund);
    expect(await refundTarget(refund)).toBe(gone);
    await client.query("UPDATE transactions SET name = 'Still editable' WHERE id = $1", [refund]);
    await expect(addEntry({ refundOf: gone })).rejects.toThrow(/fk_transactions_refund_target/);
    await undoAll();
    await client.query('DELETE FROM transactions WHERE id = $1', [refund]);
  });

  it('skips a rule that existing rows break', async () => {
    await client.query('ALTER TABLE accounts DROP CONSTRAINT chk_card_due_day');
    const { rows } = await client.query("INSERT INTO accounts (user_id, name, type, due_day) VALUES ($1, 'Card', 'credit_card', 45) RETURNING id", [userId]);
    const { steps, skipped } = await tidyTables(client);
    expect(skipped).toEqual([expect.stringContaining('chk_card_due_day: 1 row(s)')]);
    expect(steps.some((s) => s.sql.includes('chk_card_due_day'))).toBe(false);
    await client.query('DELETE FROM accounts WHERE id = $1', [rows[0].id]);
    await client.query('ALTER TABLE accounts ADD CONSTRAINT chk_card_due_day CHECK (due_day IS NULL OR (due_day BETWEEN 1 AND 31))');
  });

  it('keeps balances right with the fixed search path', async () => {
    await apply();
    const { rows: [account] } = await client.query("INSERT INTO accounts (user_id, name, type) VALUES ($1, 'Bank', 'bank') RETURNING id, current_balance", [userId]);
    await client.query(`INSERT INTO transactions (user_id, account_id, name, amount, date, origin, status)
      VALUES ($1, $2, 'Tea', 100, '2026-12-01', 'unplanned', 'successful')`, [userId, account.id]);
    const { rows: [after] } = await client.query('SELECT current_balance FROM accounts WHERE id = $1', [account.id]);
    expect(Number(after.current_balance)).toBe(Number(account.current_balance) - 100);
    await undoAll();
  });
});
