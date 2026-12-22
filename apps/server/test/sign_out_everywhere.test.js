import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { pool, db, runMigrations, readSchemaState, syncSessionVersionSchema } from '../src/db/index.js';
import { signToken } from '../src/utils/jwt.js';
import { AUTH_COOKIE } from '../src/utils/authCookie.js';

const password = 'Password123!';
const data = (res) => res.body.data || res.body;
const cookieFrom = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${AUTH_COOKIE}=`))?.split(';')[0];

describe('Sign out everywhere', () => {
  let app;
  let n = 0;
  beforeAll(async () => {
    await runMigrations();
    app = createApp();
  });
  afterEach(() => vi.restoreAllMocks());

  const bearer = (token) => ({ Authorization: `Bearer ${token}` });
  const register = async () => {
    const email = `everywhere_${Date.now()}_${n++}@example.com`;
    const res = await request(app).post('/api/auth/register').send({ email, password });
    expect(res.status).toBe(201);
    return { email, id: data(res).user.id, token: data(res).token, cookie: cookieFrom(res) };
  };
  const login = (email) => request(app).post('/api/auth/login').send({ email, password });
  const settings = (headers) => request(app).get('/api/settings').set(headers);

  it('cancels every earlier login, on the phone and in the browser, and lets the user back in', async () => {
    const user = await register();
    const lostPhone = data(await login(user.email)).token;
    expect((await settings(bearer(lostPhone))).status).toBe(200);

    const out = await request(app).post('/api/auth/logout-everywhere')
      .set('Cookie', user.cookie).set('X-Requested-With', 'fetch');
    expect(out.status).toBe(200);
    expect(cookieFrom(out)).toBe(`${AUTH_COOKIE}=`);

    expect((await settings(bearer(lostPhone))).status).toBe(401);
    expect((await settings(bearer(user.token))).status).toBe(401);
    expect((await settings({ Cookie: user.cookie })).status).toBe(401);
    expect((await request(app).get('/api/v1/accounts').set(bearer(lostPhone))).status).toBe(401);
    const me = await request(app).get('/api/auth/me').set(bearer(lostPhone));
    expect(data(me).user).toBeNull();
    expect(cookieFrom(me)).toBeUndefined();

    const again = await login(user.email);
    expect(again.status).toBe(200);
    expect((await settings(bearer(data(again).token))).status).toBe(200);
    expect((await settings({ Cookie: cookieFrom(again) })).status).toBe(200);
  });

  it('leaves other users signed in', async () => {
    const [one, two] = [await register(), await register()];
    await request(app).post('/api/auth/logout-everywhere').set(bearer(one.token));
    expect((await settings(bearer(one.token))).status).toBe(401);
    expect((await settings(bearer(two.token))).status).toBe(200);
  });

  it('does not replay a saved answer to a cancelled login', async () => {
    const user = await register();
    const send = () => request(app).post('/api/v1/accounts').set(bearer(user.token))
      .set('Idempotency-Key', `everywhere-${user.id}`).send({ name: 'Bank', type: 'bank', openingBalance: 0 });
    expect((await send()).status).toBeLessThan(300);
    expect((await send()).headers['idempotent-replayed']).toBe('true');
    await request(app).post('/api/auth/logout-everywhere').set(bearer(user.token));
    const replay = await send();
    expect(replay.status).toBe(401);
    expect(replay.headers['idempotent-replayed']).toBeUndefined();
  });

  it('revokes the bank SMS tokens of every phone', async () => {
    const user = await register();
    const issued = await request(app).post('/api/v1/capture/tokens').set(bearer(user.token)).send({ deviceName: 'Phone' });
    const capture = data(issued).token;
    const templates = () => request(app).get('/api/v1/capture/templates').set(bearer(capture));
    expect((await templates()).status).toBe(200);
    await request(app).post('/api/auth/logout-everywhere').set(bearer(user.token));
    expect((await templates()).status).toBe(401);
  });

  it('keeps logins from before the upgrade, until they are cancelled', async () => {
    const user = await register();
    const old = signToken({ userId: user.id, email: user.email }, config.jwtSecret, 14);
    expect((await settings(bearer(old))).status).toBe(200);
    await request(app).post('/api/auth/logout-everywhere').set(bearer(user.token));
    expect((await settings(bearer(old))).status).toBe(401);
  });

  it('needs a login, and a cancelled one cannot be used to sign out again', async () => {
    expect((await request(app).post('/api/auth/logout-everywhere')).status).toBe(401);
    const user = await register();
    await request(app).post('/api/auth/logout-everywhere').set(bearer(user.token));
    const fresh = data(await login(user.email)).token;
    expect((await request(app).post('/api/auth/logout-everywhere').set(bearer(user.token))).status).toBe(401);
    expect((await settings(bearer(fresh))).status).toBe(200);
  });

  it('answers 500, not 401, when the check cannot reach the database', async () => {
    const user = await register();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(db, 'select').mockImplementation(() => { throw new Error('connection lost'); });
    expect((await settings(bearer(user.token))).status).toBe(500);
  });

  it('adds the column to an existing database, once', async () => {
    await pool.query('ALTER TABLE users DROP COLUMN session_version');
    expect((await readSchemaState()).has_session_version).toBe(false);
    await syncSessionVersionSchema();
    await syncSessionVersionSchema();
    expect((await readSchemaState()).has_session_version).toBe(true);
    const { rows } = await pool.query('SELECT DISTINCT session_version FROM users');
    expect(rows).toEqual([{ session_version: 0 }]);
  });
});
