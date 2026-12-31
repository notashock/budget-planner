import { describe, it, expect } from 'vitest';
import { buildBreakdown, formatPeriodLabel, simulate } from '../src/index.js';
import { forecastPayday, predictPayday, getSalaryReminder, getSpendCaption } from '../src/payday.js';

describe('predictPayday', () => {
  it('has nothing to say before the first salary', () => {
    expect(predictPayday([])).toBeNull();
    expect(predictPayday([null, undefined], 30)).toBeNull();
  });

  it('with one or two salaries, is the day the user set', () => {
    expect(predictPayday(['2026-10-30'], 30)).toBe('2026-11-30');
    expect(predictPayday(['2026-10-30', '2026-11-30'], 30)).toBe('2026-12-30');
    expect(predictPayday(['2026-11-28'], 30)).toBe('2026-12-30'); // paid early
    expect(predictPayday(['2026-12-02'], 30)).toBe('2026-12-30'); // paid late
    expect(predictPayday(['2027-01-31'])).toBe('2027-02-28'); // no set day: a month later
  });

  it('learns the real day when it is not the one set', () => {
    expect(predictPayday(['2026-08-07', '2026-09-07', '2026-10-07', '2026-11-07'], 1)).toBe('2026-12-07');
  });

  it('learns the last day of the month', () => {
    expect(predictPayday(['2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30'], 30)).toBe('2026-12-31');
  });

  it('learns that a weekend payday is paid on the Friday before', () => {
    // 30 May 2026 is a Saturday and 30 Aug a Sunday; both were paid on the Friday
    const paid = ['2026-04-30', '2026-05-29', '2026-06-30', '2026-07-30', '2026-08-28', '2026-09-30', '2026-10-30', '2026-11-30', '2026-12-30'];
    expect(predictPayday(paid, 30)).toBe('2027-01-29'); // 30 Jan 2027 is a Saturday
  });

  it('one late salary does not move the next one', () => {
    expect(predictPayday(['2026-08-30', '2026-09-30', '2026-10-30', '2026-12-04'], 30)).toBe('2026-12-30');
  });

  it('follows a change of payday after a few months', () => {
    const paid = ['2026-03-30', '2026-04-30', '2026-05-30', '2026-06-30', '2026-07-30', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05', '2027-01-05', '2027-02-05'];
    expect(predictPayday(paid, 30)).toBe('2027-03-05');
  });

  it('two salaries are enough to doubt a wrong set day', () => {
    expect(predictPayday(['2026-10-07', '2026-11-06'], 25)).toBe('2026-12-07');
  });

  it('gives up an old payday after two salaries on a new one', () => {
    const paid = ['2026-04-10', '2026-05-10', '2026-06-10', '2026-07-10', '2026-08-10', '2026-09-10', '2026-10-25', '2026-11-25'];
    expect(predictPayday(paid, 10)).toBe('2026-12-25');
  });

  it('grows surer with every salary paid as expected, and less sure with an erratic employer', () => {
    const steady = ['2026-07-10', '2026-08-10', '2026-09-10', '2026-10-09', '2026-11-10'];
    expect(forecastPayday(steady, 10).chance).toBeGreaterThan(forecastPayday(steady.slice(0, 1), 10).chance);
    expect(forecastPayday(['2026-07-10', '2026-08-14', '2026-09-12', '2026-10-16', '2026-11-11'], 10).chance).toBeLessThan(0.5);
  });

  it('counts a salary logged in two parts once, in any order', () => {
    expect(predictPayday(['2026-11-30', '2026-10-30', '2026-11-30', '2026-11-27'], 30)).toBe('2026-12-30');
  });

  it('is always after the last salary', () => {
    for (let set = 1; set <= 31; set += 1) {
      for (const last of ['2026-01-31', '2026-02-28', '2026-11-30', '2026-12-31', '2026-12-01']) {
        const next = predictPayday([last], set);
        const gap = (Date.parse(next) - Date.parse(last)) / 86400000;
        expect(gap).toBeGreaterThanOrEqual(13);
        expect(gap).toBeLessThanOrEqual(48);
      }
    }
  });
});

describe('getSalaryReminder', () => {
  const next = { expectedDate: '2026-12-30' };
  it('starts three days before and stays until the salary is logged', () => {
    expect(getSalaryReminder(next, '2026-12-26')).toBeNull();
    expect(getSalaryReminder(next, '2026-12-27')).toEqual({ title: 'Salary expected in 3 days', isLate: false });
    expect(getSalaryReminder(next, '2026-12-29').title).toBe('Salary expected tomorrow');
    expect(getSalaryReminder(next, '2026-12-30').title).toBe('Salary expected today');
    expect(getSalaryReminder(next, '2027-01-08')).toEqual({ title: 'Salary not logged yet', isLate: true });
    expect(getSalaryReminder(null, '2026-12-30')).toBeNull();
  });
});

it('a cycle still waiting for its salary keeps its name', () => {
  expect(formatPeriodLabel({ startDate: '2026-11-30', endDate: '2027-01-01', plannedEndDate: '2026-12-29' })).toBe('Nov - Dec 2026');
});

describe('the money lasts until the next salary', () => {
  const DEC = { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' };
  const plan = (month, todayDate) => simulate(
    { openingBalance: 300000, incomeAmount: 0, currentDay: Number(todayDate.slice(8)), todayDate }, [], { ...DEC, ...month }, []
  );

  it('spreads it up to the day before the next payday, also when that is before the cycle ends', () => {
    expect(plan({}, '2026-12-20')).toMatchObject({ daysLeft: 10, safeToSpendPerDay: 30000 });
    expect(plan({ spendUntil: '2026-12-24' }, '2026-12-20')).toMatchObject({ daysLeft: 5, safeToSpendPerDay: 60000 });
    expect(plan({ spendUntil: '2026-12-31', endDate: '2026-12-31' }, '2026-12-20')).toMatchObject({ daysLeft: 12, safeToSpendPerDay: 25000 });
  });

  it('is all that is left once the payday has passed with no salary', () => {
    const late = plan({ endDate: '2027-01-04', isWaiting: true }, '2027-01-02');
    expect(late).toMatchObject({ daysLeft: 1, safeToSpendPerDay: 300000, daysElapsed: 34 });
    expect(late.safeVelocity).toMatchObject({ daysLeft: 1, rate: 300000 });
  });

  it('a bill keeps its date when a waiting cycle holds the same day of the month twice', () => {
    const rent = { id: 'b', name: 'Insurance', status: 'planned', origin: 'planned', amount: 90000, date: '2027-01-09', day: 9 };
    const sim = simulate({ openingBalance: 300000, incomeAmount: 0, currentDay: 2, todayDate: '2027-01-02' }, [rent], { ...DEC, endDate: '2027-01-09', isWaiting: true }, []);
    expect(sim.events.find((e) => e.date === '2027-01-09')).toBeTruthy();
    expect(sim.events.some((e) => e.date === '2027-01-02' && e.amount === 90000)).toBe(false);
    expect(sim.safeToSpendPerDay).toBe(210000);
  });

  it('says which of the two it is', () => {
    const waiting = { isWaiting: true, nextSalary: { expectedDate: '2026-12-30' } };
    expect(getSpendCaption({}, '2026-12-20', 10)).toEqual({ label: 'safe to spend today', note: '10 days left' });
    expect(getSpendCaption(null, '2026-12-29', 1).note).toBe('1 day left');
    expect(getSpendCaption(waiting, '2026-12-30', 1)).toEqual({ label: 'left to spend', note: 'salary due today' });
    expect(getSpendCaption(waiting, '2027-01-02', 1).note).toBe('salary 3 days late');
    expect(getSpendCaption({ isWaiting: true }, '2027-01-02', 1).note).toBeNull();
  });

  it('Details counts the days that happened and projects nothing while the salary is awaited', () => {
    const entries = [
      { id: 'a', date: '2026-11-30', monthId: 'dec', amount: 900000, isIncome: true, origin: 'salary', accountId: 'x', status: 'successful' },
      { id: 'b', date: '2026-12-10', monthId: 'dec', amount: 68000, category: 'Food', origin: 'spot', accountId: 'x', status: 'successful' }
    ];
    const of = (month, today) => buildBreakdown({ entries, periods: [{ id: 'dec', ...DEC, ...month }], today, balanceNow: 832000 }).months[0];
    expect(of({ endDate: '2027-01-04', isWaiting: true }, '2027-01-02'))
      .toMatchObject({ isRunning: true, isWaiting: true, end: '2027-01-02', lengthDays: 34, elapsedDays: 34, perDay: 2000, projectedSaved: null });
    expect(of({ spendUntil: '2026-12-24' }, '2026-12-20')).toMatchObject({ isWaiting: false, end: '2026-12-24', lengthDays: 25, elapsedDays: 21 });
    expect(of({ spendUntil: '2026-12-24' }, '2026-12-20').projectedSaved).not.toBeNull();
  });
});
