import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { eq, inArray } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized, syncHoldingsSchema } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { todayIso } from '../src/utils/clock.js';

// The balance sheet and the money plan (ADR 0098)
describe('/api/v1/wealth', () => {
  let app;
  const people = {};
  const call = (who, method, path, body) => {
    const req = request(app)[method](`/api/v1${path}`).set(people[who].auth);
    return body === undefined ? req : req.send(body);
  };
  const add = (body, who = 'asha') => call(who, 'post', '/wealth/holdings', body);
  const page = async (who = 'asha') => (await call(who, 'get', '/wealth')).body.data;
  /** The first day of the month `back` months ago. */
  const monthStart = (back) => {
    const [y, m] = todayIso().split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    await syncHoldingsSchema(); // safe to run again
    app = createApp();
    for (const who of ['asha', 'ravi', 'mira']) {
      const reg = await request(app).post('/api/auth/register')
        .send({ email: `wealth_${who}_${Date.now()}@example.com`, password: 'Password123!' });
      people[who] = { id: reg.body.data.user.id, auth: { Authorization: `Bearer ${reg.body.data.token}` } };
      const acc = await call(who, 'post', '/accounts', { name: 'Main', type: 'bank', openingBalance: 5000000, isPrimary: true });
      people[who].accountId = acc.body.data.id;
    }
  });

  afterAll(async () => {
    await db.delete(s.users).where(inArray(s.users.id, Object.values(people).map((p) => p.id)));
  });

  it('needs a login, and starts from the accounts alone', async () => {
    expect((await request(app).get('/api/v1/wealth')).status).toBe(401);
    expect(await page()).toMatchObject({
      sheet: { inAccounts: 5000000, savings: 0, everyday: 5000000, owned: 5000000, owed: 0, netWorth: 5000000 },
      pattern: null, plan: null, cards: [], holdings: [],
      accounts: [{ name: 'Main', type: 'bank', balance: 5000000 }]
    });
  });

  it('gives one past month: how it began and ended, and its split', async () => {
    const [y, m] = monthStart(1).split('-').map(Number);
    const empty = await call('mira', 'get', `/wealth/${y}/${m}`);
    expect(empty.body.data).toEqual({ key: monthStart(1).slice(0, 7), month: null, close: null });
    for (const body of [
      { type: 'income', name: 'Pay', amount: 6000000, isIncome: true, category: 'Salary' },
      { name: 'Shoes', amount: 1000000, category: 'Shopping' }
    ]) {
      const made = await call('mira', 'post', '/transactions', { ...body, date: monthStart(1), accountId: people.mira.accountId, status: 'successful' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
    const { month, close } = (await call('mira', 'get', `/wealth/${y}/${m}`)).body.data;
    expect(month).toMatchObject({ income: 6000000, needs: 0, wants: 1000000, saved: 5000000 });
    expect(close).toMatchObject({ income: 6000000, spent: 1000000, invested: 0, saved: 5000000 });
    expect(close.netCash - close.opening).toBe(close.saved);
    expect((await call('mira', 'get', `/wealth/${y}/13`)).status).toBe(400);
    expect((await request(app).get(`/api/v1/wealth/${y}/${m}`)).status).toBe(401);
  });

  it('adds, changes and removes holdings, and each answer is the whole page', async () => {
    const added = await add({ kind: 'asset', type: 'property', name: ' Flat ', value: 200000000, monthlyIncome: 1500000 });
    expect(added.status).toBe(201);
    expect(added.body.data.holdings).toEqual([{
      id: expect.any(String), kind: 'asset', type: 'property', name: 'Flat', value: 200000000,
      valuedOn: todayIso(), monthlyIncome: 1500000, rate: null, includesLogged: false,
      // Nothing known of its cost, and no entries yet (ADR 0101)
      putIn: null, inIt: null, gotBack: 0, paid: 0, gain: null, isClosed: false, moves: []
    }]);
    const loan = await add({ kind: 'loan', type: 'home', name: 'Home loan', value: 120000000, rate: 8.5 });
    expect(loan.body.data.sheet).toMatchObject({ assets: 200000000, loans: 120000000, netWorth: 85000000, monthlyIncome: 1500000 });

    const { id } = loan.body.data.holdings[1];
    const paid = await call('asha', 'patch', `/wealth/holdings/${id}`, { value: 110000000, rate: null, kind: 'asset' });
    expect(paid.body.data.holdings[1]).toMatchObject({ kind: 'loan', name: 'Home loan', value: 110000000, rate: null });

    const removed = await call('asha', 'delete', `/wealth/holdings/${id}`);
    expect(removed.body.data.holdings.map((h) => h.name)).toEqual(['Flat']);
  });

  it('refuses what makes no sense', async () => {
    const good = { kind: 'investment', type: 'stocks', name: 'Shares', value: 100 };
    const bad = [
      { kind: 'car' }, { type: 'home' }, { name: ' ' }, { name: 'x'.repeat(61) }, { value: -1 }, { value: 'lots' },
      { value: undefined }, { value: 1e15 }, { monthlyIncome: -5 }, { kind: 'loan', type: 'home', rate: 101 }
    ];
    for (const change of bad) {
      expect((await add({ ...good, ...change })).status, JSON.stringify(change)).toBe(400);
    }
    expect((await call('asha', 'patch', '/wealth/holdings/not-an-id', { value: 1 })).status).toBe(404);
  });

  it("never shows or changes someone else's holdings", async () => {
    const { holdings: [flat] } = await page();
    expect((await page('ravi')).holdings).toEqual([]);
    expect((await call('ravi', 'patch', `/wealth/holdings/${flat.id}`, { value: 1 })).status).toBe(404);
    expect((await call('ravi', 'delete', `/wealth/holdings/${flat.id}`)).status).toBe(404);
    expect((await page()).holdings[0].value).toBe(200000000);
  });

  it('reads the pattern from whole months and says where the money should go', async () => {
    const row = { userId: people.ravi.id, accountId: people.ravi.accountId, status: 'successful', origin: 'spot', isIncome: false };
    await db.insert(s.transactions).values([1, 2, 3].flatMap((back) => {
      const date = monthStart(back);
      return [
        { ...row, name: 'Pay', date, amount: 6000000, isIncome: true, category: 'Salary' },
        { ...row, name: 'Rent', date, amount: 2000000, category: 'Rent' },
        { ...row, name: 'Shoes', date, amount: 1000000, category: 'Shopping' },
        { ...row, name: 'SIP', date, amount: 500000, category: 'Investment' }
      ];
    }));
    const { sheet, pattern, plan, emergencyFund, details } = await page('ravi');
    expect(emergencyFund).toMatchObject({ target: 9000000, have: 9500000, left: 0, monthly: 0, months: 3 });
    expect(details.logged.map((l) => [l.label, l.amount])).toEqual([['SIP', 500000], ['SIP', 500000], ['SIP', 500000]]);
    expect(sheet).toMatchObject({ loggedInvestments: 1500000, investments: 1500000, inAccounts: 12500000 });
    expect(pattern).toMatchObject({ months: 3, income: 6000000, needs: 2000000, wants: 1000000, saved: 3000000, invested: 500000 });
    // 95,000 past a usual month: 90,000 is the full emergency fund, the rest can be invested
    expect(plan).toMatchObject({ reserveTarget: 9000000, reserveMonths: 3 });
    expect(plan.steps).toEqual([expect.objectContaining({ kind: 'invest', now: 500000, monthly: 3000000 })]);

    // A holding that includes the logged SIPs replaces them
    const fund = await add({ kind: 'investment', type: 'mutual_fund', name: 'Index fund', value: 1700000, includesLogged: true }, 'ravi');
    expect(fund.body.data.sheet).toMatchObject({ loggedInvestments: 0, investments: 1700000 });
    expect(fund.body.data.holdings[0].includesLogged).toBe(true);
  });

  it('leaves the ledger untouched', async () => {
    const [account] = await db.select().from(s.accounts).where(eq(s.accounts.id, people.asha.accountId));
    expect(account.currentBalance).toBe(5000000);
    expect(await db.$count(s.transactions, eq(s.transactions.userId, people.asha.id))).toBe(0);
  });
});
