import { describe, it, expect } from 'vitest';
import { recommendPurchaseDate, unplannedDailyRate, evaluateGoalsWithReservation } from '../src/index.js';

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

describe('recommender: Phase 2 pace and selection', () => {
  it('waits for salary when buying earlier would give up most of the headroom', () => {
    // 30,000 now, 1,00,000 salary on day 20. Day 5 is safe but leaves 5,000 over the
    // floor; from day 20 it leaves 1,05,000.
    const settings = { openingBalance: 3000000, incomeAmount: 10000000, incomeCreditDay: 20, safetyFloor: 1000000, currentDay: 5, scale: 100 };
    const rec = recommendPurchaseDate(settings, [], OCT, 1500000);
    expect(rec.status).toBe('safe');
    expect(rec.recommendedDay).toBe(20);
  });

  it('caps a one-off spike so it does not set the pace', () => {
    const small = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => spot(100000, { id: `s${i}` }));
    const big = spot(5000000, { id: 'big' });
    // 9 × 1,000 + one 50,000: capped at the 90th percentile (1,000) → 10,000 over 10 days
    expect(unplannedDailyRate([...small, big], 10)).toBe(100000);
    // Fewer than 5 spends: no cap
    expect(unplannedDailyRate([big], 10)).toBe(500000);
  });

  it('leans on past cycles early in the month', () => {
    // Day 1 of 31: one 10,000 spend today alone would read as 10,000/day
    const early = { ...base, currentDay: 1, burnHistory: [100000, 120000, 500000] };
    const rec = recommendPurchaseDate(early, [], OCT, 100000, [spot(1000000)]);
    // weight on history = 30/31; median history 1,200/day
    expect(rec.pipelineDetails.burnRatePerDay).toBe(Math.round((1 / 31) * 1000000 + (30 / 31) * 120000));
  });

  it('uses this cycle alone when there is no history', () => {
    const rec = recommendPurchaseDate({ ...base, currentDay: 1 }, [], OCT, 100000, [spot(1000000)]);
    expect(rec.pipelineDetails.burnRatePerDay).toBe(1000000);
  });
});

describe('recommender: Phase 3 salary cycles, salary dependency, next cycle', () => {
  // A salary cycle named December: 26 Nov - 25 Dec
  const CYCLE = { year: 2026, month: 12, startDate: '2026-11-26', endDate: '2026-12-25' };

  it('scans the salary cycle days, not the calendar month', () => {
    // currentDay is the day of the month (28 Nov) = day 3 of the cycle
    const rec = recommendPurchaseDate({ openingBalance: 10000000, safetyFloor: 0, currentDay: 28 }, [], CYCLE, 100000);
    expect(rec.recommendedDate).toBe('2026-11-28');
    expect(rec.recommendedDay).toBe(3);
  });

  it('flags a date that is safe only with a salary not yet credited', () => {
    const settings = { openingBalance: 1000000, incomeAmount: 10000000, incomeCreditDay: 20, safetyFloor: 1000000, currentDay: 5 };
    const rec = recommendPurchaseDate(settings, [], OCT, 1500000);
    expect(rec.status).toBe('safe');
    expect(rec.recommendedDay).toBe(20);
    expect(rec.dependsOnSalary).toBe(true);
    expect(rec.salaryExpectedDate).toBe('2026-10-20');
    expect(rec.explanation).toContain('once your salary');
  });

  it('does not flag a salary already credited', () => {
    const settings = { openingBalance: 0, incomeAmount: 10000000, incomeCreditDay: 1, isSalaryCredited: true, safetyFloor: 1000000, currentDay: 5 };
    const rec = recommendPurchaseDate(settings, [], OCT, 1500000);
    expect(rec.status).toBe('safe');
    expect(rec.dependsOnSalary).toBe(false);
  });

  it('gives the earliest safe date next cycle when nothing fits this one', () => {
    // 5,000 now, no income left this month; next salary 50,000 on 1 Nov; rent 10,000 on the 5th
    const settings = { openingBalance: 500000, safetyFloor: 100000, currentDay: 10, nextIncome: { amount: 5000000, date: '2026-11-01' } };
    const rent = { id: 'rent', type: 'recurring', name: 'Rent', amount: 1000000, dayOfMonth: 5, isFixed: true, date: '2026-10-05', isPaid: true, status: 'successful' };
    const rec = recommendPurchaseDate(settings, [rent], OCT, 2000000);
    expect(rec.feasible).toBe(false);
    expect(rec.recommendedDate).toBeNull();
    expect(rec.nextCycle.recommendedDate).toBe('2026-11-01');
    expect(rec.nextCycle.dependsOnSalary).toBe(true);
    expect(rec.explanation).toContain('Earliest safe date next cycle: 2026-11-01, once salary is credited');
  });

  it('carries recurring bills into the next cycle', () => {
    // Same, but rent is 40,000: next cycle leaves 50,000 + 5,000 - 40,000 = 15,000, short of 20,000 + floor
    const settings = { openingBalance: 500000, safetyFloor: 100000, currentDay: 10, nextIncome: { amount: 5000000, date: '2026-11-01' } };
    const rent = { id: 'rent', type: 'recurring', name: 'Rent', amount: 4000000, dayOfMonth: 5, isFixed: true, date: '2026-10-05', isPaid: true, status: 'successful' };
    const rec = recommendPurchaseDate(settings, [rent], OCT, 2000000);
    expect(rec.nextCycle.recommendedDate).toBeNull();
    expect(rec.nextCycle.status).toBe('infeasible');
  });

  it('projects the next salary cycle with the same span', () => {
    const settings = { openingBalance: 0, safetyFloor: 0, currentDay: 28, nextIncome: { amount: 5000000, date: '2026-12-26' } };
    const rec = recommendPurchaseDate(settings, [], CYCLE, 100000);
    expect(rec.feasible).toBe(false);
    expect(rec.nextCycle.recommendedDate).toBe('2026-12-26');
  });
});

