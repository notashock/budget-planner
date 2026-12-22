import { describe, it, expect } from 'vitest';
import { formatEntryTime, simulate } from '../src/index.js';

// Built from local parts, so the test holds in any time zone
const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).toISOString();

describe('formatEntryTime', () => {
  it('shows the time for an entry logged on its own date', () => {
    expect(formatEntryTime({ date: '2026-11-30', loggedAt: at(2026, 11, 30, 8, 34) })).toBe('8:34 AM');
    expect(formatEntryTime({ date: '2026-11-30', loggedAt: at(2026, 11, 30, 0, 5) })).toBe('12:05 AM');
  });

  it('says when an entry was added on a later day', () => {
    expect(formatEntryTime({ date: '2026-10-30', loggedAt: at(2026, 11, 23, 15, 5) })).toBe('logged Nov 23, 3:05 PM');
  });

  it('shows nothing for a plan, a missing time or a row older than its date', () => {
    expect(formatEntryTime({ date: '2026-11-30', loggedAt: null })).toBe('');
    expect(formatEntryTime({ date: '2026-11-30', loggedAt: at(2026, 11, 2, 9, 0) })).toBe('');
    expect(formatEntryTime(null)).toBe('');
  });

  it('is carried by the plan timeline events', () => {
    const loggedAt = at(2026, 11, 10, 8, 34);
    const { events } = simulate({ openingBalance: 100000 }, [], { year: 2026, month: 11 }, [
      { id: 't1', name: 'Tea', amount: 100, date: '2026-11-10', status: 'successful', origin: 'spot', loggedAt }
    ]);
    expect(events.find((e) => e.transactionId === 't1').loggedAt).toBe(loggedAt);
  });
});
