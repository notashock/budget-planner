import { describe, it, expect } from 'vitest';
import { formatPeriodLabel } from '../src/index.js';
import { predictPayday, getSalaryReminder } from '../src/payday.js';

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
