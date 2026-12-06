import { describe, it, expect } from 'vitest';
import { recommendationNotes } from '../utils/recommendationNotes.js';

const fmt = { money: (v) => `₹${v / 100}`, date: (d) => d };

describe('recommendationNotes', () => {
  it('returns nothing without a recommendation', () => {
    expect(recommendationNotes(null, fmt)).toEqual([]);
  });

  it('explains a safe date: skipped days, tight, salary, confidence, card', () => {
    const notes = recommendationNotes({
      recommendedDate: '2026-12-10',
      status: 'tight',
      skippedDays: [{ from: '2026-12-06', to: '2026-12-09', reason: 'pace' }],
      dependsOnSalary: true,
      salaryExpectedDate: '2026-12-08',
      confidence: 'low',
      cardOption: { cardName: 'Gold', billDueDate: '2027-01-05', interestFreeDays: 30 }
    }, fmt);
    expect(notes).toEqual([
      'Not earlier: your usual day-to-day spending would take you below your minimum.',
      'Tight: it fits, but with little spare.',
      'Needs your salary (expected 2026-12-08) to arrive first.',
      'Low confidence: this date can still move.',
      'Or pay with Gold now: the bill is due 2027-01-05 (30 days interest-free).'
    ]);
  });

  it('explains no date: why, next month, saving plan, floor tip', () => {
    const notes = recommendationNotes({
      recommendedDate: null,
      skippedDays: [{ from: '2026-12-06', to: '2026-12-31', reason: 'goal_reserve' }],
      nextCycle: { recommendedDate: '2027-01-03' },
      sinkingFund: { perPeriod: 500000, targetDate: '2027-03-01' },
      floorAdvice: { suggestedFloor: 9000000, months: 3 }
    }, fmt);
    expect(notes).toEqual([
      'Why not this month: money set aside for your other goals would be used.',
      'Next month it fits from 2027-01-03.',
      'Set aside ₹5000 a month to buy it by 2027-03-01.',
      'Tip: a minimum of ₹90000 covers 3 months of fixed bills.'
    ]);
  });
});
