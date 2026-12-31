import { describe, it, expect, beforeAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { config } from '../src/config.js';
import { runMigrations } from '../src/db/index.js';
import { AUTH_COOKIE } from '../src/utils/authCookie.js';
import { signToken, verifyToken } from '../src/utils/jwt.js';

const DAY = 24 * 60 * 60 * 1000;
const cookieFrom = (res) => (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${AUTH_COOKIE}=`))?.split(';')[0];
const data = (res) => res.body.data || res.body;

/** A login token as it would have been signed `days` ago. */
function tokenFrom(days, claims, validDays = config.sessionMaxAgeDays) {
  const now = Date.now();
  const spy = vi.spyOn(Date, 'now').mockReturnValue(now - days * DAY);
  try {
    return signToken(claims, config.jwtSecret, validDays);
  } finally {
    spy.mockRestore();
  }
}

describe('Sign-in rules', () => {
  let app;
  let user;
  const email = `renew_${Date.now()}@example.com`;
  const me = (token) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    await runMigrations();
    app = createApp();
    const reg = await request(app).post('/api/auth/register').send({ email, password: 'Password123!' });
    expect(reg.status).toBe(201);
    user = data(reg).user;
  });

  it('leaves a login in its first half alone', async () => {
    const res = await me(tokenFrom(3, { userId: user.id, email }));
    expect(data(res).user.id).toBe(user.id);
    expect(data(res).token).toBeUndefined();
  });

  it('renews a login past half its life, for the phone in the answer', async () => {
    const old = tokenFrom(8, { userId: user.id, email });
    const renewed = verifyToken(data(await me(old)).token, config.jwtSecret);
    const before = verifyToken(old, config.jwtSecret);
    expect(renewed.userId).toBe(user.id);
    expect(renewed.exp - before.exp).toBeGreaterThan(7 * 24 * 60 * 60);
    expect(renewed.signedInAt).toBe(before.iat);
  });

  it('renews the web login in its cookie and never shows it to the page', async () => {
    const old = tokenFrom(8, { userId: user.id, email });
    const res = await request(app).get('/api/auth/me').set('Cookie', `${AUTH_COOKIE}=${old}`);
    expect(data(res).user.id).toBe(user.id);
    expect(data(res).token).toBeUndefined();
    expect(cookieFrom(res)).toBeDefined();
    expect(cookieFrom(res)).not.toContain(old);
  });

  it('stops renewing at the limit after the password was typed', async () => {
    const ago = (days) => Math.floor((Date.now() - days * DAY) / 1000);
    const nearLimit = data(await me(tokenFrom(10, { userId: user.id, email, signedInAt: ago(85) }))).token;
    const days = (verifyToken(nearLimit, config.jwtSecret).exp - Date.now() / 1000) / (24 * 60 * 60);
    expect(days).toBeGreaterThan(4.9);
    expect(days).toBeLessThan(5.1);
    const past = await me(tokenFrom(10, { userId: user.id, email, signedInAt: ago(91) }));
    expect(data(past).user.id).toBe(user.id);
    expect(data(past).token).toBeUndefined();
  });

  it('keeps renewing after "Sign out everywhere", but never a login it cancelled', async () => {
    const other = `renew_everywhere_${Date.now()}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ email: other, password: 'Password123!' });
    const claims = { userId: data(reg).user.id, email: other };
    await request(app).post('/api/auth/logout-everywhere').set('Authorization', `Bearer ${data(reg).token}`);

    const cancelled = await me(tokenFrom(8, { ...claims, sessionVersion: 0 }));
    expect(data(cancelled).user).toBeNull();
    expect(data(cancelled).settings).toBeUndefined();
    expect(cookieFrom(cancelled)).toBeUndefined();

    const renewed = data(await me(tokenFrom(8, { ...claims, sessionVersion: 1 }))).token;
    expect(data(await me(renewed)).user.id).toBe(claims.userId);
  });

  it('does not renew an expired login', async () => {
    expect(data(await me(tokenFrom(15, { userId: user.id, email }))).user).toBeNull();
  });

  it('asks for the 8 characters the forms promise', async () => {
    const res = await request(app).post('/api/auth/register').send({ email: `short_${Date.now()}@example.com`, password: 'seven77' });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('at least 8 characters');
  });

  it('gives the same answer for a wrong password and an unknown email, after the same work', async () => {
    const time = async (body) => {
      const start = performance.now();
      const res = await request(app).post('/api/auth/login').send(body);
      return { status: res.status, body: JSON.stringify(res.body.error), ms: performance.now() - start };
    };
    const known = await time({ email, password: 'not-the-password' });
    const unknown = await time({ email: `nobody_${Date.now()}@example.com`, password: 'not-the-password' });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toBe(known.body);
    // Without the stand-in hash the unknown email answered about 20 times faster
    expect(unknown.ms).toBeGreaterThan(known.ms / 4);
  });

  it('answers 400, not a server error, when the email is not text', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: { a: 1 }, password: 'x' });
    expect(res.status).toBe(400);
  });
});
