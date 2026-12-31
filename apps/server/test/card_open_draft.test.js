import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { and, eq } from 'drizzle-orm';
import { db, runMigrations } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// A card bill stays open until the user generates it (ADR 0104). Bill day 15, due day 5.
describe('A card bill the user has not generated yet', () => {
  let app;
  let users = 0;
  let call;
  let bankId;
  let cardId;

  let email;
  let auth;
  // Moves to a day and signs in again: the last day's session has ended
  const on = async (date) => {
    vi.setSystemTime(new Date(`${date}T06:00:00Z`));
    if (!email) return;
    const res = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
    auth = { Authorization: `Bearer ${res.body.data.token}` };
  };
  const card = () => call('get', `/api/v1/cards/${cardId}`);
  const swipe = (amount, date) => call('post', '/api/v1/transactions', { name: 'Swipe', amount, origin: 'spot', date, accountId: cardId, category: 'Food' });
  const confirm = (id, body = {}) => call('post', `/api/v1/cards/statements/${id}/confirm`, body);
  const sim = async () => (await call('get', '/api/v1/periods/2026/12')).simulation;
  const netWorth = async () => (await call('get', '/api/v1/periods/2026/12/summary')).netWorth;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-02T06:00:00Z'), shouldAdvanceTime: true });
    await runMigrations();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  beforeEach(async () => {
    email = null;
    await on('2026-12-02');
    users += 1;
    email = `draft_${process.hrtime.bigint()}_${users}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ email, password: 'Password123!' });
    auth = { Authorization: `Bearer ${reg.body.data.token}` };
    call = async (method, path, body) => {
      const req = request(app)[method](path).set(auth);
      const res = await (body ? req.send(body) : req);
      expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
      return res.body.data;
    };
    bankId = (await call('post', '/api/v1/accounts', { name: 'Main', type: 'bank', openingBalance: 10000000, isPrimary: true })).id;
    await call('post', '/api/months', { year: 2026, month: 12, openingBalance: 10000000, incomeAmount: 0, safetyFloor: 0, salaryAccountId: bankId });
    cardId = (await call('post', '/api/v1/accounts', {
      name: 'Visa', type: 'credit_card', creditLimit: 5000000, statementDay: 15, dueDay: 5, payFromAccountId: bankId, currentOutstanding: 0, openingBalanceDate: '2026-12-01'
    })).id;
    await swipe(200000, '2026-12-02');
  });

  it('takes in new entries, as unbilled, and only bills them when generated', async () => {
    await on('2026-12-18');
    await card();
    await swipe(50000, '2026-12-18');

    let c = await card();
    expect(c.openBill).toMatchObject({ isDraft: true, amount: 250000, remaining: 250000 });
    expect(c.generatedBill).toBeNull();
    expect(c).toMatchObject({ unbilledSoFar: 250000, cycleStart: '2026-12-01', cycleEnd: '2026-12-15', cycleDueDate: '2027-01-05' });
    expect(c.statements[0]).toMatchObject({ computedAmount: 250000, newSpend: 250000 });
    expect(await sim()).toMatchObject({ cardReserve: 0, cardUnbilled: 250000 });
    expect((await netWorth()).cardsOwed).toBe(0);

    await confirm(c.openBill.statementId);
    c = await card();
    expect(c.openBill).toMatchObject({ isDraft: false, amount: 250000, remaining: 250000, dueDate: '2027-01-05' });
    expect(c.unbilledSoFar).toBe(0);
    expect(c.cycleEnd).toBe('2027-01-15');

    // The same day, after generating: the next bill's
    await swipe(30000, '2026-12-18');
    c = await card();
    expect(c.openBill.remaining).toBe(250000);
    expect(c.unbilledSoFar).toBe(30000);
    expect(await sim()).toMatchObject({ cardReserve: 250000, cardUnbilled: 30000 });
    expect((await netWorth()).cardsOwed).toBe(250000);

    // Paid the day it was generated
    await call('post', `/api/v1/cards/statements/${c.openBill.statementId}/pay`, {});
    c = await card();
    expect(c.openBill).toBeNull();
    expect(c).toMatchObject({ outstanding: 30000, unbilledSoFar: 30000 });
    expect(await sim()).toMatchObject({ cardReserve: 0, cardUnbilled: 30000 });

    // The next bill holds only that
    await on('2027-01-16');
    c = await card();
    expect(c.statements[0]).toMatchObject({ cycleEnd: '2027-01-15', amount: 30000, newSpend: 30000 });
  });

  it('keeps what the bank did not bill as unbilled', async () => {
    await on('2026-12-18');
    await swipe(50000, '2026-12-18');
    await confirm((await card()).openBill.statementId, { statementAmount: 200000 });
    const c = await card();
    expect(c).toMatchObject({ outstanding: 250000, unbilledSoFar: 50000 });
    expect(c.openBill.remaining).toBe(200000);
    expect(await sim()).toMatchObject({ cardReserve: 200000, cardUnbilled: 50000 });
  });

  it('plans only what is left when some was paid before generating', async () => {
    await on('2026-12-18');
    await call('post', '/api/v1/transfers', { sourceAccountId: bankId, destinationAccountId: cardId, amount: 80000, date: '2026-12-18' });
    const { plannedTransaction, card: c } = await confirm((await card()).openBill.statementId);
    expect(c.openBill).toMatchObject({ amount: 200000, remaining: 120000 });
    expect(plannedTransaction.amount).toBe(120000);
  });

  it('leaves the bill generated before as the one owed until the new one is generated', async () => {
    await on('2026-12-16');
    await confirm((await card()).openBill.statementId, { plannedDate: '2027-01-05' });
    await on('2026-12-20');
    await swipe(70000, '2026-12-20');
    await on('2027-01-16');
    let c = await card();
    expect(c.openBill).toMatchObject({ isDraft: true, remaining: 270000 });
    expect(c.generatedBill).toMatchObject({ remaining: 200000, dueDate: '2027-01-05' });
    expect(c.unbilledSoFar).toBe(70000);

    await confirm(c.openBill.statementId);
    c = await card();
    expect(c.generatedBill).toMatchObject({ remaining: 270000 });
    expect(c.statements.map((st) => st.status)).toEqual(['open', 'carried']);
    // One planned payment, for the new bill
    const plans = await db.query.transactions.findMany({
      where: and(eq(s.transactions.destinationAccountId, cardId), eq(s.transactions.origin, 'planned'))
    });
    expect(plans.filter((p) => p.status !== 'cancelled').map((p) => p.amount)).toEqual([270000]);
  });

  it('sends entries after a bill date with nothing owed to the next bill', async () => {
    await call('post', '/api/v1/transfers', { sourceAccountId: bankId, destinationAccountId: cardId, amount: 200000, date: '2026-12-02' });
    await on('2026-12-18');
    await card();
    await swipe(50000, '2026-12-18');
    const c = await card();
    expect(c.openBill).toBeNull();
    expect(c).toMatchObject({ unbilledSoFar: 50000, cycleEnd: '2027-01-15' });
  });
});