describe('recommender: next-cycle bills', () => {
  it('counts a plan once when it is both a legacy item and its planned transaction', () => {
    // 25,000 now; the Oct 25 rent leaves 5,000 to carry over
    const settings = { openingBalance: 2500000, safetyFloor: 100000, currentDay: 10, nextIncome: { amount: 5000000, date: '2026-11-01' } };
    const rent = { id: 'rent', type: 'recurring', name: 'Rent', amount: 2000000, dayOfMonth: 5, date: '2026-10-05', status: 'successful' };
    const planned = { id: 'tx-rent', name: 'Rent', amount: 2000000, date: '2026-10-25', status: 'planned', origin: 'planned', recurrence: 'monthly', recurrenceDay: 5, legacyItemId: 'rent' };
    // Next cycle 5,000 + 50,000 - 20,000 rent = 35,000; buying 20,000 leaves 15,000. Rent counted twice would not fit.
    const rec = recommendPurchaseDate(settings, [rent], OCT, 2000000, [planned]);
    expect(rec.nextCycle.recommendedDate).toBe('2026-11-01');
  });
});

describe('recommender: Phase 4 card timing', () => {
  const NOV = { year: 2026, month: 11 };
  const bank = { id: 'b1', type: 'bank', name: 'Bank', isPrimary: true, openingBalance: 10000000 };
  // Statement on 20 Nov, bill due 8 Dec
  const visa = { id: 'c1', name: 'Visa', creditLimit: 5000000, openingOutstanding: 0, payFromAccountId: 'b1', cycleStart: '2026-10-21', cycleEnd: '2026-11-20', cycleDueDate: '2026-12-08', unbilledSoFar: 0, openBill: null, history: [] };
  const settings = (extra = {}) => ({
    openingBalance: 10000000, incomeAmount: 0, incomeCreditDay: 1, safetyFloor: 1000000, currentDay: 10, scale: 100,
    accounts: { bankAccounts: [bank], wallets: [] }, accountOpeningBalances: [{ accountId: 'b1', amount: 10000000 }],
    creditCards: [visa], ...extra
  });

  it('offers the card alongside a safe cash date, with the bill date and a later swipe tip', () => {
    const rec = recommendPurchaseDate(settings(), [], NOV, 1000000);
    expect(rec.status).toBe('safe');
    expect(rec.cardOption).toMatchObject({
      cardName: 'Visa', swipeDate: '2026-11-10', billDueDate: '2026-12-08', interestFreeDays: 28,
      payabilityBand: 'comfortable', laterSwipeDate: '2026-11-21', laterBillDueDate: '2027-01-08'
    });
    expect(rec.explanation).toContain('Or put it on Visa on 2026-11-10');
  });

  it('offers the card when cash breaks the floor but the bill is payable after salary', () => {
    const rec = recommendPurchaseDate(settings({ safetyFloor: 9500000, nextIncome: { amount: 5000000, date: '2026-12-01' } }), [], NOV, 1000000);
    expect(rec.feasible).toBe(false);
    expect(rec.cardOption.cardName).toBe('Visa');
    expect(rec.explanation).toContain('Paying by Visa works');
  });

  it('does not offer a card without enough credit left', () => {
    expect(recommendPurchaseDate(settings(), [], NOV, 6000000).cardOption).toBeNull();
  });

  it('does not offer a card whose bill day-to-day spending would make tight', () => {
    const s = { safetyFloor: 9500000, nextIncome: { amount: 5000000, date: '2026-12-01' } };
    // 48,000 a month = 1,600/day; 28 days to the due date eat 44,800 of the 55,000 capacity
    expect(recommendPurchaseDate(settings({ ...s, unplannedAllowance: 4800000 }), [], NOV, 1000000).cardOption).toBeNull();
  });
});

