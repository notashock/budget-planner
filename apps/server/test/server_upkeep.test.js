import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { EventEmitter } from 'node:events';
import { eq } from 'drizzle-orm';
import { db, pool, ensureDatabaseInitialized, syncIdempotencySchema, withTransaction, query } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { databaseConnection } from '../src/db/ssl.js';
import { createPgIdempotencyStore } from '../src/middleware/idempotency.js';
import { installProcessErrorHandlers } from '../src/utils/processErrors.js';

describe('Database certificate', () => {
  const url = 'postgresql://u:p%40ss@db.example.com:6543/postgres';
  const pem = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----';

  it('leaves the connection as it was without a certificate', () => {
    expect(databaseConnection(url, { remote: true })).toEqual({ connectionString: url, ssl: { rejectUnauthorized: false } });
    expect(databaseConnection(url, { remote: false, caCert: pem })).toEqual({ connectionString: url, ssl: false });
  });

  it('checks the certificate when one is set, whatever sslmode the address asks for', () => {
    const made = databaseConnection(`${url}?sslmode=require`, { remote: true, caCert: pem.replace(/\n/g, '\\n') });
    expect(made).toEqual({ connectionString: url, ssl: { ca: pem, rejectUnauthorized: true } });
  });
});

describe('Process errors', () => {
  it('logs both kinds and exits only after an uncaught exception', () => {
    const proc = Object.assign(new EventEmitter(), { exit: vi.fn() });
    const log = { error: vi.fn() };
    installProcessErrorHandlers(proc, log);
    proc.emit('unhandledRejection', new Error('nobody waited'));
    expect(proc.exit).not.toHaveBeenCalled();
    proc.emit('uncaughtException', new Error('broken'));
    expect(proc.exit).toHaveBeenCalledWith(1);
    expect(log.error).toHaveBeenCalledTimes(2);
  });
});

describe('Database upkeep', () => {
  let userId;
  beforeAll(async () => {
    await ensureDatabaseInitialized();
    await syncIdempotencySchema();
    const [user] = await db.insert(s.users).values({ email: `upkeep_${Date.now()}@example.com`, passwordHash: 'x' }).returning();
    userId = user.id;
  });
  afterAll(async () => {
    await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it("a new key clears the user's expired ones and keeps the rest", async () => {
    const add = (key, state, age) => pool.query(
      `INSERT INTO idempotency_keys (user_id, key, fingerprint, state, created_at) VALUES ($1, $2, 'f', $3, now() - $4::interval)`,
      [userId, key, state, age]
    );
    await add('expired', 'done', '8 days');
    await add('recent', 'done', '6 days');
    await add('other-pending', 'pending', '5 minutes');
    expect(await createPgIdempotencyStore(pool).reserve(userId, randomUUID(), 'f')).toEqual({ state: 'reserved' });
    const { rows } = await pool.query('SELECT key FROM idempotency_keys WHERE user_id = $1', [userId]);
    const keys = rows.map((r) => r.key);
    expect(keys).toHaveLength(3);
    expect(keys).toEqual(expect.arrayContaining(['recent', 'other-pending']));
  });

  it('survives the database dropping a connection, idle or inside a transaction', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const drop = (pid) => pool.query('SELECT pg_terminate_backend($1)', [pid]);
    const pause = () => new Promise((resolve) => setTimeout(resolve, 100));

    await withTransaction(async () => {
      await query('SELECT 1');
      const spare = await pool.connect();
      const { rows: [{ pid: sparePid }] } = await spare.query('SELECT pg_backend_pid() AS pid');
      spare.release();
      await query('SELECT pg_terminate_backend($1)', [sparePid]);
      await pause();
    });
    await expect(withTransaction(async () => {
      const { rows: [{ pid: ownPid }] } = await query('SELECT pg_backend_pid() AS pid');
      await drop(ownPid);
      await pause();
      await query('SELECT 1');
    })).rejects.toThrow();
    expect(warn.mock.calls.filter(([m]) => String(m).includes('connection lost')).length).toBeGreaterThanOrEqual(2);
    expect((await pool.query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
    warn.mockRestore();
  });
});
