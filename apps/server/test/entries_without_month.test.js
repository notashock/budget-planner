import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDatabaseInitialized } from '../src/db/index.js';

vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T06:00:00Z'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

// Variable income: the user has no months, and both apps send the same bodies as for a month
describe('Entries of a user without months', () => {
  let app, token, wallet;
  const post = (path, body) => request(app).post(path).set('Authorization', `Bearer ${token}`).send(body);

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({ sessionSecret: 'no_month_secret' });
    const reg = await request(app).post('/api/auth/register').send({ email: `no_month_${Date.now()}@example.com`, password: 'password123' });
    token = reg.body.data.token;
    await post('/api/v1/accounts', { name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true });
    wallet = (await post('/api/v1/accounts', { name: 'Paytm', type: 'wallet', openingBalance: 50000 })).body.data.id;
  });

  it('keeps the name and account of an Android spend', async () => {
    const res = await post('/api/v1/transactions', {
      description: 'Tea', amount: 2000, date: '2026-11-20', type: 'expense', isIncome: false, tag: 'Food', walletId: wallet, accountType: 'wallet'
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Tea', category: 'Food', accountId: wallet, status: 'successful', monthId: null });
  });

  it.each([[25, '2026-11-25'], [21, '2026-11-21'], [5, '2026-12-05'], [31, '2026-11-30']])(
    'dates a monthly bill on day %i at its next date', async (dayOfMonth, date) => {
      const res = await post('/api/v1/transactions', { name: 'Rent', amount: 9000, status: 'planned', origin: 'planned', dayOfMonth, date: null, walletId: wallet });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ name: 'Rent', status: 'planned', date, plannedDate: date, accountId: wallet });
    });
});
