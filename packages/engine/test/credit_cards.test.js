import { describe, it, expect } from 'vitest';
import {
  simulate,
  scoreCardPayability,
  projectCycleSpend,
  payabilityScore,
  coverBill,
  buildCashAllocation,
  splitCardDebt,
  unbilledPayoff,
  groupSpendByCategory
} from '../src/index.js';

// Credit cards (ADR 0070, 0083): a swipe is spending on the swipe day but moves
// no cash and leaves Safe-to-Spend alone until it is billed. Paying the bill is a transfer, never a
// second expense.
const bank = { id: 'b1', type: 'bank', name: 'Bank', isPrimary: true, openingBalance: 10000000 };
const MONTH = { year: 2026, month: 11 };
const card = (extra = {}) => ({
  id: 'c1',
  name: 'Visa',
  creditLimit: 5000000,
  openingOutstanding: 0,
  payFromAccountId: 'b1',
  cycleStart: '2026-10-21',
  cycleEnd: '2026-11-20',
  cycleDueDate: '2026-12-08',
  unbilledSoFar: 0,
  openBill: null,
  history: [],
  ...extra
});
const run = (txs, cards = [card()], extra = {}) => simulate({
  openingBalance: 10000000, incomeAmount: 0, incomeCreditDay: 1, safetyFloor: 1000000,
  currentDay: 10, scale: 100,
  accountOpeningBalances: [{ accountId: 'b1', amount: 10000000 }],
  creditCards: cards,
  ...extra
}, [], MONTH, txs, [], [], [bank]);

const swipe = (id, amount, date, more = {}) => ({ id, name: id, amount, date, status: 'successful', origin: 'spot', accountId: 'c1', isIncome: false, category: 'Food', ...more });
const payCard = (id, amount, date) => ({ id, name: 'Card payment', amount, date, status: 'successful', origin: 'transfer', accountId: 'b1', destinationAccountId: 'c1', isIncome: false });

describe('card swipes', () => {
  it('count as spending on the swipe day but leave cash alone', () => {
    const base = run([]);
    const r = run([swipe('s1', 500000, '2026-11-05')]);
    expect(r.todayBalance).toBe(base.todayBalance);
    expect(r.endingBalance).toBe(base.endingBalance);
    expect(r.totalExpenses).toBe(500000);
    expect(r.totalActualExpenses).toBe(500000);
    expect(r.totalUnplannedSpent).toBe(500000);
    const ev = r.events.find((e) => e.transactionId === 's1');
    expect(ev.isCardSpend).toBe(true);
    expect(ev.amount).toBe(-500000);
    expect(ev.balanceAfter).toBe(10000000);
    const day5 = r.days.find((d) => d.day === 5);
    expect(day5.totalOutflow).toBe(0);
  });

  it('leave Safe-to-Spend alone until billed, and are reported as unbilled', () => {
    const base = run([]);
    const r = run([swipe('s1', 500000, '2026-11-05')]);
    expect(r.cardReserve).toBe(0);
    expect(r.safeVelocity.cardReserve).toBe(0);
    expect(r.safeVelocity.freeSurplus).toBe(base.safeVelocity.freeSurplus);
    expect(r.safeToSpendPerDay).toBe(base.safeToSpendPerDay);
    expect(r.cardUnbilled).toBe(500000);
    expect(r.cards[0].unbilled).toBe(500000);
    expect(r.cardLiability).toBe(500000);
    expect(r.unbilledCards).toMatchObject({ amount: 500000, status: 'free', freeAfter: 8500000, dueDate: '2026-12-08' });
    expect(base.unbilledCards).toBeNull();
  });

  it('never reach a cash account balance', () => {
    const r = run([swipe('s1', 500000, '2026-11-05')]);
    expect(r.accounts.b1.todayBalance).toBe(10000000);
    expect(r.accounts.b1.totalExpenses).toBe(0);
  });

  it('show in the category breakdown', () => {
    const r = run([swipe('s1', 500000, '2026-11-05')]);
    const groups = groupSpendByCategory(r.events);
    const list = Array.isArray(groups) ? groups : (groups.categories || groups.groups || []);
    expect(list.map((g) => g.category || g.name || g.key)).toContain('Food');
  });
});

