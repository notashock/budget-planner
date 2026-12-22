import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { calculateIrregularMetrics } from '@budget/engine';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

describe('A long history', () => {
  let token, app, rows, accounts;
  const get = (path) => request(app).get(path).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({ sessionSecret: 'long_history' });
    const reg = (await request(app).post('/api/auth/register').send({ email: `long_${Date.now()}@example.com`, password: 'password123' })).body.data;
    token = reg.token;
    const add = async (body) => (await request(app).post('/api/v1/accounts').set('Authorization', `Bearer ${token}`).send(body)).body.data;
    const bank = await add({ name: 'Main', type: 'bank', openingBalance: 900000, openingBalanceDate: '2025-03-10', isPrimary: true });
    const wallet = await add({ name: 'Paytm', type: 'wallet', openingBalance: 5000 });
    const card = await add({ name: 'Card', type: 'credit_card', creditLimit: 1000000, statementDay: 5, dueDay: 20 });
    accounts = [bank, wallet];
    const kinds = [
      { origin: 'spot', category: 'Food' }, { origin: 'spot', category: 'Rent', status: 'planned' }, { origin: 'spot', category: 'Work', isIncome: true },
      { origin: 'spot', category: 'Food', amount: -300 }, { origin: 'held_in', category: 'Held' }, { origin: 'lent_out', category: 'Lent' },
      { origin: 'transfer', category: 'Transfer', accountId: bank.id, destinationAccountId: wallet.id }, { origin: 'spot', category: 'Fuel', accountId: card.id }
    ];
    await db.insert(s.transactions).values(Array.from({ length: 800 }, (_, i) => ({
      userId: reg.user.id, name: `Entry ${i}`, status: 'successful', amount: 100 + i, accountId: i % 3 ? bank.id : wallet.id, isIncome: false,
      ...kinds[i % kinds.length],
      date: new Date(Date.UTC(2025, 0, 1 + (i * 7) % 690)).toISOString().slice(0, 10)
    })));
    rows = (await get('/api/v1/transactions')).body.data;
    accounts = [...(await get('/api/v1/accounts?type=bank')).body.data, ...(await get('/api/v1/accounts?type=wallet')).body.data];
  });

  it.each(['?asOfDate=2026-06-15', '?asOfDate=2025-04-01', ''])('the report adds up to the same figures as every entry one by one %s', async (qs) => {
    const asOfDate = qs.split('=')[1];
    const expected = calculateIrregularMetrics({ transactions: rows, accounts, asOfDate });
    const { data } = (await get(`/api/v1/reports/irregular${qs}`)).body;
    for (const key of ['currentBalance', 'trailing12mIncome', 'trailing12mSpending', 'monthsOfHistory', 'avgMonthlySpending', 'quarterly', 'yearly']) {
      expect(data[key], key).toEqual(expected[key]);
    }
  });

  it('limit gives the newest entries and every plan', async () => {
    const page = (await get('/api/v1/transactions?limit=50')).body.data;
    const settled = page.filter((t) => t.status !== 'planned');
    expect(settled.map((t) => t.date)).toEqual(rows.filter((t) => t.status !== 'planned').slice(0, 50).map((t) => t.date));
    expect(page.filter((t) => t.status === 'planned')).toHaveLength(100);
    expect([...page].sort((a, b) => b.date.localeCompare(a.date)).map((t) => t.date)).toEqual(page.map((t) => t.date));
  });

  it('a row names its account without carrying all of it', () => {
    expect(Object.keys(rows[0].account)).not.toContain('openingBalance');
    expect(rows[0].account.name).toBeTruthy();
    expect(rows[0].accountType).toBeTruthy();
  });
});
