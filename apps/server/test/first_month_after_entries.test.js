import { describe, it, expect, beforeEach, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// A variable-income user sets up a salary after logging entries without a month (ADR 0082).
describe('First month after entries without one', () => {
  const iso = (daysAgo) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  let app;
  let auth;
  let userId;
  let bankId;
  const send = async (method, path, body) => {
    const res = await request(app)[method](path).set(auth).send(body);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    return res.body.data;
  };
  const entry = (body) => send('post', '/api/v1/transactions', { accountId: bankId, ...body });
  const setUp = (daysAgo = 5, more = {}) => send('post', '/api/salary-templates', salary(daysAgo, more));
  const salary = (daysAgo, more) => ({
    amount: 500000, expectedCreditDay: Number(iso(daysAgo).slice(8)), receivingAccountId: bankId,
    periodType: 'salary_cycle', effectiveDate: iso(daysAgo), markCredited: true, ...more
  });
  const onlyMonth = async () => {
    const months = await send('get', '/api/v1/periods');
    expect(months).toHaveLength(1);
    return send('get', `/api/v1/periods/${months[0].year}/${months[0].month}`);
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp();
  });

  beforeEach(async () => {
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `first_month_${Date.now()}_${Math.random()}@example.com`, password: 'Password123!' });
    userId = reg.body.data.user.id;
    auth = { Authorization: `Bearer ${reg.body.data.token}` };
    bankId = (await send('post', '/api/v1/accounts', {
      name: 'Main', type: 'bank', openingBalance: 1000000, openingBalanceDate: iso(60), isPrimary: true
    })).id;
    await send('put', '/api/settings', { incomeMode: 'irregular' });
  });

  afterEach(async () => {
    if (userId) await db.delete(s.users).where(eq(s.users.id, userId));
  });

  it('opens with what earlier entries left, and lists the ones dated in it', async () => {
    await entry({ name: 'Old rent', amount: 200000, date: iso(20) });
    await entry({ name: 'Tea', amount: 5000, date: iso(2) });
    await entry({ name: 'Phone bill', amount: 30000, plannedAmount: 30000, status: 'planned', origin: 'planned', date: iso(0), plannedDate: iso(0) });
    await setUp();

    const detail = await onlyMonth();
    expect(detail.month.openingBalance).toBe(800000);
    expect(detail.month.accountOpeningBalances).toMatchObject([{ accountId: bankId, amount: 800000 }]);
    expect(detail.transactions.map((t) => t.name).sort()).toEqual(['Monthly Salary', 'Phone bill', 'Tea']);
    const main = await db.query.accounts.findFirst({ where: eq(s.accounts.id, bankId) });
    expect(main.currentBalance).toBe(800000 - 5000 + 500000);
  });

  it('an unpaid plan from before the month moves into it', async () => {
    const plan = await entry({ name: 'Late bill', amount: 1000, plannedAmount: 1000, status: 'planned', origin: 'planned', date: iso(0), plannedDate: iso(0) });
    await db.update(s.transactions).set({ date: iso(20), plannedDate: iso(20) }).where(eq(s.transactions.id, plan.id));
    await setUp();
    const detail = await onlyMonth();
    expect(detail.transactions.find((t) => t.name === 'Late bill')).toMatchObject({ status: 'planned' });
  });

  it('a salary already logged by hand is not added again', async () => {
    await entry({ name: 'Pay', amount: 500000, isIncome: true, date: iso(5) });
    await setUp();
    const detail = await onlyMonth();
    expect(detail.transactions).toHaveLength(1);
    expect(detail.transactions[0]).toMatchObject({ name: 'Pay', origin: 'salary', amount: 500000 });
    expect(detail.month.isSalaryCredited).toBe(true);
    const main = await db.query.accounts.findFirst({ where: eq(s.accounts.id, bankId) });
    expect(main.currentBalance).toBe(1500000);
  });

  describe.each([
    ['a day later', { amount: 500000, daysAgo: 4 }],
    ['days earlier, before the month', { amount: 500000, daysAgo: 8 }],
    ['for a slightly different amount', { amount: 505000, daysAgo: 5 }]
  ])('a salary logged %s', (_, { amount, daysAgo }) => {
    const balance = async () => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, bankId) })).currentBalance;
    let pay;
    beforeEach(async () => { pay = await entry({ name: 'Pay', amount, isIncome: true, date: iso(daysAgo) }); });

    it('is asked about, and nothing is saved until then', async () => {
      const res = await request(app).post('/api/salary-templates').set(auth).send(salary(5));
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'SALARY_MAY_BE_LOGGED', details: { entry: { id: pay.id, name: 'Pay', amount, date: iso(daysAgo) } }
      });
      expect(await send('get', '/api/v1/periods')).toEqual([]);
      expect(await send('get', '/api/salary-templates')).toBeNull();
    });

    it('is used when it is the same one', async () => {
      await setUp(5, { loggedSalaryId: pay.id });
      const { month, transactions, simulation } = await onlyMonth();
      expect(month.isSalaryCredited).toBe(true);
      expect(transactions.filter((t) => t.isIncome)).toHaveLength(1);
      expect(await balance()).toBe(1000000 + amount);
      expect(simulation.todayBalance).toBe(1000000 + amount);
    });

    it('is kept beside the salary when it is another income', async () => {
      await setUp(5, { loggedSalaryId: null });
      expect(await balance()).toBe(1000000 + amount + 500000);
    });
  });

  it('an unrelated income is not asked about', async () => {
    await entry({ name: 'Gift', amount: 100000, isIncome: true, date: iso(4) });
    await setUp();
    expect((await onlyMonth()).transactions).toHaveLength(2);
  });

  it('a scheduled goal is counted once in the advice for another', async () => {
    const watch = await send('post', '/api/v1/goals', { name: 'Watch', targetAmount: 200000, priority: 0 });
    await send('post', `/api/v1/goals/${watch.id}/schedule`, {});
    await send('post', '/api/v1/goals', { name: 'Laptop', targetAmount: 4500000, priority: 1 });
    const now = new Date();
    await send('post', '/api/v1/periods', { year: now.getFullYear(), month: now.getMonth() + 1, incomeAmount: 0, safetyFloor: 0, salaryAccountId: bankId });
    const goals = await send('get', `/api/v1/periods/${now.getFullYear()}/${now.getMonth() + 1}/goals`);
    expect(goals.find((g) => g.name === 'Laptop').recommendation.projectedFloorDeficit).toBe(3700000);
    expect(goals.find((g) => g.name === 'Watch').status).toBe('scheduled');
  });
});
