import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

describe('GET /api/v1/reports/breakdown', () => {
  let app, token, bank, wallet, card, other;
  const signUp = async (name) => (await request(app).post('/api/auth/register').send({ email: `${name}_${Date.now()}@example.com`, password: 'password123' })).body.data;
  const get = (path, as = token) => request(app).get(path).set('Authorization', `Bearer ${as}`);
  const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({ sessionSecret: 'breakdown' });
    const reg = await signUp('breakdown');
    token = reg.token;
    other = await signUp('breakdown_other');
    const add = async (body) => (await request(app).post('/api/v1/accounts').set('Authorization', `Bearer ${token}`).send(body)).body.data;
    bank = await add({ name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true });
    wallet = await add({ name: 'Cash', type: 'wallet', openingBalance: 0 });
    card = await add({ name: 'Card', type: 'credit_card', creditLimit: 1000000, statementDay: 5, dueDay: 20 });
    const row = { userId: reg.user.id, status: 'successful', origin: 'spot', category: 'Food', isIncome: false, accountId: bank.id, amount: 0 };
    await db.insert(s.transactions).values([
      { ...row, name: 'Pay', date: iso(0), amount: 50000, isIncome: true, category: 'Work' },
      { ...row, name: 'Lunch', date: iso(0), amount: 700 },
      { ...row, name: 'Tea', date: iso(0), amount: 300 },
      { ...row, name: 'Rent', date: iso(0), amount: 9000, origin: 'planned', category: 'Rent' },
      { ...row, name: 'Swipe', date: iso(0), amount: 2000, accountId: card.id },
      { ...row, name: 'To cash', date: iso(0), amount: 4000, origin: 'transfer', category: 'Transfer', destinationAccountId: wallet.id },
      { ...row, name: 'Not paid', date: iso(0), amount: 99999, status: 'planned' },
      { ...row, name: 'Wifi', date: iso(0), amount: 800, plannedAmount: 900, status: 'planned', origin: 'planned', recurrence: 'monthly', isFixed: false },
      { ...row, name: 'Stopped', date: iso(0), amount: 500, status: 'cancelled', origin: 'planned', recurrence: 'monthly' }
    ]);
  });

  it('adds up everything that settled, and ends on net worth', async () => {
    const res = await get('/api/v1/reports/breakdown');
    expect(res.status).toBe(200);
    const { months, years, recent, scope } = res.body.data;
    expect(scope).toBe('all');
    expect(months[months.length - 1]).toMatchObject({
      income: 50000, spent: 12000, bills: 9000, everyday: 3000,
      // Since the opening balance: the swipe is no saving either way until it is billed
      saved: 40000, savedFrom: { key: null, balance: 100000 },
      // The 2,000 card swipe is not on a bill yet, so net worth leaves it out
      endBalance: 100000 + 50000 - 10000, comparison: null
    });
    expect(years[years.length - 1].spent).toBe(12000);
    expect(recent.today).toBe(3000);
  });

  it('lists the monthly bills, paid or not, and counts the entries of a category', async () => {
    const last = async (query = '') => (await get(`/api/v1/reports/breakdown${query}`)).body.data.months.at(-1);
    const all = await last();
    expect(all.repeating).toEqual([{ name: 'Wifi', date: iso(0), amount: 900, isFixed: false }]);
    expect(all.categories.find((c) => c.name === 'Food').count).toBe(3);
    expect((await last(`?accountId=${wallet.id}`)).repeating).toEqual([]);
  });

  it('projects the savings of the running month from what is planned', async () => {
    const m = (await get('/api/v1/reports/breakdown')).body.data.months.at(-1);
    // 999.99 and 9.00 are planned; at least that much goes before the month ends
    expect(m.projectedSaved).toBeLessThanOrEqual(m.saved - 99999 - 900);
  });

  it('looks at one account, transfers included', async () => {
    const { data } = (await get(`/api/v1/reports/breakdown?accountId=${wallet.id}`)).body;
    expect(data.months[data.months.length - 1]).toMatchObject({ moneyIn: 4000, moneyOut: 0, spent: 0, endBalance: 4000 });
  });

  it("lists the entries behind a month's days", async () => {
    const list = async (query = '', as = token) => (await get(`/api/v1/reports/breakdown/${iso(0).slice(0, 4)}/${Number(iso(0).slice(5, 7))}/entries${query}`, as));
    const all = (await list()).body.data;
    expect(all.map((t) => t.name).sort()).toEqual(['Lunch', 'Pay', 'Rent', 'Swipe', 'Tea', 'To cash']);
    expect(all.find((t) => t.name === 'Pay')).toMatchObject({ amount: 50000, isMove: false, date: iso(0) });
    expect(all.find((t) => t.name === 'Lunch').amount).toBe(-700);
    expect(all.find((t) => t.name === 'To cash').isMove).toBe(true);
    expect((await list(`?accountId=${wallet.id}`)).body.data).toMatchObject([{ name: 'To cash', amount: 4000, isMove: false }]);
    // A whole year holds them too
    const year = await get(`/api/v1/reports/breakdown/${iso(0).slice(0, 4)}/entries`);
    expect(year.body.data.filter((t) => t.isSpend).map((t) => t.name).sort()).toEqual(['Lunch', 'Rent', 'Swipe', 'Tea']);
    expect((await get('/api/v1/reports/breakdown/nope/entries')).status).toBe(400);
    expect((await get(`/api/v1/reports/breakdown/${iso(0).slice(0, 4)}/entries`, other.token)).body.data).toEqual([]);
    expect((await list('', other.token)).body.data).toEqual([]);
    expect((await list(`?accountId=${bank.id}`, other.token)).status).toBe(404);
  });

  it('takes a linked refund off its spend, in the reports and on the entries, and off no balance twice', async () => {
    const user = await signUp('breakdown_refund');
    const as = user.token;
    const post = async (path, body) => (await request(app).post(path).set('Authorization', `Bearer ${as}`).send(body)).body.data;
    const main = await post('/api/v1/accounts', { name: 'Main', type: 'bank', openingBalance: 100000, isPrimary: true });
    const cash = await post('/api/v1/accounts', { name: 'Cash', type: 'wallet', openingBalance: 0 });
    const row = { userId: user.user.id, status: 'successful', origin: 'spot', category: 'Clothes', isIncome: false, accountId: main.id };
    const [shoes] = await db.insert(s.transactions).values({ ...row, name: 'Shoes', date: iso(40), amount: 9000 }).returning();
    await db.insert(s.transactions).values([
      { ...row, name: 'Shoes back', date: iso(0), amount: -2000, category: 'Refund', accountId: cash.id, refundTargetTransactionId: shoes.id },
      { ...row, name: 'Loose', date: iso(0), amount: -100, category: 'Refund' }
    ]);

    const months = async (query = '') => (await get(`/api/v1/reports/breakdown${query}`, as)).body.data.months;
    const key = (daysAgo) => iso(daysAgo).slice(0, 7);
    const then = (list) => list.find((m) => m.key === key(40));
    const all = await months();
    expect(then(all)).toMatchObject({ spent: 7000, endBalance: 91000, categories: [{ name: 'Clothes', amount: 7000, count: 1 }] });
    expect(all.at(-1)).toMatchObject({ spent: -100, endBalance: 93100 });
    expect(then(await months(`?accountId=${main.id}`)).spent).toBe(7000);
    expect((await months(`?accountId=${cash.id}`)).at(-1)).toMatchObject({ spent: 0, endBalance: 2000 });

    const entries = async (day) => (await get(`/api/v1/reports/breakdown/${key(day).slice(0, 4)}/${Number(key(day).slice(5))}/entries`, as)).body.data;
    expect(await entries(40)).toMatchObject([{ name: 'Shoes', amount: -7000, isSpend: true, refunds: [{ name: 'Shoes back', amount: 2000, date: iso(0) }] }]);
    expect((await entries(0)).find((t) => t.name === 'Shoes back')).toMatchObject({ amount: 2000, isSpend: false });

    const listed = (await get('/api/v1/transactions', as)).body.data;
    const spend = listed.find((t) => t.name === 'Shoes');
    expect(spend.amount).toBe(9000);
    expect(spend.refunds).toMatchObject([{ name: 'Shoes back', amount: -2000, accountId: cash.id }]);
    expect(listed.find((t) => t.name === 'Loose')).not.toHaveProperty('refunds');
  });

  it("does not open another user's account, and shows a new user nothing", async () => {
    expect((await get(`/api/v1/reports/breakdown?accountId=${bank.id}`, other.token)).status).toBe(404);
    expect((await get('/api/v1/reports/breakdown', other.token)).body.data).toMatchObject({ months: [], years: [], recent: null });
    expect((await request(app).get('/api/v1/reports/breakdown')).status).toBe(401);
  });
});
