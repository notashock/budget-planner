import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { eq, and } from 'drizzle-orm';

// Salary credited Nov 30 pays December (as Oct 30 funds November); November keeps its own.
describe('Salary credited in next month window', () => {
  let app;

  /** A user whose November already got its salary on Oct 30. */
  async function userWithNovemberSalary() {
    const reg = await request(app).post('/api/auth/register')
      .send({ email: `next_cycle_${Date.now()}_${Math.random()}@example.com`, password: 'Password123!' });
    const auth = `Bearer ${reg.body.data.token}`;
    const bank = await request(app).post('/api/bank-accounts').set('Authorization', auth)
      .send({ name: 'Salary', type: 'bank', accountType: 'savings', openingBalance: 100000, isPrimary: true });
    const bankId = bank.body.data.id;
    const created = await request(app).post('/api/months').set('Authorization', auth)
      .send({ year: 2030, month: 11, openingBalance: 100000, incomeAmount: 500000, incomeCreditDate: '2030-10-30', safetyFloor: 0, salaryAccountId: bankId });
    expect(created.status).toBe(201);
    const nov = await db.query.months.findFirst({
      where: and(eq(s.months.year, 2030), eq(s.months.month, 11), eq(s.months.userId, reg.body.data.user.id))
    });
    await db.insert(s.transactions).values({
      userId: nov.userId, monthId: nov.id, name: 'Monthly Salary', origin: 'salary', status: 'successful',
      category: 'Salary', amount: 500000, date: '2030-10-30', isIncome: true, accountId: bankId
    });
    await db.update(s.months).set({ isSalaryCredited: true, salaryCreditedDate: '2030-10-30' }).where(eq(s.months.id, nov.id));
    return { auth, bankId, userId: reg.body.data.user.id };
  }

  const salaryTxsOf = async (monthId) =>
    (await db.query.transactions.findMany({ where: eq(s.transactions.monthId, monthId) })).filter((t) => t.origin === 'salary');

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2030-11-30T06:00:00Z'), shouldAdvanceTime: true });
    await ensureDatabaseInitialized();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  it('month save dated Nov 30 books December and leaves November alone', async () => {
    const { auth, bankId } = await userWithNovemberSalary();
    const res = await request(app).put('/api/months/2030/11').set('Authorization', auth)
      .send({ incomeAmount: 520000, salaryCreditedDate: '2030-11-30', incomeCreditDate: '2030-11-30', isSalaryCredited: true, salaryBankAccountId: bankId });
    expect(res.status).toBe(200);
    expect(res.body.data.advancedMonth).toMatchObject({ year: 2030, month: 12, isSalaryCredited: true, incomeCreditDate: '2030-11-30', incomeAmount: 520000 });
    expect(res.body.data.month).toMatchObject({ incomeCreditDate: '2030-10-30', salaryCreditedDate: '2030-10-30', incomeAmount: 500000 });

    const salary = await salaryTxsOf(res.body.data.advancedMonth.id);
    expect(salary).toHaveLength(1);
    expect(salary[0]).toMatchObject({ amount: 520000, date: '2030-11-30', isIncome: true, accountId: bankId });

    // Fixing it inside the window updates the same December salary
    const fix = await request(app).put('/api/months/2030/11').set('Authorization', auth)
      .send({ incomeAmount: 510000, salaryCreditedDate: '2030-11-29', isSalaryCredited: true });
    expect(fix.status).toBe(200);
    expect((await salaryTxsOf(res.body.data.advancedMonth.id)).map((t) => [t.amount, t.date])).toEqual([[510000, '2030-11-29']]);
  });

  it('after December salary lands on Nov 30, entries dated from then go to December', async () => {
    const { auth, bankId } = await userWithNovemberSalary();
    const credit = await request(app).put('/api/months/2030/11').set('Authorization', auth)
      .send({ salaryCreditedDate: '2030-11-30', isSalaryCredited: true });
    const decId = credit.body.data.advancedMonth.id;
    const spend = (date) => request(app).post('/api/months/2030/11/transactions').set('Authorization', auth)
      .send({ name: 'Groceries', amount: 1000, date, origin: 'spot', status: 'successful', accountId: bankId, category: 'Food' });

    const after = await spend('2030-11-30');
    expect(after.status).toBe(201);
    expect(after.body.data.monthId).toBe(decId);

    const before = await spend('2030-11-29');
    expect(before.status).toBe(201);
    expect(before.body.data.monthId).not.toBe(decId);

    const global = await request(app).post('/api/v1/transactions').set('Authorization', auth)
      .send({ name: 'Snacks', amount: 500, date: '2030-11-30', origin: 'spot', status: 'successful', accountId: bankId, category: 'Food' });
    expect(global.body.data.monthId).toBe(decId);
  });

  it('credit-salary dated Nov 29 also goes to December and keeps November open', async () => {
    const { auth } = await userWithNovemberSalary();
    const res = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 530000, date: '2030-11-29' });
    expect(res.status).toBe(200);
    expect(res.body.data.advancedMonth).toMatchObject({ month: 12, incomeAmount: 530000, salaryCreditedDate: '2030-11-29' });
    const nov = await request(app).get('/api/months/2030/11').set('Authorization', auth);
    expect(nov.body.data.month.isClosed).toBe(false);
    expect(nov.body.data.month.incomeCreditDate).toBe('2030-10-30');
    expect((await salaryTxsOf(res.body.data.advancedMonth.id)).map((t) => t.amount)).toEqual([530000]);
  });

  it('carries over ending balance, per-account openings, cycle bounds, and scheduled plans into December', async () => {
    const { auth, bankId, userId } = await userWithNovemberSalary();

    // Spend 100000 in November (opening 100000 + salary 500000 - 100000 = 500000 remaining)
    const spendRes = await request(app).post('/api/months/2030/11/transactions').set('Authorization', auth)
      .send({ name: 'Rent', amount: 100000, date: '2030-11-10', origin: 'spot', status: 'successful', accountId: bankId, category: 'Bills' });
    expect(spendRes.status).toBe(201);

    // Insert a scheduled recurring plan for Dec 12 (held until December cycle opens)
    const [scheduled] = await db.insert(s.transactions).values({
      userId,
      monthId: null,
      name: 'Music Sub',
      origin: 'planned',
      status: 'scheduled',
      category: 'Subscriptions',
      amount: 6900,
      date: '2030-12-12',
      plannedDate: '2030-12-12',
      plannedAmount: 6900,
      isIncome: false,
      recurrence: 'monthly',
      recurrenceDay: 12,
      accountId: bankId
    }).returning();

    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 520000, date: '2030-11-30' });
    expect(credit.status).toBe(200);

    const dec = credit.body.data.advancedMonth;
    expect(dec.startDate).toBe('2030-11-30');
    expect(dec.endDate).toBeTruthy();
    expect(dec.endDate > '2030-11-30').toBe(true);
    expect(dec.openingBalance).toBe(500000);

    const decDetail = await request(app).get('/api/months/2030/12').set('Authorization', auth);
    expect(decDetail.status).toBe(200);
    expect(decDetail.body.data.month.openingBalance).toBe(500000);
    expect(decDetail.body.data.month.accountOpeningBalances.find((a) => a.accountId === bankId)?.amount).toBe(500000);

    const promoted = await db.query.transactions.findFirst({ where: eq(s.transactions.id, scheduled.id) });
    expect(promoted.monthId).toBe(dec.id);
    expect(promoted.status).toBe('planned');
  });

  it('does not copy previous month safetyFloor (500000) into the new cycle when settings defaultSafetyFloor is 200000', async () => {
    const { auth, userId } = await userWithNovemberSalary();
    await db.update(s.months)
      .set({ safetyFloor: 500000 })
      .where(and(eq(s.months.userId, userId), eq(s.months.year, 2030), eq(s.months.month, 11)));
    await db.update(s.settings)
      .set({ defaultSafetyFloor: 200000 })
      .where(eq(s.settings.userId, userId));

    const credit = await request(app).post('/api/months/2030/11/credit-salary').set('Authorization', auth)
      .send({ amount: 520000, date: '2030-11-30' });
    expect(credit.status).toBe(200);
    expect(credit.body.data.advancedMonth.safetyFloor).toBe(200000);
  });
});
