import { describe, it, expect, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { rateLimit } from 'express-rate-limit';
import { pool } from '../src/db/index.js';
import { PgRateLimitStore } from '../src/middleware/rateLimitStore.js';

// Two app instances stand in for two Vercel instances: they share one count.
function instance(prefix, max, windowMs = 60_000) {
  const app = express();
  app.use(rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    store: new PgRateLimitStore({ pool, prefix }),
    keyGenerator: () => 'client-1'
  }));
  app.get('/', (req, res) => res.json({ ok: true }));
  return app;
}

describe('shared Postgres rate-limit store', () => {
  const prefix = `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  afterAll(async () => {
    await pool.query(`DELETE FROM "rate_limits" WHERE "key" LIKE $1`, [`${prefix}%`]);
  });

  it('counts hits from every instance against one limit', async () => {
    const a = instance(`${prefix}-shared`, 3);
    const b = instance(`${prefix}-shared`, 3);
    expect((await request(a).get('/')).status).toBe(200);
    expect((await request(b).get('/')).status).toBe(200);
    expect((await request(a).get('/')).status).toBe(200);
    // The fourth request is refused, whichever instance gets it
    expect((await request(b).get('/')).status).toBe(429);
    expect((await request(a).get('/')).status).toBe(429);
  });

  it('keeps limiters with different prefixes apart', async () => {
    const login = instance(`${prefix}-login`, 1);
    const register = instance(`${prefix}-register`, 1);
    expect((await request(login).get('/')).status).toBe(200);
    expect((await request(register).get('/')).status).toBe(200);
    expect((await request(login).get('/')).status).toBe(429);
  });

  it('starts a new window once the old one ends', async () => {
    const app = instance(`${prefix}-window`, 1, 300);
    expect((await request(app).get('/')).status).toBe(200);
    expect((await request(app).get('/')).status).toBe(429);
    await new Promise((r) => setTimeout(r, 400));
    expect((await request(app).get('/')).status).toBe(200);
  });

  it('decrements and resets a key', async () => {
    const store = new PgRateLimitStore({ pool, prefix: `${prefix}-direct` });
    store.init({ windowMs: 60_000 });
    await store.increment('k');
    const second = await store.increment('k');
    expect(second.totalHits).toBe(2);
    await store.decrement('k');
    expect((await store.get('k')).totalHits).toBe(1);
    await store.resetKey('k');
    expect(await store.get('k')).toBeUndefined();
  });
});
