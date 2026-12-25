import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ensureDatabaseInitialized } from '../src/db/index.js';

vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-21T06:00:00Z'), shouldAdvanceTime: true });
afterAll(() => vi.useRealTimers());

describe('POST /api/v1/transactions/:id/pay/undo', () => {
  let app, bank, second;
  const users = {};
  const as = (token) => {
    const call = (method) => (path, body) => request(app)[method](path).set('Authorization', `Bearer ${token}`).send(body);
    return { get: call('get'), post: call('post'), patch: call('patch'), delete: call('delete') };
  };
  const signUp = async (name) => {
    const res = await request(app).post('/api/auth/register')
      .send({ email: `undo_${name}_${Date.now()}@example.com`, password: 'password123' });
    return as(res.body.data.token);
  };
  const plan = async (body = {}) => {
    const res = await users.a.post('/api/v1/periods/2026/11/transactions', {
      name: 'Rent', amount: 20000, status: 'planned', origin: 'planned', date: '2026-11-25', category: 'Rent', accountId: bank, ...body
    });
    expect(res.status).toBe(201);
    return res.body.data;
  };
  const balance = async (id) => {
    const res = await users.a.get('/api/v1/accounts?type=bank');
    return res.body.data.find((a) => (a.id || a._id) === id).currentBalance;
  };

  beforeAll(async () => {
    await ensureDatabaseInitialized();
    app = createApp({ sessionSecret: 'undo_secret' });
    users.a = await signUp('a');
    users.b = await signUp('b');
    const add = async (name, isPrimary) => (await users.a.post('/api/bank-accounts', {
      name, accountType: 'checking', openingBalance: 100000, minimumBalance: 0, isPrimary
    })).body.data.id;
    bank = await add('Main', true);
    second = await add('Second', false);
    await users.a.post('/api/months', { year: 2026, month: 11, openingBalance: 100000, incomeAmount: 0 });
  });

  it('brings the plan and both balances back exactly', async () => {
    const tx = await plan();
    const paid = await users.a.post(`/api/v1/transactions/${tx.id}/pay`, { amount: 18000, date: '2026-11-21', accountId: second });
    expect(paid.status).toBe(200);
    expect(await balance(second)).toBe(82000);

    const res = await users.a.post(`/api/v1/transactions/${tx.id}/pay/undo`, { accountId: bank });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'planned', amount: 20000, date: '2026-11-25', accountId: bank });
    expect([await balance(bank), await balance(second)]).toEqual([100000, 100000]);

    // and it can be paid again
    expect((await users.a.post(`/api/v1/transactions/${tx.id}/pay`, {})).status).toBe(200);
    expect((await users.a.post(`/api/v1/transactions/${tx.id}/pay/undo`, {})).status).toBe(200);
  });

  it('puts an achieved goal back to scheduled', async () => {
    const goal = (await users.a.post('/api/months/2026/11/goals', { name: 'Desk', targetAmount: 5000, fundingAccountId: bank })).body.data;
    const { transaction } = (await users.a.post(`/api/goals/${goal.id}/schedule`, { date: '2026-11-28', accountId: bank })).body.data;
    await users.a.post(`/api/v1/transactions/${transaction.id}/pay`, { date: '2026-11-21' });
    expect((await users.a.post(`/api/v1/transactions/${transaction.id}/pay/undo`, {})).status).toBe(200);
    const goals = (await users.a.get('/api/months/2026/11/goals')).body.data;
    expect(goals.find((g) => g.id === goal.id).status).toBe('scheduled');
  });

  it('refuses entries that were never plans, plans not paid yet, and other users', async () => {
    const spend = (await users.a.post('/api/v1/periods/2026/11/transactions', {
      name: 'Tea', amount: 100, status: 'successful', origin: 'spot', date: '2026-11-20', category: 'Food', accountId: bank
    })).body.data;
    expect((await users.a.post(`/api/v1/transactions/${spend.id}/pay/undo`, {})).status).toBe(400);
    const tx = await plan({ name: 'Water' });
    expect((await users.a.post(`/api/v1/transactions/${tx.id}/pay/undo`, {})).status).toBe(400);
    await users.a.post(`/api/v1/transactions/${tx.id}/pay`, { date: '2026-11-21' });
    expect((await users.b.post(`/api/v1/transactions/${tx.id}/pay/undo`, {})).status).toBe(404);
  });

  it('refuses a payment that already has a refund', async () => {
    const tx = await plan({ name: 'Shoes' });
    await users.a.post(`/api/v1/transactions/${tx.id}/pay`, { date: '2026-11-21' });
    const refund = await users.a.post('/api/v1/periods/2026/11/transactions', {
      name: 'Shoes refund', amount: -500, status: 'successful', origin: 'spot', date: '2026-11-21', category: 'Rent',
      accountId: bank, isRefund: true, refundTargetTransactionId: tx.id
    });
    expect(refund.status).toBe(201);
    const res = await users.a.post(`/api/v1/transactions/${tx.id}/pay/undo`, {});
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('refund');
  });

  describe('POST /api/v1/transactions/:id/cancel/undo', () => {
    const cancel = (id, body = {}) => users.a.post(`/api/v1/transactions/${id}/cancel`, body);
    const undo = (id, user = users.a) => user.post(`/api/v1/transactions/${id}/cancel/undo`, {});

    it('brings a cancelled plan back as it was', async () => {
      const tx = await plan({ name: 'Internet' });
      expect((await cancel(tx.id)).body.data.status).toBe('cancelled');
      const res = await undo(tx.id);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ name: 'Internet', status: 'planned', amount: 20000, date: '2026-11-25', accountId: bank });
    });

    it('schedules the goal again, unless it was planned again since', async () => {
      const goal = (await users.a.post('/api/months/2026/11/goals', { name: 'Chair', targetAmount: 5000, fundingAccountId: bank })).body.data;
      const schedule = async () => (await users.a.post(`/api/goals/${goal.id}/schedule`, { date: '2026-11-28', accountId: bank })).body.data.transaction;
      const status = async () => (await users.a.get('/api/months/2026/11/goals')).body.data.find((g) => g.id === goal.id).status;
      const first = await schedule();
      await cancel(first.id, { goalAction: 'return_to_logged' });
      expect(await status()).toBe('logged');
      expect((await undo(first.id)).status).toBe(200);
      expect(await status()).toBe('scheduled');

      await cancel(first.id, { goalAction: 'return_to_logged' });
      await schedule();
      expect((await undo(first.id)).status).toBe(400);
    });

    it('refuses plans that were not cancelled, and other users', async () => {
      const tx = await plan({ name: 'Phone' });
      expect((await undo(tx.id)).status).toBe(400);
      await cancel(tx.id);
      expect((await undo(tx.id, users.b)).status).toBe(404);
    });
  });

  it('Fixed or Variable is kept for monthly plans only', async () => {
    const once = await plan({ name: 'Gift', isFixed: false });
    expect(once.isFixed).toBe(true);
    const monthly = await plan({ name: 'Gym', type: 'recurring', dayOfMonth: 26, isFixed: false });
    expect(monthly.isFixed).toBe(false);
    const edited = await users.a.patch(`/api/v1/transactions/${monthly.id}`, { type: 'one-time', isFixed: false });
    expect(edited.body.data.isFixed).toBe(true);
  });
});
