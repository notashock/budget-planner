import { describe, it, expect } from 'vitest';
import { recommendPurchaseDate } from '../src/index.js';

// Upgrade plan Phase 1 (docs/DATE_RECOMMENDER_UPGRADE_PLAN.md): a recommended date
// must survive the day-to-day spending still expected this month.
const OCT = { year: 2026, month: 10 };
const base = {
  openingBalance: 0,
  incomeAmount: 10000000, // 1,00,000
  incomeCreditDay: 1,
  safetyFloor: 2000000, // 20,000
  currentDay: 10,
  scale: 100
};
const spot = (amount, more = {}) => ({
  id: `tx${amount}`, name: 'Shopping', amount, date: '2026-10-05',
  status: 'successful', origin: 'spot', isIncome: false, category: 'Shopping', ...more
});

describe('recommender: spending pace is a hard rule', () => {
  it('is safe when there is no day-to-day spending to provide for', () => {
    const rec = recommendPurchaseDate(base, [], OCT, 3000000);
    expect(rec.feasible).toBe(true);
    expect(rec.status).toBe('safe');
  });

  it('is tight, with no date, when only future spending breaks the floor', () => {
    // 40,000 spent in 10 days = 4,000/day; 21 more days = 84,000 more to come
    const rec = recommendPurchaseDate(base, [], OCT, 3000000, [spot(4000000)]);
    expect(rec.feasible).toBe(false);
    expect(rec.status).toBe('tight');
    expect(rec.recommendedDate).toBeNull();
    expect(rec.pipelineDetails.burnRatePerDay).toBe(400000);
    expect(rec.explanation).toContain('spending pace');
  });

  it('provides for spending from today to each point, not only after the purchase day', () => {
    // 1,000/day from day 10: month end is 21 days away = 21,000 still to be spent.
    // Lowest balance 1,00,000 - 21,000 = 79,000; minus floor 20,000 leaves room for 59,000.
    const settings = { ...base, unplannedAllowance: 3100000 }; // 31,000 / 31 days
    expect(recommendPurchaseDate(settings, [], OCT, 5900000).feasible).toBe(true);
    expect(recommendPurchaseDate(settings, [], OCT, 5900100).status).toBe('tight');
  });

  it('counts pending debits toward pace but not failed ones', () => {
    const pending = recommendPurchaseDate(base, [], OCT, 100000, [spot(1000000, { status: 'pending' })]);
    const failed = recommendPurchaseDate(base, [], OCT, 100000, [spot(1000000, { status: 'failed' })]);
    expect(pending.pipelineDetails.burnRatePerDay).toBe(100000);
    expect(failed.pipelineDetails.burnRatePerDay).toBe(0);
  });

  it('offers today when today is safe', () => {
    const rec = recommendPurchaseDate(base, [], OCT, 100000);
    expect(rec.recommendedDay).toBe(10);
  });
});

describe('recommender: card bills are in the cash timeline', () => {
  const bank = { id: 'b1', type: 'bank', name: 'Bank', isPrimary: true, openingBalance: 10000000 };
  const cardSettings = (creditCards) => ({
    openingBalance: 10000000, incomeAmount: 0, incomeCreditDay: 1, safetyFloor: 1000000,
    currentDay: 10, scale: 100,
    accounts: { bankAccounts: [bank], wallets: [] },
    accountOpeningBalances: [{ accountId: 'b1', amount: 10000000 }],
    creditCards
  });
  const billedCard = {
    id: 'c1', name: 'Visa', creditLimit: 5000000, openingOutstanding: 8000000, payFromAccountId: 'b1',
    cycleStart: '2026-10-21', cycleEnd: '2026-11-20', cycleDueDate: '2026-12-08',
    unbilledSoFar: 0, history: [],
    openBill: { statementId: 'st1', remaining: 8000000, dueDate: '2026-11-15' }
  };

  it('blocks a purchase that only fits before an 80,000 card bill is paid', () => {
    const NOV = { year: 2026, month: 11 };
    expect(recommendPurchaseDate(cardSettings([]), [], NOV, 1500000).feasible).toBe(true);
    const withBill = recommendPurchaseDate(cardSettings([billedCard]), [], NOV, 1500000);
    expect(withBill.feasible).toBe(false);
    expect(withBill.status).toBe('infeasible');
  });
});