describe('paying the card bill', () => {
  it('moves cash once and is not a second expense', () => {
    const base = run([]);
    const r = run([swipe('s1', 500000, '2026-11-05'), payCard('p1', 500000, '2026-11-08')]);
    expect(r.todayBalance).toBe(base.todayBalance - 500000);
    expect(r.totalExpenses).toBe(500000);
    expect(r.cardReserve).toBe(0);
    expect(r.unbilledCards).toBeNull();
    // Same Safe-to-Spend as having paid cash for it
    expect(r.safeVelocity.freeSurplus).toBe(base.safeVelocity.freeSurplus - 500000);
    expect(r.accounts.b1.todayBalance).toBe(10000000 - 500000);
  });

  it('keeps a transfer between two cash accounts at zero', () => {
    const wallet = { id: 'w1', type: 'wallet', name: 'Cash', openingBalance: 0 };
    const r = simulate({
      openingBalance: 10000000, safetyFloor: 0, currentDay: 10,
      accountOpeningBalances: [{ accountId: 'b1', amount: 10000000 }]
    }, [], MONTH, [{ id: 't1', amount: 100000, date: '2026-11-03', status: 'successful', origin: 'transfer', accountId: 'b1', destinationAccountId: 'w1' }], [], [], [bank, wallet]);
    expect(r.todayBalance).toBe(10000000);
  });
});

describe('a confirmed bill', () => {
  const billed = card({ openingOutstanding: 800000, openBill: { statementId: 'st1', remaining: 800000, dueDate: '2026-11-15' } });

  it('reserves what is owed and projects the payment on the due date', () => {
    const r = run([], [billed]);
    expect(r.cardReserve).toBe(800000);
    const ev = r.events.find((e) => e.itemType === 'card-bill');
    expect(ev.date).toBe('2026-11-15');
    expect(ev.amount).toBe(-800000);
    expect(r.endingBalance).toBe(10000000 - 800000);
    // Not double counted as a committed bill on top of the reserve
    expect(r.safeVelocity.committedUpcomingItems).toBe(0);
    expect(r.totalExpenses).toBe(0);
  });

  it('moves an overdue bill to today', () => {
    const r = run([], [card({ openingOutstanding: 800000, openBill: { remaining: 800000, dueDate: '2026-11-02' } })]);
    const ev = r.events.find((e) => e.itemType === 'card-bill');
    expect(ev.day).toBe(10);
    expect(r.events.find((e) => e.itemType === 'card-bill').isPending).toBe(true);
  });

  it('sets aside the bill but not the swipes after it', () => {
    const r = run([swipe('s1', 200000, '2026-11-05')], [billed]);
    expect(r.cardReserve).toBe(800000);
    expect(r.cardUnbilled).toBe(200000);
    expect(r.cards[0].unbilled).toBe(200000);
  });

  it('keeps later swipes unbilled when an overdue bill is expected today', () => {
    // The projected payment has already left the simulated card and the cash
    const r = run([swipe('s1', 200000, '2026-11-05')], [card({ openingOutstanding: 800000, openBill: { remaining: 800000, dueDate: '2026-11-02' } })]);
    expect(r.todayBalance).toBe(10000000 - 800000);
    expect(r.cardReserve).toBe(0);
    expect(r.cardUnbilled).toBe(200000);
  });

  it('sets nothing aside for a draft: it is unbilled until the user generates it (ADR 0104)', () => {
    const draft = { statementId: 'st2', remaining: 1000000, dueDate: '2026-11-25', isDraft: true };
    const r = run([swipe('s1', 200000, '2026-11-05')], [card({ openingOutstanding: 800000, openBill: draft })]);
    expect(r.cardReserve).toBe(0);
    expect(r.cardUnbilled).toBe(1000000);
    expect(r.events.some((e) => e.itemType === 'card-bill')).toBe(false);

    // An earlier bill the user did generate is still owed meanwhile
    const generatedBill = { statementId: 'st1', remaining: 300000, dueDate: '2026-11-15' };
    const both = run([swipe('s1', 200000, '2026-11-05')], [card({ openingOutstanding: 800000, openBill: draft, generatedBill })]);
    expect(both.cardReserve).toBe(300000);
    expect(both.cardUnbilled).toBe(700000);
    expect(both.events.find((e) => e.itemType === 'card-bill')).toMatchObject({ amount: -300000, date: '2026-11-15', statementId: 'st1' });
  });

  it('sets everything owed aside in a period that has not started', () => {
    const r = run([], [card({ openingOutstanding: 300000 })], { currentDay: 0 });
    expect(r.cardReserve).toBe(300000);
    expect(r.unbilledCards).toBeNull();
  });

  it('cash allocation sets card dues aside', () => {
    const alloc = buildCashAllocation({ todayBalance: 5000, safetyFloor: 1000, cardReserve: 1500 });
    expect(alloc.cards).toBe(1500);
    expect(alloc.free).toBe(2500);
  });
});

