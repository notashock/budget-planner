import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, runMigrations } from '../src/db/index.js';
import * as s from '../src/db/schema.js';

// Milestone 1 gaps G13, G14, G15, G18: values and changes the server must refuse.
const now = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const today = iso(now);
const inDays = (n) => iso(new Date(now.getTime() + n * 864e5));

describe('What the server refuses', () => {
  let app;
  let auth;
  let userId;
  let bankId;
  let walletId;
  const call = (method, url, body) => request(app)[method](url).set(auth).send(body);
  const entry = (body) => call('post', '/api/v1/transactions', {
    name: 'Snacks', amount: 25000, date: today, status: 'successful', accountId: bankId, ...body
  });
  const balance = async (id = bankId) => (await db.query.accounts.findFirst({ where: eq(s.accounts.id, id) })).currentBalance;

  beforeAll(async () => {
    await runMigrations();
    app = createApp();
    const reg = await request(app).post('/api/auth/register').send({ email: `rules_${Date.now()}@example.com`, password: 'Password123!' });
    auth = { Authorization: `Bearer ${reg.body.data.token}` };
    userId = reg.body.data.user.id;
    bankId = (await call('post', '/api/v1/accounts', { name: 'Main', type: 'bank', openingBalance: 1000000, isPrimary: true })).body.data.id;
    walletId = (await call('post', '/api/v1/accounts', { name: 'Cash', type: 'wallet', openingBalance: 0 })).body.data.id;
  });

  it('refuses impossible entries with a clear 400, and saves nothing', async () => {
    const before = await balance();
    const bad = [
      { amount: 0 }, { amount: 0.2 }, { amount: 'abc' }, { amount: 1e30 }, { amount: 99999999999 * 100 },
      { date: '2026-02-31' }, { date: '2026-1-5' }, { date: 'garbage' }, { plannedDate: 'abcd' },
      { status: 'banana' }, { origin: 'banana' }, { name: 'x'.repeat(50000) }, { name: 42 }, { note: 7 },
      { accountId: 'not-an-id' }, { accountId: '00000000-0000-4000-8000-000000000000' }
    ];
    for (const body of bad) {
      const res = await entry(body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(res.body.error.message).not.toMatch(/unexpected/i);
    }
    expect(await balance()).toBe(before);
  });

  it('refuses impossible goals, accounts, months and sign-ins', async () => {
    const goals = '/api/v1/periods/2026/11/goals';
    await call('post', '/api/v1/periods', { year: 2026, month: 11 });
    for (const [method, url, body] of [
      ['post', goals, { name: 'Bike', targetAmount: -500 }],
      ['post', goals, { name: 'Bike', targetAmount: 'abc' }],
      ['post', goals, { name: 'Bike', targetAmount: 500, status: 'banana' }],
      ['post', '/api/v1/accounts', { name: 'X', type: 'crypto' }],
      ['patch', `/api/v1/accounts/${bankId}`, { openingBalance: 'abc' }],
      ['post', '/api/v1/periods', { year: -5, month: 1 }],
      ['post', '/api/v1/periods', { year: 2026, month: 5.5 }],
      ['post', '/api/v1/periods/abc/5/transactions', { name: 'A', amount: 100 }],
      ['post', '/api/auth/login', { email: { a: 1 }, password: 'x' }]
    ]) {
      const res = await call(method, url, body);
      expect(res.status, `${url} ${JSON.stringify(body)}`).toBe(400);
    }
    const bank = await db.query.accounts.findFirst({ where: eq(s.accounts.id, bankId) });
    expect(bank.openingBalance).toBe(1000000);
    // Text such as "₹1,200" is still a number
    expect((await call('patch', `/api/v1/accounts/${walletId}`, { minimumBalance: '₹1,200' })).body.data.minimumBalance).toBe(1200);
  });

  it('refuses a payment of zero or less, and a settled entry without an account', async () => {
    const plan = (await entry({ name: 'Bill', status: 'planned', origin: 'planned', date: inDays(2) })).body.data;
    for (const amount of [-25000, 0]) {
      expect((await call('post', `/api/v1/transactions/${plan.id}/pay`, { amount })).status).toBe(400);
    }
    const spend = (await entry({ name: 'Tea' })).body.data;
    expect((await call('patch', `/api/v1/transactions/${spend.id}`, { accountId: null })).status).toBe(400);
  });

  it('refuses a transfer dated ahead, which would move the money today', async () => {
    const body = { sourceAccountId: bankId, destinationAccountId: walletId, amount: 1000 };
    expect((await call('post', '/api/v1/transfers', { ...body, date: inDays(90) })).status).toBe(400);
    expect((await entry({ origin: 'transfer', destinationAccountId: walletId, date: inDays(90) })).status).toBe(400);
    const made = await call('post', '/api/v1/transfers', { ...body, date: today });
    expect(made.status).toBe(201);
    expect((await call('patch', `/api/v1/transfers/${made.body.data.transfer?.id || made.body.data.id}`, { date: inDays(90) })).status).toBe(400);
  });

  it('keeps a refunded spend at least as big as its refunds', async () => {
    const spend = (await entry({ name: 'Shoes', amount: 25000 })).body.data;
    // Linked straight in the database: how a refund gets its link is covered elsewhere
    const refund = (await entry({ name: 'Shoes refund', amount: -5000 })).body.data;
    await db.update(s.transactions).set({ refundTargetTransactionId: spend.id }).where(eq(s.transactions.id, refund.id));
    const before = await balance();

    expect((await call('patch', `/api/v1/transactions/${spend.id}`, { amount: 2000 })).status).toBe(400);
    expect((await call('patch', `/api/v1/transactions/${spend.id}`, { status: 'cancelled' })).status).toBe(400);
    const refused = await call('delete', `/api/v1/transactions/${spend.id}`);
    expect(refused.status).toBe(400);
    expect(refused.body.error.message).toContain('Delete the refund first');
    expect(await balance()).toBe(before);

    expect((await call('patch', `/api/v1/transactions/${spend.id}`, { amount: 5000 })).status).toBe(200);
    expect((await call('delete', `/api/v1/transactions/${refund.id}`)).status).toBe(200);
    expect((await call('delete', `/api/v1/transactions/${spend.id}`)).status).toBe(200);
  });

  it('refuses a refund for a spend that does not exist', async () => {
    const res = await entry({ amount: -100, refundTargetTransactionId: '00000000-0000-4000-8000-000000000000' });
    expect(res.status).toBe(400);
  });

  it('keeps transfers in a closed month as they are', async () => {
    const [month] = await db.insert(s.months).values({ userId, year: 2025, month: 1, startDate: '2025-01-01', endDate: '2025-01-31' }).returning();
    const made = (await call('post', '/api/v1/transfers', { sourceAccountId: bankId, destinationAccountId: walletId, amount: 700, date: '2025-01-10' })).body.data;
    const id = made.transfer?.id || made.id;
    await db.update(s.months).set({ isClosed: true }).where(eq(s.months.id, month.id));

    expect((await call('patch', `/api/v1/transfers/${id}`, { amount: 900 })).status).toBe(400);
    expect((await call('delete', `/api/v1/transfers/${id}`)).status).toBe(400);
    expect((await db.query.transfers.findFirst({ where: eq(s.transfers.id, id) })).amount).toBe(700);
  });

  it('"Update standard monthly salary" changes the template', async () => {
    const saved = await call('post', '/api/salary-templates', { amount: 8000000, expectedCreditDay: 1, receivingAccountId: bankId, periodType: 'calendar_month' });
    expect(saved.status).toBe(201);
    const salary = (await entry({ name: 'Monthly Salary', origin: 'salary', category: 'Salary', isIncome: true, amount: 8000000 })).body.data;
    expect((await call('patch', `/api/v1/transactions/${salary.id}`, { amount: 9000000, updateSalaryTemplate: true })).status).toBe(200);
    const template = await db.query.salaryTemplates.findFirst({ where: and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)) });
    expect(template.amount).toBe(9000000);
  });
});
