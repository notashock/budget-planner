import { describe, it, expect } from 'vitest';
import { buildBreakdown, growMinimumBalance } from '../src/index.js';

describe('growMinimumBalance', () => {
  it('raises by whole thousands of what is left above it', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000 })).toEqual({ raise: 400000, minimumBalance: 1400000 });
    expect(growMinimumBalance({ current: 1000000, closing: 1099999 }).raise).toBe(0);
    expect(growMinimumBalance({ current: 1000000, closing: 1100000 }).raise).toBe(100000);
    expect(growMinimumBalance({ current: 0, closing: 250000 }).minimumBalance).toBe(200000);
  });

  it('leaves out promised money and never goes down', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000, owed: 380000 }).raise).toBe(0);
    expect(growMinimumBalance({ current: 1000000, closing: 300000 })).toEqual({ raise: 0, minimumBalance: 1000000 });
  });
});

describe('savings in the breakdown', () => {
  const pay = (date, amount) => ({ date, amount, isIncome: true, origin: 'salary', category: 'Salary', accountId: 'a' });
  const entries = [pay('2026-10-01', 900), pay('2026-11-01', 1000), pay('2026-12-01', 1100)];
  const period = (month, minimumBalance) => ({ id: `m${month}`, year: 2026, month, minimumBalance });
  const periods = [period(10, 0), period(11, 400), period(12, 500)];

  it('are each month\'s minimum balance, and a year\'s latest one', () => {
    const b = buildBreakdown({ today: '2026-12-10', entries, periods });
    expect(b.months.map((m) => m.saved)).toEqual([0, 400, 500]);
    expect(b.months[2]).toMatchObject({ savingsRate: null, comparison: { saved: { previous: 400, diff: 100, pct: 25 }, savingsRate: null } });
    expect(b.years[0]).toMatchObject({ saved: 500, savingsRate: null, averageSaved: 950, bestMonth: '2026-11', wholeMonths: 2 });
    expect(b.years[0].months.map((m) => m.saved)).toEqual([0, 400, 500]);
  });

  it('are what was not spent for one account or without a minimum balance', () => {
    const none = periods.map((p) => ({ ...p, minimumBalance: 0 }));
    expect(buildBreakdown({ today: '2026-12-10', entries, periods: none }).months[2]).toMatchObject({ saved: 1100, savingsRate: 100 });
    expect(buildBreakdown({ today: '2026-12-10', entries, periods, accountId: 'a' }).months[2].saved).toBe(1100);
  });
});