describe('paying off unbilled spending today (ADR 0083)', () => {
  // Balance 50,000 - bills 15,000 - held 5,000 - minimum 10,000 = 20,000 spare, 8,000 of it goal savings
  const payoff = (unbilled, extra = {}) => unbilledPayoff({ unbilled, spare: 2000000, goalSavings: 800000, ...extra });

  it('uses free money first', () => {
    const p = payoff(900000);
    expect(p).toMatchObject({ status: 'free', fromFree: 900000, fromSavings: 0, freeAfter: 300000, savingsAfter: 800000, shortfall: 0 });
    expect(p.message).toBe('Free money ₹9,000');
  });

  it('then gives up goal savings', () => {
    const p = payoff(1600000);
    expect(p).toMatchObject({ status: 'savings', fromFree: 1200000, fromSavings: 400000, freeAfter: 0, savingsAfter: 400000, shortfall: 0 });
    expect(p.message).toBe('Free money ₹12,000 · Savings ₹4,000');
  });

  it('then the minimum balance', () => {
    const p = payoff(2600000, { minimumBalance: 1000000 });
    expect(p).toMatchObject({ status: 'savings', fromFree: 1200000, fromSavings: 800000, fromMinimum: 600000, minimumAfter: 400000, shortfall: 0 });
    expect(p.message).toBe('Free money ₹12,000 · Savings ₹14,000');
    expect(payoff(1500000, { goalSavings: 0, spare: 1200000, minimumBalance: 1000000 }).message).toBe('Free money ₹12,000 · Savings ₹3,000');
    // 4,000 under the minimum already: only the other 6,000 is there
    expect(payoff(900000, { spare: -400000, minimumBalance: 1000000 })).toMatchObject({ status: 'partial', fromMinimum: 600000, shortfall: 300000 });
  });

  it('never goes past the money there is', () => {
    expect(payoff(2600000)).toMatchObject({ status: 'partial', shortfall: 600000 });
    expect(payoff(2600000).message).toBe('Free money ₹12,000 · Savings ₹8,000 · Short ₹6,000');
    expect(payoff(100000, { spare: -500000 })).toMatchObject({ status: 'none', fromFree: 0, fromSavings: 0, shortfall: 100000 });
    expect(payoff(0)).toBeNull();
  });

  it('splits what is owed into billed, planned and unbilled', () => {
    expect(splitCardDebt({ owed: 1000, billed: 700 })).toEqual({ billed: 700, unbilled: 300 });
    expect(splitCardDebt({ owed: 1000, billed: 700, plannedPayments: 700 })).toEqual({ billed: 700, unbilled: 300 });
    expect(splitCardDebt({ owed: 1000, billed: 700, plannedPayments: 1000 })).toEqual({ billed: 1000, unbilled: 0 });
    // A refund after the bill leaves less owed than billed
    expect(splitCardDebt({ owed: 500, billed: 700 })).toEqual({ billed: 500, unbilled: 0 });
  });

  it('keeps minimum balance, held money, bills and goal savings out of it', () => {
    const goals = [{ id: 'g1', name: 'Phone', status: 'logged', targetAmount: 100000, targetDate: '2026-11-30' }];
    const planned = { id: 'p1', name: 'Rent', status: 'planned', origin: 'planned', amount: 1500000, date: '2026-11-20', plannedDate: '2026-11-20', plannedAmount: 1500000, accountId: 'b1', isIncome: false };
    const sim = (txs) => simulate({
      openingBalance: 5000000, safetyFloor: 1000000, currentDay: 10, heldOpeningBalance: 500000,
      accountOpeningBalances: [{ accountId: 'b1', amount: 5000000 }], creditCards: [card()]
    }, [], MONTH, [planned, ...txs], goals, [], [{ ...bank, openingBalance: 5000000 }]);
    const before = sim([]);
    const after = sim([swipe('s1', 500000, '2026-11-05')]);
    for (const k of ['freeSurplus', 'committedUpcomingItems', 'goalReserve', 'heldReserve', 'cardReserve', 'rate']) {
      expect(after.safeVelocity[k]).toBe(before.safeVelocity[k]);
    }
    expect(before.safeVelocity).toMatchObject({ committedUpcomingItems: 1500000, heldReserve: 500000 });
    const spare = 5000000 - 1500000 - 500000 - 1000000;
    expect(after.unbilledCards.freeAfter + after.unbilledCards.savingsAfter).toBe(spare - 500000);
  });
});

