import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { trainCategoryModel, predictCategory } from '@budget/engine';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// The category model learns from the user's own labelled spends (ADR 0095)
describe('Category entries API', () => {
  let app;
  const users = [];
  const today = new Date().toISOString().slice(0, 10);

  const signUp = async (tag) => {
    const reg = await request(app).post('/api/auth/register').send({ email: `${tag}_${Date.now()}@example.com`, password: 'Password123!' });
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    users.push(reg.body.data.user.id);
    const account = await request(app).post('/api/v1/accounts').set(auth)
      .send({ name: 'HDFC', institution: 'HDFC Bank', type: 'bank', subtype: 'checking', accountNumberMasked: 'XXXX1234', openingBalance: 1000000, isPrimary: true });
    const accountId = account.body.data.id;
    return {
      auth,
      spend: async (name, category, over = {}) => {
        const res = await request(app).post('/api/v1/transactions').set(auth).send({ name, category, amount: 10000, date: today, accountId, ...over });
        expect(res.status).toBe(201);
        return res.body.data.id;
      },
      entries: async () => (await request(app).get('/api/v1/categories/entries').set(auth)).body.data.entries,
      detect: async (counterparty) => {
        const res = await request(app).post('/api/v1/detections').set(auth).send({
          source: 'sms', direction: 'debit', amount: 12300, receivedAt: new Date(Date.now() - users.length * 1000).toISOString(), txnDate: today,
          bankCode: 'HDFC', last4: '1234', instrument: 'account', counterparty, reference: String(Date.now() + Math.random()).replace('.', '').slice(0, 12)
        });
        expect(res.status).toBe(201);
        const { id } = res.body.data.detections[0];
        const list = await request(app).get('/api/v1/detections').set(auth);
        return list.body.data.detections.find((d) => d.id === id);
      }
    };
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
  });

  afterAll(async () => {
    for (const id of users) await db.delete(s.users).where(eq(s.users.id, id));
  });

  it('needs a login', async () => {
    expect((await request(app).get('/api/v1/categories/entries')).status).toBe(401);
  });

  it('lists labelled spends only, with an edited category as the latest lesson', async () => {
    const u = await signUp('cat_list');
    const turf = await u.spend('Turf booking', 'Hangout');
    await u.spend('Idli', 'Food');
    await u.spend('Mystery', 'Other');
    await u.spend('Idli refund', 'Refund', { amount: -5000 });
    await u.spend('Freelance', 'Freelance', { isIncome: true });
    expect(await u.entries()).toEqual([
      { name: 'Turf booking', category: 'Hangout', at: today },
      { name: 'Idli', category: 'Food', at: today }
    ]);

    await request(app).patch(`/api/v1/transactions/${turf}`).set(u.auth).send({ category: 'Sports' });
    const after = await u.entries();
    expect(after.at(-1)).toEqual({ name: 'Turf booking', category: 'Sports', at: today });
    expect(predictCategory(trainCategoryModel(after), 'turf booking').category).toBe('Sports');
  });

  it('suggests for a detected SMS from the user\'s entries and the built-in words, never from another user', async () => {
    const a = await signUp('cat_a');
    const b = await signUp('cat_b');
    await a.spend('Green Mart', 'Household');
    expect((await a.detect('GREEN MART')).suggestedCategory).toBe('Household');
    expect((await a.detect('SWIGGY')).suggestedCategory).toBe('Food');
    expect((await b.detect('GREEN MART')).suggestedCategory).not.toBe('Household');
    expect(await b.entries()).toEqual([]);
  });

  it('learns the payee of an SMS that was logged under another name', async () => {
    const u = await signUp('cat_payee');
    const d = await u.detect('QXR ENTERPRISES');
    expect(d.suggestedCategory).toBeUndefined();
    const ok = await request(app).post(`/api/v1/detections/${d.id}/confirm`).set(u.auth).send({ as: 'spend', category: 'Gym', note: 'Monthly pass', name: 'Monthly pass' });
    expect(ok.status).toBe(200);
    expect((await u.detect('QXR Enterprises')).suggestedCategory).toBe('Gym');
  });
});
