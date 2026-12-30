import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { and, eq } from 'drizzle-orm';

// Sessions run out in 14 days, so a jump in time signs in again
async function signIn(app, email) {
  const res = await request(app).post('/api/auth/login').send({ email, password: 'Password123!' });
  return { Authorization: `Bearer ${res.body.data.token}` };
}

// ADR 0099: the cycle in force stays open until the next salary is logged. Paid on the 30th;
// the cycle is 30 Nov - 29 Dec and December's salary has not been logged.
describe('the current cycle waits for the salary', () => {
  let app;
  let auth;
  let userId;
  let accountId;
  const email = `waits_${Date.now()}_${Math.random()}@example.com`;
  const at = async (iso) => {
    vi.setSystemTime(new Date(`${iso}T06:00:00Z`));
    auth = await signIn(app, email);
  };
  const get = async (path) => (await request(app).get(path).set(auth)).body.data;
  const december = async () => (await get('/api/v1/periods')).find((m) => m.year === 2026 && m.month === 12);

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T06:00:00Z'), shouldAdvanceTime: true });
    app = createApp();
    const reg = await request(app).post('/api/auth/register')
      .send({ email, password: 'Password123!' });
    auth = { Authorization: `Bearer ${reg.body.data.token}` };
    userId = reg.body.data.user.id;
    const acc = await request(app).post('/api/v1/accounts').set(auth).send({
      name: 'HDFC', type: 'bank', accountType: 'salary', openingBalance: 5000000, openingBalanceDate: '2026-11-30', isPrimary: true
    });
    accountId = acc.body.data.id;
    const tpl = await request(app).post('/api/salary-templates').set(auth).send({
      amount: 8000000, expectedCreditDay: 30, receivingAccountId: accountId,
      periodType: 'salary_cycle', effectiveDate: '2026-11-30', markCredited: true
    });
    expect(tpl.status).toBe(201);
  });
  afterAll(() => vi.useRealTimers());

  it('mid-cycle: its own dates, and when the salary is expected', async () => {
    expect(await december()).toMatchObject({
      startDate: '2026-11-30', endDate: '2026-12-29', isClosed: false,
      nextSalary: { expectedDate: '2026-12-30', opensOn: '2026-12-25', state: 'before' }
    });
  });

  it('on payday and after it: still current, with today in the plan', async () => {
    for (const today of ['2026-12-30', '2027-01-01', '2027-01-09']) {
      await at(today);
      const dec = await december();
      expect(dec.isClosed).toBe(false);
      expect(dec.endDate > today).toBe(true);
      expect(dec.plannedEndDate).toBe('2026-12-29');
      const { month, simulation } = await get('/api/v1/periods/2026/12');
      expect(month.endDate).toBe(dec.endDate);
      // The 30th is in this cycle twice: today is the second one
      const point = simulation.dailyBalances.find((d) => d.day === simulation.currentDay);
      expect(point.date).toBe(today);
      expect(simulation.daysLeft).toBeGreaterThanOrEqual(2);
    }
  });

  it('the stored end date is not changed by reading', async () => {
    const row = await db.query.months.findFirst({ where: and(eq(s.months.userId, userId), eq(s.months.month, 12)) });
    expect(row.endDate).toBe('2026-12-29');
  });

  it('an entry dated in the wait goes to this cycle, also without naming a month', async () => {
    await at('2027-01-01');
    const res = await request(app).post('/api/v1/transactions').set(auth)
      .send({ name: 'Tea', amount: 2000, category: 'Food', date: '2027-01-01', accountId, origin: 'spot' });
    expect(res.status).toBe(201);
    const row = await db.query.transactions.findFirst({ where: and(eq(s.transactions.userId, userId), eq(s.transactions.name, 'Tea')) });
    expect(row.monthId).toBe((await december()).id);
  });

  it('logging the salary ends it the day before and opens the next cycle', async () => {
    await at('2027-01-02');
    const res = await request(app).post('/api/v1/periods/2026/12/credit-salary').set(auth).send({ date: '2027-01-02', amount: 8000000 });
    expect(res.status).toBe(200);
    const months = await get('/api/v1/periods');
    expect(months.find((m) => m.month === 12)).toMatchObject({ isClosed: true, endDate: '2027-01-01' });
    expect(months.find((m) => m.month === 12).nextSalary).toBeUndefined();
    expect(months.find((m) => m.month === 1)).toMatchObject({
      startDate: '2027-01-02', endDate: '2027-01-29', isClosed: false, nextSalary: { expectedDate: '2027-01-30', state: 'before' }
    });
  });
});

describe('the payday is learned from the salaries logged', () => {
  afterAll(() => vi.useRealTimers());

  it('paid on the 7th for months while the set day is the 1st: the window and the cycle follow the 7th', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-07T06:00:00Z'), shouldAdvanceTime: true });
    const app = createApp();
    const email = `learns_${Date.now()}_${Math.random()}@example.com`;
    const reg = await request(app).post('/api/auth/register')
      .send({ email, password: 'Password123!' });
    let auth = { Authorization: `Bearer ${reg.body.data.token}` };
    const acc = await request(app).post('/api/v1/accounts').set(auth).send({
      name: 'HDFC', type: 'bank', accountType: 'salary', openingBalance: 5000000, openingBalanceDate: '2026-08-01', isPrimary: true
    });
    await request(app).post('/api/salary-templates').set(auth).send({
      amount: 8000000, expectedCreditDay: 1, receivingAccountId: acc.body.data.id,
      periodType: 'salary_cycle', effectiveDate: '2026-08-07', markCredited: true
    });
    for (const date of ['2026-09-07', '2026-10-07', '2026-11-07']) {
      vi.setSystemTime(new Date(`${date}T06:00:00Z`));
      auth = await signIn(app, email);
      const open = (await request(app).get('/api/v1/periods').set(auth)).body.data.find((m) => !m.isClosed);
      const res = await request(app).post(`/api/v1/periods/${open.year}/${open.month}/credit-salary`).set(auth).send({ date, late: true });
      expect(res.status).toBe(200);
    }
    const window = (await request(app).get('/api/v1/periods/salary-window').set(auth)).body.data;
    expect(window).toMatchObject({ lastCreditedDate: '2026-11-07', expectedDate: '2026-12-07', opensOn: '2026-12-02', state: 'before' });
    const open = (await request(app).get('/api/v1/periods').set(auth)).body.data.find((m) => !m.isClosed);
    expect(open).toMatchObject({ startDate: '2026-11-07', endDate: '2026-12-06' });
  });
});
