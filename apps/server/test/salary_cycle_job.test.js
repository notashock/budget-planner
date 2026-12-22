import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { eq, and } from 'drizzle-orm';
import { SalaryCycleJob } from '../src/services/salaryCycleJob.js';

describe('SalaryCycleJob & Expected Salary Spotting Suite', () => {
  let app;
  let testUser;
  let authToken;
  let bankAccountId;

  beforeAll(async () => {
    // The scenario is written around November 2026: pin the clock there so it does
    // not drift into a different salary cycle as real time moves on.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T06:00:00Z'), shouldAdvanceTime: true });
    app = createApp();

    const email = `salary_job_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}@example.com`;
    const regRes = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'Password123!' });

    expect(regRes.status).toBe(201);
    authToken = regRes.body.data.token;
    testUser = regRes.body.data.user;

    const bankRes = await request(app)
      .post('/api/bank-accounts')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        name: 'HDFC Corporate',
        type: 'bank',
        accountType: 'savings',
        openingBalance: 200000,
        isPrimary: true
      });
    expect(bankRes.status).toBe(201);
    bankAccountId = bankRes.body.data.id;
  });

  afterAll(() => vi.useRealTimers());

  it('spots the predicted salary credit date with zero amount without logging a planned debit', async () => {
    const templateRes = await request(app)
      .post('/api/salary-templates')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        amount: 8500000,
        expectedCreditDay: 28,
        receivingAccountId: bankAccountId,
        periodType: 'salary_cycle',
        effectiveDate: '2026-10-28'
      });
    expect(templateRes.status).toBe(201);

    // Fetch transactions
    const txRes = await request(app)
      .get('/api/transactions')
      .set('Authorization', `Bearer ${authToken}`);
    expect(txRes.status).toBe(200);

    const plannedSalaryTx = txRes.body.data.find(
      (t) => t.origin === 'salary' && t.status === 'planned'
    );

    // Under Rule 1 (Pure Date Marker), NO planned salary transaction is created in the ledger
    expect(plannedSalaryTx).toBeUndefined();

    // Verify month has incomeCreditDate and incomeAmount metadata
    const monthsRes = await request(app)
      .get('/api/months')
      .set('Authorization', `Bearer ${authToken}`);
    expect(monthsRes.status).toBe(200);
    const activeMonth = monthsRes.body.data.find(m => !m.isClosed) || monthsRes.body.data[0];
    expect(activeMonth).toBeDefined();
    expect(activeMonth.incomeCreditDate).toBeDefined();
    expect(activeMonth.incomeAmount).toBe(8500000);
  });

  it('keeps a salary cycle open past its end date until the next salary is logged', async () => {
    const monthsRes = await request(app)
      .get('/api/months')
      .set('Authorization', `Bearer ${authToken}`);
    expect(monthsRes.status).toBe(200);
    const activeMonth = monthsRes.body.data.find((m) => !m.isClosed);
    expect(activeMonth).toBeDefined();
    expect(activeMonth.startDate <= '2026-11-10' && '2026-11-10' <= activeMonth.endDate).toBe(true);

    // Salary arrives early, on Nov 4, inside the running cycle
    const updateRes = await request(app)
      .put(`/api/months/${activeMonth.year}/${activeMonth.month}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        salaryBankAccountId: bankAccountId,
        incomeAmount: 8500000,
        salaryCreditedDate: '2026-11-04',
        isSalaryCredited: true
      });
    expect(updateRes.status).toBe(200);

    // While the period runs, the job leaves it open (ADR 0066: tracking is continuous)
    await SalaryCycleJob.processUserSalaryCycles(testUser.id);
    const stillOpen = await db.query.months.findFirst({ where: eq(s.months.id, activeMonth.id) });
    expect(stillOpen.isClosed).toBe(false);

    // The day after the period ends, the next salary is not logged yet: the job waits and books nothing
    const [y, m, d] = activeMonth.endDate.split('-').map(Number);
    const payday = new Date(Date.UTC(y, m - 1, d + 1, 6));
    vi.setSystemTime(payday);
    const salaries = () => db.query.transactions.findMany({
      where: and(eq(s.transactions.userId, testUser.id), eq(s.transactions.isIncome, true))
    });
    const before = (await salaries()).length;
    expect(await SalaryCycleJob.processUserSalaryCycles(testUser.id)).toBeNull();
    expect((await salaries()).length).toBe(before);
    const waiting = await db.query.months.findFirst({ where: eq(s.months.id, activeMonth.id) });
    expect(waiting.isClosed).toBe(false);
    expect(waiting.endDate).toBe(activeMonth.endDate);

    // Logging it is what opens the next cycle, from the day it was logged for
    // (signed in again: the clock moved past the first sign-in's 30 days)
    const login = await request(app).post('/api/auth/login').send({ email: testUser.email, password: 'Password123!' });
    const credited = await request(app)
      .post(`/api/v1/periods/${activeMonth.year}/${activeMonth.month}/credit-salary`)
      .set('Authorization', `Bearer ${login.body.data.token}`)
      .send({ amount: 8500000, date: payday.toISOString().slice(0, 10) });
    expect(credited.status).toBe(200);
    expect(credited.body.data.advancedMonth?.startDate).toBe(payday.toISOString().slice(0, 10));
  });
});
