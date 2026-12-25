import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { isProductionEnv } from '../src/config.js';
import { pool, runMigrations } from '../src/db/index.js';
import { SalaryCycleJob } from '../src/services/salaryCycleJob.js';
import { reverseGeocode, resetReverseGeocodeCache } from '../src/services/reverseGeocode.js';
import { safeError } from '../src/utils/safeError.js';

const data = (res) => res.body.data || res.body;

describe('Security hardening', () => {
  let app;
  let n = 0;
  const signUp = (headers = {}, body = {}) => request(app).post('/api/auth/register').set(headers)
    .send({ email: `hard_${Date.now()}_${n++}@example.com`, password: 'Password123!', ...body });

  beforeAll(async () => {
    await runMigrations();
    app = createApp();
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps the login away from page scripts on the web, and gives it to the mobile app', async () => {
    const email = `web_${Date.now()}@example.com`;
    const web = { 'X-Requested-With': 'fetch' };
    const reg = await signUp(web, { email });
    expect(reg.status).toBe(201);
    expect(data(reg).token).toBeUndefined();
    expect(reg.headers['set-cookie'][0]).toMatch(/^bp_auth=.+HttpOnly/i);

    const login = (headers) => request(app).post('/api/auth/login').set(headers).send({ email, password: 'Password123!' });
    expect(data(await login(web)).token).toBeUndefined();
    expect(data(await login({})).token).toBeTruthy();
  });

  it('refuses a password longer than bcrypt reads', async () => {
    expect((await signUp({}, { password: 'a'.repeat(73) })).status).toBe(400);
    expect((await signUp({}, { password: 'a'.repeat(72) })).status).toBe(201);
  });

  it('answers 409 to both kinds of duplicate sign-up, also at the same moment', async () => {
    const email = `twice_${Date.now()}@example.com`;
    const both = await Promise.all([signUp({}, { email }), signUp({}, { email })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
  });

  it('treats a Vercel preview as production', () => {
    expect(isProductionEnv({ VERCEL_ENV: 'preview' })).toBe(true);
    expect(isProductionEnv({ NODE_ENV: 'production' })).toBe(true);
    expect(isProductionEnv({ VERCEL_ENV: 'development' })).toBe(false);
    expect(isProductionEnv({ NODE_ENV: 'test' })).toBe(false);
  });

  it('logs a failed query without its values', async () => {
    const cause = Object.assign(new Error('duplicate key value'), { code: '23505', detail: 'Key (email)=(me@example.com)' });
    const err = Object.assign(new Error('Failed query: insert\nparams: me@example.com,$2a$hash'), {
      query: 'insert into users values ($1, $2)', params: ['me@example.com', '$2a$hash'], cause
    });
    const logged = JSON.stringify(safeError(err));
    expect(logged).toContain('23505');
    expect(logged).toContain('insert into users');
    expect(logged).not.toContain('me@example.com');
    expect(logged).not.toContain('$2a$hash');
    const plain = new Error('plain');
    expect(safeError(plain)).toBe(plain);
  });

  it('limits how much text one assistant request can send', async () => {
    const auth = { Authorization: `Bearer ${data(await signUp()).token}` };
    await request(app).put('/api/settings').set(auth).send({ aiAssistantEnabled: true });
    const parse = (text) => request(app).post('/api/ai/parse-text').set(auth).send({ text });
    expect((await parse('x'.repeat(2001))).status).toBe(400);
    expect((await parse('groceries 250 on day 15')).status).toBe(200);
  });

  it('the daily job clears expired saved answers and rate limit counts of every user', async () => {
    const userId = data(await signUp()).user.id;
    await pool.query(
      `INSERT INTO idempotency_keys (user_id, key, fingerprint, state, created_at)
       VALUES ($1, 'old', 'f', 'done', now() - interval '8 days'), ($1, 'new', 'f', 'done', now())`, [userId]);
    await pool.query(`CREATE TABLE IF NOT EXISTS "rate_limits" ("key" text PRIMARY KEY, "hits" integer NOT NULL, "reset_at" timestamptz NOT NULL)`);
    await pool.query(`INSERT INTO rate_limits VALUES ($1, 1, now() - interval '1 hour')`, [`old:${userId}`]);

    vi.spyOn(SalaryCycleJob, 'runJob').mockResolvedValue();
    vi.stubEnv('CRON_SECRET', 's3cret-value');
    const res = await request(app).get('/api/cron/salary-cycle').set('Authorization', 'Bearer s3cret-value');
    vi.unstubAllEnvs();
    expect(res.status).toBe(200);
    const keys = await pool.query('SELECT key FROM idempotency_keys WHERE user_id = $1', [userId]);
    expect(keys.rows.map((r) => r.key)).toEqual(['new']);
    expect((await pool.query('SELECT 1 FROM rate_limits WHERE key = $1', [`old:${userId}`])).rowCount).toBe(0);
  });
});

describe('Place lookups', () => {
  beforeEach(() => resetReverseGeocodeCache());

  it('one flood of lookups does not make everyone else wait', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ name: 'Cafe' }) }));
    const started = Date.now();
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => reverseGeocode(10 + i, 20, { fetchImpl })));
    expect(Date.now() - started).toBeLessThan(6000);
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(4);
    expect(all.at(-1)).toEqual({ name: null, lat: 49, lng: 20 });
  });
});
