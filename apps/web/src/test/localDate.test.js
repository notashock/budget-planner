import { afterEach, describe, expect, it } from 'vitest';
import { localTodayIso } from '../utils/localDate.js';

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