describe('Card Payability Score', () => {
  it('pays from free money, then savings, then is short', () => {
    expect(coverBill({ amount: 900, free: 1000, savings: 500 })).toEqual({ fromFree: 900, fromSavings: 0, shortfall: 0, status: 'free' });
    expect(coverBill({ amount: 1200, free: 1000, savings: 500 })).toEqual({ fromFree: 1000, fromSavings: 200, shortfall: 0, status: 'savings' });
    expect(coverBill({ amount: 1600, free: 1000, savings: 500 })).toEqual({ fromFree: 1000, fromSavings: 500, shortfall: 100, status: 'short' });
    expect(coverBill({ amount: 100, free: -500, savings: 0 })).toEqual({ fromFree: 0, fromSavings: 0, shortfall: 100, status: 'short' });
  });

  it('keeps each answer in its own part of the score', () => {
    const score = (amount) => payabilityScore({ amount, free: 1000, savings: 500 });
    expect(score(500)).toBeGreaterThanOrEqual(85);
    expect(score(1000)).toBe(65);
    expect(score(1001)).toBeLessThan(65);
    expect(score(1500)).toBe(40);
    expect(score(1501)).toBeLessThan(40);
    // Late payments and a full card never turn a payable bill into an unpayable one
    const habits = scoreCardPayability({ projectedCycleSpend: 1000, capacity: 1000, creditLimit: 1000, outstanding: 1000, history: [{ amount: 1, paidLate: true }] });
    expect(habits).toMatchObject({ score: 65, status: 'free', bandLabel: 'Covered' });
  });

  it('says how much can still go on the card, before savings and with them', () => {
    const p = scoreCardPayability({ billedUnpaid: 100, unbilledSoFar: 200, plannedOnCard: 50, projectedCycleSpend: 400, capacity: 1000, savings: 300, daysRemaining: 10 });
    expect(p).toMatchObject({ leftBeforeSavings: 650, leftWithSavings: 950, safeCardSpendPerDay: 65 });
    expect(scoreCardPayability({ projectedCycleSpend: 400, capacity: 1000, creditLimit: 500, outstanding: 400 })).toMatchObject({ leftBeforeSavings: 100, leftWithSavings: 100 });
  });

  it('projects spend from this cycle and past bills', () => {
    const noHistory = projectCycleSpend({ unbilledSoFar: 100000, daysElapsed: 10, daysRemaining: 10 });
    expect(noHistory.projected).toBe(200000);
    const withHistory = projectCycleSpend({
      unbilledSoFar: 100000, daysElapsed: 10, daysRemaining: 10,
      history: [{ newSpend: 600000, cycleDays: 30 }]
    });
    // Half of the cycle is over: half 10,000/day, half 20,000/day
    expect(withHistory.projected).toBe(100000 + 150000);
    // One big swipe on the first day is not the pace of the month
    expect(projectCycleSpend({ unbilledSoFar: 700000, daysElapsed: 1, daysRemaining: 29 }).rate).toBe(100000);
    expect(projectCycleSpend({ unbilledSoFar: 600000, daysElapsed: 1, daysRemaining: 29, history: [{ newSpend: 300000, cycleDays: 30 }] }).rate).toBe(29667);
  });

  it('gives the figures of a bill that is more than the money', () => {
    const p = scoreCardPayability({
      billedUnpaid: 0, unbilledSoFar: 2000000, projectedCycleSpend: 4230000,
      capacity: 3500000, daysRemaining: 12, history: [{ amount: 3620000, paidInFull: true }], dueDate: '2026-12-05'
    });
    // ₹35,000 against ₹42,300 is 83% coverage: the Over band
    expect(p.band).toBe('over');
    expect(p.shortfall).toBe(730000);
    expect(p.safeCardSpendPerDay).toBe(Math.floor((3500000 - 2000000) / 12));
    expect(p.statement).toBe('Next bill ₹42,300, 5 Dec · Free money ₹35,000 · Short ₹7,300');
  });

  it('compares the next bill with the last one', () => {
    const p = scoreCardPayability({
      billedUnpaid: 1875000, unbilledSoFar: 420000, projectedCycleSpend: 2276800,
      capacity: 15500000, daysRemaining: 25, history: [{ amount: 1875000, paidInFull: false }], dueDate: '2026-12-28'
    });
    expect(p.trend.nextBill).toBe(2276800);
    expect(p.trend.changeFromPrevious).toBe(2276800 - 1875000);
  });

  it('marks down late payments and high usage', () => {
    const clean = scoreCardPayability({ projectedCycleSpend: 100000, capacity: 300000, history: [] });
    const late = scoreCardPayability({ projectedCycleSpend: 100000, capacity: 300000, history: [{ amount: 1, paidLate: true }] });
    const maxed = scoreCardPayability({ projectedCycleSpend: 100000, capacity: 300000, creditLimit: 100000, outstanding: 90000 });
    expect(late.score).toBe(clean.score - 5);
    expect(maxed.score).toBe(clean.score - 10);
  });

  it('gives no safe spend once already over', () => {
    const p = scoreCardPayability({ unbilledSoFar: 500000, projectedCycleSpend: 600000, capacity: 300000, daysRemaining: 5 });
    expect(p.band).toBe('over');
    expect(p.safeCardSpendPerDay).toBe(0);
  });

  it('is part of the simulation, using next month income when the bill falls due then', () => {
    const c = card({ unbilledSoFar: 500000 });
    const withoutIncome = run([swipe('s1', 500000, '2026-11-05')], [c]);
    const withIncome = run([swipe('s1', 500000, '2026-11-05')], [c], { nextIncome: { amount: 5000000, date: '2026-12-01' } });
    expect(withoutIncome.cards[0].payability).toBeTruthy();
    expect(withIncome.cards[0].payability.capacity).toBe(withoutIncome.cards[0].payability.capacity + 5000000);
    expect(withIncome.cardPayability.score).toBeGreaterThanOrEqual(withoutIncome.cardPayability.score);
    expect(withIncome.cards[0].outstanding).toBe(500000);
    expect(withIncome.cards[0].utilization).toBe(0.1);
  });

  describe('the money on the due date', () => {
    const money = (txs, extra = {}, cards = [card()], goals = []) => simulate({
      openingBalance: 10000000, incomeAmount: 0, incomeCreditDay: 1, safetyFloor: 1000000, currentDay: 10, scale: 100,
      accountOpeningBalances: [{ accountId: 'b1', amount: 10000000 }], creditCards: cards, ...extra
    }, [], MONTH, txs, goals, [], [bank]).cards.map((c) => c.payability);
    const spot = (id, amount, date, more = {}) => ({ id, name: id, amount, date, status: 'successful', origin: 'spot', accountId: 'b1', isIncome: false, ...more });
    const plan = (id, amount, date, more = {}) => ({ ...spot(id, amount, date), status: 'planned', origin: 'planned', plannedDate: date, plannedAmount: amount, ...more });
    const addsUp = (m) => expect(m.balance + m.income - m.expenses - m.everyday - m.otherCards - m.savings).toBe(m.free);

    it('takes the everyday pace until the due date, without the swipes', () => {
      const [p] = money([spot('food', 100000, '2026-11-05'), swipe('s1', 500000, '2026-11-05')]);
      // 1,000 over 10 days is 100 a day; 28 days to 8 December
      expect(p.money).toMatchObject({ date: '2026-12-08', balance: 9900000, everydayRate: 10000, everyday: 280000, savings: 1000000 });
      expect(p.capacity).toBe(9900000 - 280000 - 1000000);
      addsUp(p.money);
      // Leans on past months early on
      expect(money([spot('food', 100000, '2026-11-05')], { cashPaceHistory: [40000] })[0].money.everydayRate).toBe(Math.round((1 / 3) * 10000 + (2 / 3) * 40000));
    });

    it('takes this period\'s plans and the monthly ones due again before the bill', () => {
      const rent = plan('rent', 2000000, '2026-11-05', { status: 'successful', recurrence: 'monthly', recurrenceDay: 5, seriesId: 'r', isFixed: true });
      const gym = plan('gym', 100000, '2026-11-25', { recurrence: 'monthly', recurrenceDay: 25, seriesId: 'g' });
      const [p] = money([rent, gym, plan('trip', 300000, '2026-11-20')]);
      // gym 25 Nov, trip 20 Nov, rent again 5 Dec; gym again on 25 Dec is after the bill
      expect(p.money.expenses).toBe(100000 + 300000 + 2000000);
      addsUp(p.money);
      // Already saved for December: counted once
      const saved = { ...rent, id: 'rent2', date: '2026-12-05', amount: 2100000, status: 'planned' };
      expect(money([rent], { plannedAhead: [saved, { ...saved, id: 'late', seriesId: 'x', date: '2026-12-20' }] })[0].money.expenses).toBe(2100000);
    });

    it('takes every salary and its goal share that comes before the due date', () => {
      const goals = [{ id: 'g1', name: 'Phone', status: 'logged', targetAmount: 400000, targetDate: '2027-02-10' }];
      const nextIncome = { amount: 5000000, date: '2026-12-01' };
      const [p] = money([], { nextIncome }, [card()], goals);
      // 1,000 a month over four months, then 4,000 / 3 from December
      expect(p.money).toMatchObject({ income: 5000000, savings: 1000000 + 100000 + 133400 });
      addsUp(p.money);
      expect(money([], { nextIncome }, [card({ cycleDueDate: '2027-01-08' })])[0].money.income).toBe(10000000);
      expect(money([], { nextIncome }, [card({ cycleDueDate: '2026-11-28' })])[0].money.income).toBe(0);
    });

    describe('with past cycles', () => {
      const nextIncome = { amount: 5000000, date: '2026-12-01' };
      const spentBy = (...steps) => Array.from({ length: 30 }, (_, i) => steps.filter(([day]) => day <= i + 1).reduce((sum, [, v]) => sum + v, 0));
      const cycle = (salary, rent, food) => ({ income: spentBy([1, salary], [20, 50000]), spent: spentBy([5, rent], [6, food], [25, 900000]) });
      const pastCycles = [cycle(4000000, 1000000, 100000), cycle(4200000, 1200000, 200000), cycle(9000000, 1100000, 900000)];

      it('takes what had come in and gone out by the same day of them', () => {
        const [p] = money([spot('food', 100000, '2026-11-05')], { nextIncome, pastCycles });
        // 20 days of November at the pace, then the 8th day of the cycle: the middle of the three
        expect(p.money).toMatchObject({ income: 4200000, everyday: 20 * 10000, expenses: 1400000 });
        addsUp(p.money);
      });

      it('adds a whole cycle for each one that ends before the due date', () => {
        const [p] = money([], { nextIncome, pastCycles }, [card({ cycleDueDate: '2027-01-08' })]);
        expect(p.money).toMatchObject({ income: 2 * 4200000 + 50000, expenses: 1400000 + 2300000 });
      });

      it('never spends less than what is planned, and waits for a payday after the due date', () => {
        const trip = plan('trip', 3000000, '2026-12-05');
        const [p] = money([], { nextIncome: { ...nextIncome, date: '2026-12-09' }, pastCycles, plannedAhead: [trip] });
        expect(p.money).toMatchObject({ income: 0, expenses: 3000000 });
      });

      it('changes nothing for a bill due in this period', () => {
        const due = [card({ cycleDueDate: '2026-11-28' })];
        expect(money([], { nextIncome, pastCycles }, due)).toEqual(money([], { nextIncome }, due));
      });
    });

    it('judges the bill owed now on its own due date, before the salary', () => {
      const owed = card({
        openingOutstanding: 9500000, generatedBill: { statementId: 's', remaining: 9500000, dueDate: '2026-11-25' },
        openBill: { statementId: 's', remaining: 9500000, dueDate: '2026-11-25' }
      });
      const [p] = money([], { nextIncome: { amount: 5000000, date: '2026-12-01' } }, [owed]);
      expect(p).toMatchObject({ status: 'savings', band: 'tight', bandLabel: 'Uses savings' });
      expect(p.bills).toEqual([{ kind: 'billed', amount: 9500000, dueDate: '2026-11-25', fromFree: 9000000, fromSavings: 500000, shortfall: 0, status: 'savings' }]);
      expect(p.capacity).toBe(10000000 + 5000000 - 1000000);
      expect(p.leftBeforeSavings).toBe(0); // 95,000 is owed on a 50,000 limit
    });

    it('pays the card due first first', () => {
      const a = card({ id: 'c1', unbilledSoFar: 8000000, cycleEnd: '2026-11-10', cycleDueDate: '2026-11-28', creditLimit: 0 });
      const b = card({ id: 'c2', unbilledSoFar: 3000000, cycleEnd: '2026-11-10', cycleDueDate: '2026-11-30', creditLimit: 0 });
      const [first, second] = money([], {}, [a, b]);
      expect(first).toMatchObject({ status: 'free', money: { otherCards: 0, free: 9000000 } });
      expect(second).toMatchObject({ status: 'short', savings: 1000000, money: { otherCards: 8000000, free: 1000000 } });
      expect(second.bills[0]).toMatchObject({ fromFree: 1000000, fromSavings: 1000000, shortfall: 1000000 });
    });
  });

  it('is left out for past months', () => {
    const r = simulate({
      openingBalance: 1000000, currentDay: null,
      accountOpeningBalances: [{ accountId: 'b1', amount: 1000000 }],
      creditCards: [card({ unbilledSoFar: 1000 })]
    }, [], MONTH, [], [], [], [bank]);
    expect(r.cards[0].payability).toBeNull();
    expect(r.cardPayability).toBeNull();
  });
});
