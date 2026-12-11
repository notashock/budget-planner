import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, runMigrations, ensureRowLevelSecurity } from '../src/db/index.js';

// Supabase serves the public schema to its anon and authenticated roles. Tables added after the first
// bootstrap (person_funds, card_statements, idempotency_keys) were left with RLS off and readable by anon.
describe('Row level security', () => {
  let hasAnon = false;

  beforeAll(async () => {
    await runMigrations();
    const { rows } = await pool.query(`SELECT 1 FROM pg_roles WHERE rolname = 'anon'`);
    hasAnon = rows.length > 0;
  });

  const tablesWithoutRls = async () => {
    const { rows } = await pool.query(`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity
      ORDER BY 1`);
    return rows.map((r) => r.relname);
  };

  it('turns RLS back on for every public table, including ones added later', async () => {
    await pool.query(`ALTER TABLE public.person_funds DISABLE ROW LEVEL SECURITY`);
    await pool.query(`ALTER TABLE public.idempotency_keys DISABLE ROW LEVEL SECURITY`);
    await pool.query(`CREATE TABLE IF NOT EXISTS public.rls_probe_table (id int)`);
    expect(await tablesWithoutRls()).toEqual(expect.arrayContaining(['person_funds', 'idempotency_keys', 'rls_probe_table']));

    await ensureRowLevelSecurity();

    expect(await tablesWithoutRls()).toEqual([]);
    await pool.query(`DROP TABLE public.rls_probe_table`);
  });

  it('takes table grants away from the Supabase anon role', async () => {
    if (!hasAnon) return; // plain Postgres without Supabase roles: nothing to revoke
    await pool.query(`GRANT SELECT, UPDATE ON public.card_statements TO anon`);

    await ensureRowLevelSecurity();

    const { rows } = await pool.query(
      `SELECT has_table_privilege('anon', 'public.card_statements', 'SELECT') AS can_read`
    );
    expect(rows[0].can_read).toBe(false);
  });

  it('leaves the app, which connects as the table owner, working', async () => {
    await ensureRowLevelSecurity();
    const app = createApp();
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `rls_${Date.now()}@example.com`, password: 'Password123!' });
    expect(reg.status).toBe(201);
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const funds = await request(app).get('/api/v1/person-funds').set(auth);
    expect(funds.status).toBe(200);
  });
});
