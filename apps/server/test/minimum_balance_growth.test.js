import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { createApp } from '../src/app.js';
import { db, ensureDatabaseInitialized } from '../src/db/index.js';
import * as s from '../src/db/schema.js';
import { SalaryCycleJob } from '../src/services/salaryCycleJob.js';

const RUPEE = 100;

// ADR 0084: what a month leaves above its minimum balance raises the next month's, less a gap (ADR 0104).
describe('Minimum balance grows with month-end leftovers', () => {
  let app;
  let auth;
  let userId;
  let bankId;
  let email;

  const post = async (url, body) => {
    const res = await request(app).post(url).set(auth).send(body);
    expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
    return res.body.data;
  };
  const get = async (url) => (await request(app).get(url).set(auth)).body.data;
  const spend = (month, date, amount, over = {}) => post(`/api/v1/periods/${month}/transactions`, {
    name: 'Shopping', amount, date, origin: 'spot', status: 'successful', accountId: bankId, category: 'Shopping', ...over
  });
  /** Moves the clock on and signs in again, as the login only lasts two weeks. */
  const login = async (iso) => {
    vi.setSystemTime(new Date(iso));
    const { token } = (await request(app).post('/api/auth/login').send({ email, password: 'Password123!' })).body.data;
    auth = { Authorization: `Bearer ${token}` };
  };
  const monthOf = (year, month) => db.query.months.findFirst({
    where: and(eq(s.months.userId, userId), eq(s.months.year, year), eq(s.months.month, month))
  });

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-05T06:00:00Z'), shouldAdvanceTime: true });
    await ensureDatabaseInitialized();
    app = createApp();
  });
  afterAll(() => vi.useRealTimers());

  beforeEach(async () => {
    vi.setSystemTime(new Date('2026-11-05T06:00:00Z'));
    email = `min_balance_${Math.random()}@example.com`;
    const reg = (await request(app).post('/api/auth/register')
      .send({ email, password: 'Password123!' })).body.data;
    auth = { Authorization: `Bearer ${reg.token}` };
    userId = reg.user.id;
    bankId = (await post('/api/v1/accounts', {
      name: 'HDFC', type: 'bank', accountType: 'salary', openingBalance: 10000 * RUPEE, openingBalanceDate: '2026-10-30', isPrimary: true
    })).id;
  });

  describe('on a salary cycle', () => {
    beforeEach(async () => {
      await post('/api/salary-templates', {
        amount: 50000 * RUPEE, expectedCreditDay: 30, receivingAccountId: bankId,
        periodType: 'salary_cycle', effectiveDate: '2026-10-30', markCredited: true
      });
      await request(app).patch('/api/v1/periods/2026/11').set(auth).send({ safetyFloor: 10000 * RUPEE });
    });

    const payday = async (extra = {}) => {
      await login('2026-11-30T06:00:00Z');
      return post('/api/v1/periods/2026/11/credit-salary', { amount: 50000 * RUPEE, date: '2026-11-30', bankAccountId: bankId, ...extra });
    };

    it('raises it by the leftover and leaves a gap free', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      // 60000 less 45300 is 14700: 4700 above the 10000
      const res = await payday();
      expect(res.advancedMonth.safetyFloor).toBe(14200 * RUPEE);
      expect((await monthOf(2026, 11)).safetyFloor).toBe(10000 * RUPEE);
      const dec = await get('/api/v1/periods/2026/12');
      expect(dec.simulation.safetyFloor).toBe(14200 * RUPEE);
      // The new salary and the 500 gap
      expect(dec.simulation.safeVelocity.freeSurplus).toBe(50500 * RUPEE);
    });

    it('is split by account, each up to its own minimum balance, on Plan and on Wealth', async () => {
      await request(app).patch(`/api/v1/accounts/${bankId}`).set(auth).send({ minimumBalance: 4000 * RUPEE });
      const wallet = await post('/api/v1/accounts', { name: 'Cash', type: 'wallet', openingBalance: 1000 * RUPEE, openingBalanceDate: '2026-10-30', minimumBalance: 3000 * RUPEE });
      const { simulation, accountSimulations } = await get('/api/v1/periods/2026/11');
      expect(simulation.safetyFloor).toBe(10000 * RUPEE);
      // Cash has only 1000 of its 3000
      expect(accountSimulations[bankId].savings).toBe(4000 * RUPEE);
      expect(accountSimulations[wallet.id].savings).toBe(1000 * RUPEE);
      expect(simulation.savingsSplit.rest).toBe(5000 * RUPEE);
      const { details, sheet } = await get('/api/v1/wealth');
      expect(sheet.minimumBalance).toBe(10000 * RUPEE);
      expect(details.savings.map((l) => l.amount)).toEqual([4000 * RUPEE, 1000 * RUPEE, 5000 * RUPEE]);
      expect(details.savings.map((l) => l.label).slice(1)).toEqual(['Cash', 'Any account']);
    });

    it('never lowers it when the month ended below it', async () => {
      await spend('2026/11', '2026-11-05', 55000 * RUPEE);
      expect((await payday()).advancedMonth.safetyFloor).toBe(10000 * RUPEE);
    });

    it('leaves out money held for others, unpaid bills and this month\'s goal share', async () => {
      await spend('2026/11', '2026-11-05', 30000 * RUPEE);
      const nov = await monthOf(2026, 11);
      await db.insert(s.transactions).values([
        { userId, monthId: nov.id, name: 'Held', origin: 'held_in', status: 'successful', category: 'Held', amount: 3000 * RUPEE, date: '2026-11-06', isIncome: false, accountId: bankId },
        { userId, monthId: nov.id, name: 'Rent', origin: 'planned', status: 'planned', category: 'Rent', amount: 6000 * RUPEE, date: '2026-11-20', isIncome: false, accountId: bankId }
      ]);
      await db.insert(s.goals).values({ userId, monthId: nov.id, name: 'Phone', targetAmount: 8000 * RUPEE, targetDate: '2026-12-20', status: 'active' });
      // 60000 - 30000 = 30000; 6000 rent, 4000 goal and the 10000 minimum leave 10000, less a tenth
      expect((await payday()).advancedMonth.safetyFloor).toBe(19000 * RUPEE);
    });

    it('leaves out an unpaid one-time plan saved as Variable, but not a monthly one', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      const nov = await monthOf(2026, 11);
      const plan = { userId, monthId: nov.id, origin: 'planned', status: 'planned', category: 'Other', amount: 2000 * RUPEE, date: '2026-11-20', isIncome: false, isFixed: false, accountId: bankId };
      await db.insert(s.transactions).values([{ ...plan, name: 'Dentist' }, { ...plan, name: 'Gym', recurrence: 'monthly' }]);
      // 14700 left; the dentist moves into the next cycle, the gym's old turn does not
      expect((await payday()).advancedMonth.safetyFloor).toBe(12200 * RUPEE);
    });

    it('can be edited after the raise, and the edit is what grows next', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      await payday();
      const edit = await request(app).patch('/api/v1/periods/2026/12').set(auth).send({ safetyFloor: 5000 * RUPEE });
      expect(edit.body.data.month.safetyFloor).toBe(5000 * RUPEE);

      // 14700 + 50000 - 50000 = 14700, so 9700 above the edited 5000
      await spend('2026/12', '2026-11-30', 50000 * RUPEE);
      await login('2026-12-30T06:00:00Z');
      const jan = await post('/api/v1/periods/2026/12/credit-salary', { amount: 50000 * RUPEE, date: '2026-12-30', bankAccountId: bankId });
      expect(jan.advancedMonth.safetyFloor).toBe(13730 * RUPEE);
    });

    it('the salary form gets the new figure first, and can send its own', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      expect((await get('/api/v1/periods/salary-window')).minimumBalance).toBeNull();
      await login('2026-11-30T06:00:00Z');
      expect((await get('/api/v1/periods/salary-window')).minimumBalance).toBe(14200 * RUPEE);
      expect((await monthOf(2026, 11)).safetyFloor).toBe(10000 * RUPEE);
      expect((await payday({ safetyFloor: 12000 * RUPEE })).advancedMonth.safetyFloor).toBe(12000 * RUPEE);
    });

    it('a cycle still waiting for its salary is not raised by the daily job', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      await login('2026-12-02T06:00:00Z');
      await SalaryCycleJob.processUserSalaryCycles(userId);
      expect((await monthOf(2026, 11)).safetyFloor).toBe(10000 * RUPEE);
      expect(await monthOf(2026, 12)).toBeUndefined();
    });

    it('Details shows what was really saved, not the minimum balance', async () => {
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      await payday();
      const { months, years } = await get('/api/v1/reports/breakdown');
      expect(months.map((m) => [m.key, m.saved])).toEqual(months.map((m) => [m.key, m.endBalance - m.savedFrom.balance]));
      expect(months[1].savedFrom).toEqual({ key: '2026-11', balance: months[0].endBalance });
      expect(months[1].saved).toBe(50000 * RUPEE);
      expect(years[0].saved).toBe(months[0].saved + months[1].saved);
    });
  });

  describe('on calendar months', () => {
    beforeEach(async () => {
      await post('/api/salary-templates', {
        amount: 50000 * RUPEE, expectedCreditDay: 1, receivingAccountId: bankId,
        periodType: 'calendar_month', effectiveDate: '2026-11-01', markCredited: true
      });
      await request(app).patch('/api/v1/periods/2026/11').set(auth).send({ safetyFloor: 10000 * RUPEE });
      await spend('2026/11', '2026-11-05', 45300 * RUPEE);
      await login('2026-12-01T06:00:00Z');
      await SalaryCycleJob.processUserSalaryCycles(userId);
    });

    it('the daily job opens the month with the same minimum, and logging the salary raises it', async () => {
      expect(await monthOf(2026, 12)).toMatchObject({ safetyFloor: 10000 * RUPEE, isSalaryCredited: false });
      // Spent before the salary came: 14700 less 1200 leaves 3500 above the 10000
      await spend('2026/12', '2026-12-01', 1200 * RUPEE);
      const res = await post('/api/v1/periods/2026/12/credit-salary', { amount: 50000 * RUPEE, date: '2026-12-01', advance: false });
      expect(res.month.safetyFloor).toBe(13000 * RUPEE);
      expect(res.simulation.safetyFloor).toBe(13000 * RUPEE);
    });

    it('so does saving the salary schedule as paid', async () => {
      const res = await request(app).patch('/api/v1/periods/2026/12').set(auth)
        .send({ salaryCreditedDate: '2026-12-01', isSalaryCredited: true, incomeAmount: 50000 * RUPEE, safetyFloor: 10000 * RUPEE });
      expect(res.body.data.month.safetyFloor).toBe(14200 * RUPEE);
    });

    it('unless the user chose to keep it as it was', async () => {
      const res = await request(app).patch('/api/v1/periods/2026/12').set(auth).send({
        salaryCreditedDate: '2026-12-01', isSalaryCredited: true, incomeAmount: 50000 * RUPEE,
        safetyFloor: 10000 * RUPEE, isSafetyFloorChosen: true
      });
      expect(res.body.data.month.safetyFloor).toBe(10000 * RUPEE);
    });
  });

  it('starting a month by hand carries the minimum on without raising it', async () => {
    await post('/api/v1/periods', {
      year: 2026, month: 11, incomeAmount: 0, safetyFloor: 2000 * RUPEE,
      accountOpeningBalances: [{ accountId: bankId, amount: 10000 * RUPEE }]
    });
    const res = await post('/api/v1/periods/2026/11/rollover', { carryBalance: true, rolloverUnpaidOneTimeItems: true });
    expect(res.month.safetyFloor).toBe(2000 * RUPEE);
  });
});
