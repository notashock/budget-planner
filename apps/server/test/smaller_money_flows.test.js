import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { runMigrations, pool } from '../src/db/index.js';

// Gap G35 from the milestone 1 audit, through the API.
const TODAY = '2026-12-22';

describe('Smaller money flows', () => {
  let app;
  let users = 0;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T06:00:00Z`), shouldAdvanceTime: true });
    await runMigrations();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  /** A new signed-in user, with helpers that return the response data. */
  async function newUser() {
    users += 1;
    const email = `money_${process.hrtime.bigint()}_${users}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ email, password: 'Password123!' });
    expect(reg.status).toBe(201);
    const auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const call = (method, path, body) => {
      const req = request(app)[method](path).set(auth);
      return body ? req.send(body) : req;
    };
    const ok = async (method, path, body) => {
      const res = await call(method, path, body);
      expect(res.status, `${method} ${path}: ${JSON.stringify(res.body.error || '')}`).toBeLessThan(300);
      return res.body.data ?? res.body;
    };
    return {
      id: reg.body.data.user.id,
      call,
      ok,
      account: (body) => ok('post', '/api/v1/accounts', body),
      balance: async (id) => {
        const { rows } = await pool.query('SELECT current_balance FROM accounts WHERE id = $1', [id]);
        return Number(rows[0].current_balance);
      },
      month: (year, month, body = {}) => ok('post', '/api/v1/periods', { year, month, incomeAmount: 0, safetyFloor: 0, unplannedAllowance: 0, ...body }),
      cycle: (year, month, startDate, endDate) => pool.query(
        'UPDATE months SET start_date = $1, end_date = $2 WHERE user_id = $3 AND year = $4 AND month = $5',
        [startDate, endDate, reg.body.data.user.id, year, month]
      ),
      plan: async (year, month) => ok('get', `/api/v1/periods/${year}/${month}`),
      spend: (body) => ok('post', '/api/v1/transactions', { name: 'Spend', date: TODAY, status: 'successful', ...body }),
      rows: async (where = 'true') => (await pool.query(`SELECT * FROM transactions WHERE user_id = $1 AND ${where} ORDER BY date, created_at`, [reg.body.data.user.id])).rows
    };
  }

  async function withBill(over = {}) {
    const u = await newUser();
    const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 5000000, isPrimary: true });
    await u.month(2026, 12);
    const bill = await u.ok('post', '/api/v1/periods/2026/12/transactions', {
      name: 'Rent', amount: 2000000, date: '2026-12-24', category: 'Utilities', origin: 'planned', status: 'planned', accountId: bank.id, ...over
    });
    return { u, bank, bill };
  }
  const planned = (u) => u.rows("status = 'planned'");

  describe('paying part of a bill', () => {
    it('keeps the rest planned in the same step', async () => {
      const { u, bank, bill } = await withBill();
      const paid = await u.ok('post', `/api/v1/transactions/${bill.id}/pay`, {
        amount: 1500000, accountId: bank.id, date: TODAY,
        remainder: { amount: 500000, name: 'Rent (remainder)', category: 'Utilities', date: '2026-12-28', accountId: bank.id }
      });
      expect(paid).toMatchObject({ status: 'successful', amount: 1500000 });
      expect(await planned(u)).toMatchObject([{ name: 'Rent (remainder)', amount: '500000', planned_amount: '500000', date: '2026-12-28', account_id: bank.id }]);
      expect(await u.balance(bank.id)).toBe(3500000);
    });

    it('leaves the bill unpaid when the rest cannot be saved', async () => {
      const { u, bank, bill } = await withBill();
      const res = await u.call('post', `/api/v1/transactions/${bill.id}/pay`, {
        amount: 1500000, accountId: bank.id, date: TODAY, remainder: { amount: -5, date: '2026-12-28' }
      });
      expect(res.status).toBe(400);
      expect(await planned(u)).toMatchObject([{ id: bill.id, amount: '2000000' }]);
      expect(await u.balance(bank.id)).toBe(5000000);
    });
  });

  describe('editing a scheduled goal', () => {
    async function withScheduledGoal() {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 5000000, isPrimary: true });
      const second = await u.account({ name: 'Second', type: 'bank', openingBalance: 5000000 });
      await u.month(2026, 12);
      const goal = await u.ok('post', '/api/v1/periods/2026/12/goals', { name: 'Desk', targetAmount: 2000000, priority: 0 });
      const { transaction } = await u.ok('post', `/api/v1/goals/${goal.id}/schedule`, { date: '2026-12-28' });
      return { u, bank, second, goal, payment: transaction };
    }

    it('changes its planned payment too, and keeps the date', async () => {
      const { u, second, goal, payment } = await withScheduledGoal();
      await u.ok('patch', `/api/v1/goals/${goal.id}`, { name: 'Big desk', targetAmount: 2100000, fundingAccountId: second.id });
      expect(await planned(u)).toMatchObject([{
        id: payment.id, name: 'Big desk', amount: '2100000', planned_amount: '2100000', date: '2026-12-28', account_id: second.id
      }]);
    });

    it('keeps an amount changed on the payment itself', async () => {
      const { u, goal, payment } = await withScheduledGoal();
      await u.ok('patch', `/api/v1/transactions/${payment.id}`, { amount: 1800000 });
      await u.ok('patch', `/api/v1/goals/${goal.id}`, { name: 'Big desk', targetAmount: 2100000 });
      expect(await planned(u)).toMatchObject([{ name: 'Big desk', amount: '1800000', planned_amount: '1800000' }]);
    });

    it('leaves a payment already made as it was', async () => {
      const { u, bank, goal, payment } = await withScheduledGoal();
      await u.ok('post', `/api/v1/transactions/${payment.id}/pay`, { accountId: bank.id, date: TODAY });
      await u.ok('patch', `/api/v1/goals/${goal.id}`, { targetAmount: 2100000 });
      expect(await u.rows()).toMatchObject([{ status: 'successful', amount: '2000000' }]);
      expect(await u.balance(bank.id)).toBe(3000000);
    });
  });

  it('a month still names an archived wallet its entries used, and no other', async () => {
    const u = await newUser();
    const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 5000000, isPrimary: true });
    const wallet = await u.account({ name: 'Travel cash', type: 'wallet', openingBalance: 0 });
    const unused = await u.account({ name: 'Unused', type: 'wallet', openingBalance: 0 });
    await u.month(2026, 12);
    const move = (from, to) => u.ok('post', '/api/v1/transfers', { sourceAccountId: from.id, destinationAccountId: to.id, amount: 100000, date: TODAY });
    await move(bank, wallet);
    await move(wallet, bank);
    expect((await u.plan(2026, 12)).archivedAccounts).toEqual([]);
    await u.ok('delete', `/api/v1/accounts/${wallet.id}`);
    await u.ok('delete', `/api/v1/accounts/${unused.id}`);
    const month = await u.plan(2026, 12);
    expect(month.archivedAccounts).toMatchObject([{ id: wallet.id, name: 'Travel cash', type: 'wallet' }]);
    expect(month.wallets).toEqual([]);
  });

  it('a changed bill amount is the amount Plan and "Mark as paid" use', async () => {
    const { u, bank, bill } = await withBill();
    await u.ok('patch', `/api/v1/transactions/${bill.id}`, { amount: 2300000 });
    expect(await planned(u)).toMatchObject([{ amount: '2300000', planned_amount: '2300000' }]);
    await u.ok('post', `/api/v1/transactions/${bill.id}/pay`, { accountId: bank.id, date: TODAY });
    expect(await u.balance(bank.id)).toBe(2700000);
    // What was planned stays next to what was paid
    await u.ok('patch', `/api/v1/transactions/${bill.id}`, { amount: 2200000 });
    expect(await u.rows()).toMatchObject([{ amount: '2200000', planned_amount: '2300000' }]);
  });

  it('scheduling a goal again moves its plan instead of adding another', async () => {
    const { u } = await withBill();
    const goal = await u.ok('post', '/api/v1/periods/2026/12/goals', { name: 'Shoes', targetAmount: 300000 });
    await u.ok('post', `/api/v1/goals/${goal.id}/schedule`, { date: '2026-12-26' });
    await u.ok('post', `/api/v1/goals/${goal.id}/schedule`, { scheduledDate: '2026-12-29' });
    expect(await u.rows("origin = 'goal'")).toMatchObject([{ date: '2026-12-29', planned_date: '2026-12-29', amount: '300000', status: 'planned' }]);
  });

  describe('month-end review income', () => {
    const review = async (u) => (await u.ok('get', '/api/v1/periods/2026/12/month-end-review')).totalIncome;

    it('counts a logged salary once, with other income added', async () => {
      const u = await newUser();
      const bank = await u.account({ name: 'Main', type: 'bank', openingBalance: 0, isPrimary: true });
      await u.month(2026, 12, { incomeAmount: 8000000 });
      const income = (body) => u.ok('post', '/api/v1/periods/2026/12/transactions', { date: '2026-12-20', status: 'successful', isIncome: true, accountId: bank.id, ...body });
      await income({ name: 'Gift', amount: 100000, category: 'Gift' });
      expect(await review(u)).toBe(8100000);
      await income({ name: 'Salary', amount: 8200000, category: 'Salary', origin: 'salary' });
      expect(await review(u)).toBe(8300000);
    });
  });
});
