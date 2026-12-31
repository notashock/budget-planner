import { afterEach, describe, expect, it } from 'vitest';
import { defaultPlanDate, localTodayIso } from '../utils/localDate.js';

describe('localTodayIso', () => {
  const zone = process.env.TZ;
  afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

  it('is the day in India just after midnight, not the UTC day', () => {
    process.env.TZ = 'Asia/Kolkata';
    const justAfterMidnight = new Date('2026-12-31T19:00:00Z');
    expect(justAfterMidnight.toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(localTodayIso(justAfterMidnight)).toBe('2027-01-01');
  });
});

describe('the first date offered for a new plan', () => {
  const DEC = { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' };

  it('is tomorrow, inside the salary cycle in force', () => {
    expect(defaultPlanDate(DEC, new Date(2026, 11, 10))).toBe('2026-12-11');
    expect(defaultPlanDate(DEC, new Date(2026, 11, 29))).toBe('2026-12-29');
  });

  it('is tomorrow while the salary is awaited, and the start of a month that is not in force', () => {
    expect(defaultPlanDate({ ...DEC, endDate: '2027-01-04', isWaiting: true }, new Date(2027, 0, 2))).toBe('2027-01-03');
    expect(defaultPlanDate(DEC, new Date(2027, 0, 2))).toBe('2026-11-30');
  });
});