describe('recommender: Phase 5 provisioning', () => {
  it('leaves room for other goals\' monthly share (sinking funds)', () => {
    // A 30,000 goal due in December sets aside 10,000 this October
    const saving = { id: 'g1', name: 'Phone', targetAmount: 3000000, targetDate: '2026-12-15', status: 'active' };
    expect(recommendPurchaseDate(base, [], OCT, 7500000).feasible).toBe(true);
    const rec = recommendPurchaseDate({ ...base, provisionGoals: [saving] }, [], OCT, 7500000);
    expect(rec.feasible).toBe(false);
    expect(rec.pipelineDetails.goalProvision).toBe(1000000);
  });

  it('suggests a floor of 3 months of fixed bills without enforcing it', () => {
    const rent = { id: 'rent', type: 'recurring', name: 'Rent', amount: 4000000, dayOfMonth: 15, isFixed: true };
    const rec = recommendPurchaseDate(base, [rent], OCT, 100000);
    expect(rec.feasible).toBe(true);
    expect(rec.floorAdvice).toEqual({ suggestedFloor: 12000000, months: 3, monthlyFixedOutflow: 4000000, currentFloor: 2000000 });
    expect(rec.explanation).toContain('below 3 months of fixed bills');
    expect(recommendPurchaseDate({ ...base, safetyFloor: 12000000, openingBalance: 20000000 }, [rent], OCT, 100000).floorAdvice).toBeNull();
  });

  describe('across goals', () => {
    const big = { id: 'a', name: 'Laptop', targetAmount: 15000000, targetDate: '2026-12-20', status: 'active' };
    const small = { id: 'b', name: 'Shoes', targetAmount: 4000000, status: 'active' };
    const run = (goals) => evaluateGoalsWithReservation({ settings: base, month: OCT, goals });

    it('a lower-priority goal leaves room for a higher one still saving up', () => {
      const [laptop, shoes] = run([{ ...big, priority: 0 }, { ...small, priority: 1 }]);
      expect(laptop.recommendation.feasible).toBe(false);
      expect(laptop.recommendation.sinkingFund).toEqual({ perPeriod: 5000000, periodsLeft: 3, targetDate: '2026-12-20' });
      expect(laptop.recommendation.explanation).toContain('Set aside ₹50,000 a month to buy it by 2026-12-20');
      // 1,00,000 - 40,000 - 20,000 floor - 50,000 set aside < 0
      expect(shoes.recommendation.feasible).toBe(false);
    });

    it('a higher-priority goal does not wait for a lower one', () => {
      const [, shoes] = run([{ ...big, priority: 1 }, { ...small, priority: 0 }]);
      expect(shoes.recommendation.feasible).toBe(true);
    });
  });
});

describe('recommender: Phase 6 explanations', () => {
  it('says why earlier days were passed over', () => {
    // Day 5-19 is safe but leaves 5,000; waiting for the day-20 salary leaves 1,05,000
    const waiting = { openingBalance: 3000000, incomeAmount: 10000000, incomeCreditDay: 20, safetyFloor: 1000000, currentDay: 5 };
    expect(recommendPurchaseDate(waiting, [], OCT, 1500000).skippedDays)
      .toEqual([{ from: '2026-10-05', to: '2026-10-19', reason: 'headroom' }]);
    // With 10,000 now, days before salary break the floor outright
    const short = { ...waiting, openingBalance: 1000000 };
    expect(recommendPurchaseDate(short, [], OCT, 1500000).skippedDays)
      .toEqual([{ from: '2026-10-05', to: '2026-10-19', reason: 'floor' }]);
  });

  it('names spending pace and other goals as reasons on a result with no date', () => {
    expect(recommendPurchaseDate(base, [], OCT, 3000000, [spot(4000000)]).skippedDays)
      .toEqual([{ from: '2026-10-10', to: '2026-10-31', reason: 'pace' }]);
    const saving = { id: 'g1', name: 'Phone', targetAmount: 3000000, targetDate: '2026-12-15', status: 'active' };
    expect(recommendPurchaseDate({ ...base, provisionGoals: [saving] }, [], OCT, 7500000).skippedDays)
      .toEqual([{ from: '2026-10-10', to: '2026-10-31', reason: 'goal_reserve' }]);
  });

  it('rates confidence from history depth and salary status', () => {
    const paid = { ...base, isSalaryCredited: true };
    expect(recommendPurchaseDate({ ...paid, burnHistory: [1000, 2000] }, [], OCT, 100000).confidence).toBe('high');
    expect(recommendPurchaseDate({ ...paid, burnHistory: [1000] }, [], OCT, 100000).confidence).toBe('medium');
    expect(recommendPurchaseDate({ ...paid, currentDay: 3 }, [], OCT, 100000).confidence).toBe('low');
    const salaryLater = { openingBalance: 1000000, incomeAmount: 10000000, incomeCreditDay: 20, safetyFloor: 1000000, currentDay: 5, burnHistory: [1, 2] };
    expect(recommendPurchaseDate(salaryLater, [], OCT, 1500000).confidence).toBe('low');
    expect(recommendPurchaseDate(base, [], OCT, 9000000).confidence).toBeNull();
  });

  it('groups digits by the currency', () => {
    const rich = { ...base, openingBalance: 790000000 };
    expect(recommendPurchaseDate(rich, [], OCT, 100000).explanation).toContain('₹79,79,000');
    expect(recommendPurchaseDate({ ...rich, currencySymbol: '$' }, [], OCT, 100000).explanation).toContain('$7,979,000');
  });
});
