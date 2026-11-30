import { describe, it, expect } from 'vitest';
import { formatPeriodLabel } from '../src/index.js';

describe('formatPeriodLabel', () => {
  it('formats a cycle spanning two months in the same year as "Prev - Next Year"', () => {
    expect(formatPeriodLabel({
      year: 2026,
      month: 12,
      startDate: '2026-11-30',
      endDate: '2026-12-29'
    })).toBe('Nov - Dec 2026');
  });

  it('formats a cross-year cycle as "Prev Year - Next Year"', () => {
    expect(formatPeriodLabel({
      year: 2027,
      month: 1,
      startDate: '2026-12-30',
      endDate: '2027-01-29'
    })).toBe('Dec 2026 - Jan 2027');
  });

  it('supports long month names when requested', () => {
    expect(formatPeriodLabel({
      year: 2026,
      month: 12,
      startDate: '2026-11-30',
      endDate: '2026-12-29'
    }, { style: 'long' })).toBe('November - December 2026');
  });

  it('formats a single-month cycle as the full month and year', () => {
    expect(formatPeriodLabel({
      year: 2026,
      month: 11,
      startDate: '2026-11-01',
      endDate: '2026-11-30'
    })).toBe('November 2026');
  });

  it('falls back to name or (year, month) when startDate/endDate are missing', () => {
    expect(formatPeriodLabel({ year: 2026, month: 12 })).toBe('December 2026');
    expect(formatPeriodLabel({ year: 2026, month: 12, name: 'Custom Cycle' })).toBe('Custom Cycle');
    expect(formatPeriodLabel(null)).toBe('');
  });
});
