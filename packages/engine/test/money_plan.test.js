import { describe, it, expect } from 'vitest';
import { buildBalanceSheet, getLoggedInvestments, getGoalMonthlyReserve, getMoneyMonths, getMoneyPart, getMoneyPattern, planMoney } from '../src/index.js';

const rupees = (n) => n * 100;

describe('buildBalanceSheet', () => {
  it('adds up what is owned and owed, and the two make net worth', () => {
    const sheet = buildBalanceSheet({
      accounts: [
        { type: 'bank', currentBalance: 5000 },
        { type: 'wallet', currentBalance: -300 },
        { type: 'bank', currentBalance: 900, isArchived: true },
        { type: 'credit_card', currentBalance: -700 }
      ],
      cards: [{ billed: 400 }],
      personFunds: { held: 200, lent: 100 },
      holdings: [
        { kind: 'investment', value: 10000, monthlyIncome: 50 },
        { kind: 'asset', value: 20000, monthlyIncome: 150 },
        { kind: 'loan', value: 8000 }
      ],
      setAside: { minimum: 1500, goals: 250 }
    });
    expect(sheet).toMatchObject({
      inAccounts: 5000, savings: 1750, minimumBalance: 1500, goalSavings: 250, everyday: 3250, overdrawn: 300, investments: 10000, assets: 20000, lent: 100, owned: 35100,
      cardsOwed: 400, loans: 8000, held: 200, owed: 8900, monthlyIncome: 200
    });
    expect(sheet.netWorth).toBe(sheet.owned - sheet.owed);
  });

  it('never keeps more as savings than the accounts hold', () => {
    const of = (balance) => buildBalanceSheet({ accounts: [{ type: 'bank', currentBalance: balance }], setAside: { minimum: 1500, goals: 250 } });
    expect(of(1600)).toMatchObject({ minimumBalance: 1500, goalSavings: 100, everyday: 0 });
    expect(of(700)).toMatchObject({ minimumBalance: 700, goalSavings: 0, savings: 700, everyday: 0 });
    expect(of(-700)).toMatchObject({ savings: 0, everyday: 0, overdrawn: 700, netWorth: -700 });
  });

  it('counts logged investments until a holding includes them, and never a goal purchase', () => {
    const entries = [
      { date: '2026-10-05', category: 'Investment', amount: 500 },
      { date: '2026-11-05', category: 'Investment', amount: 700 },
      { date: '2026-11-06', category: 'Food', amount: 90 },
      { date: '2026-11-07', category: 'Shopping', amount: 9000, origin: 'goal', goalId: 'g' },
      { date: '2026-11-08', category: 'Investment', amount: 60, isIncome: true },
      { date: '2026-11-09', category: 'Refund', amount: -100, refundOf: { category: 'Investment' } }
    ];
    expect(getLoggedInvestments(entries)).toBe(1100);
    expect(getLoggedInvestments(entries, [{ kind: 'investment', value: 1, coversEntriesTo: '2026-10-31' }])).toBe(600);
    expect(getLoggedInvestments(entries, [{ kind: 'investment', value: 1 }])).toBe(1100);
  });
});

/** Months from August to November 2026, all the same unless `incomes` says otherwise. */
function ledger({ incomes = [60000, 60000, 60000, 60000], extra = [] } = {}) {
  return incomes.flatMap((income, i) => {
    const month = `2026-${String(8 + i).padStart(2, '0')}`;
    return [
      { date: `${month}-01`, amount: rupees(income), isIncome: true, category: 'Salary', accountId: 'a' },
      { date: `${month}-02`, amount: rupees(15000), category: 'Home', isBill: true, accountId: 'a' },
      { date: `${month}-10`, amount: rupees(5000), category: 'Food', accountId: 'a' },
      { date: `${month}-20`, amount: rupees(8000), category: 'Shopping', accountId: 'a' },
      { date: `${month}-21`, amount: rupees(2000), category: 'Entertainment', accountId: 'a' },
      { date: `${month}-28`, amount: rupees(3000), category: 'Investment', accountId: 'a' },
      ...extra.map((t) => ({ accountId: 'a', ...t, date: `${month}-${t.day}` }))
    ];
  });
}
const patternOf = (options) => getMoneyPattern({ entries: ledger(options), today: '2026-12-10' });

describe('getMoneyPattern', () => {
  it('splits a usual month into needs, wants and what is saved', () => {
    expect(patternOf()).toMatchObject({
      months: 4, income: rupees(60000), isUneven: false, needs: rupees(20000), wants: rupees(10000), saved: rupees(30000),
      invested: rupees(3000), needsShare: 33, wantsShare: 17, savedShare: 50, largestWant: { name: 'Shopping', amount: rupees(8000) }
    });
  });

  it('counts a goal purchase as a want', () => {
    const p = patternOf({ extra: [{ day: '15', amount: rupees(12000), category: 'Phone', origin: 'goal', goalId: 'g' }] });
    expect(p).toMatchObject({ wants: rupees(22000), invested: rupees(3000), largestWant: { name: 'Phone' } });
  });

  it('plans uneven income on its leaner half, and does not let one odd month move an even one', () => {
    expect(patternOf({ incomes: [20000, 90000, 40000, 100000] })).toMatchObject({ isUneven: true, income: rupees(30000) });
    expect(patternOf({ incomes: [60000, 60000, 62000, 60000] })).toMatchObject({ isUneven: false, income: rupees(60000) });
  });

  it('is empty until a whole month is recorded', () => {
    expect(getMoneyPattern({ entries: [], today: '2026-12-10' })).toBeNull();
    const now = [{ date: '2026-12-02', amount: 100, category: 'Food', accountId: 'a' }];
    expect(getMoneyPattern({ entries: now, today: '2026-12-10' })).toBeNull();
  });
});

describe('getMoneyMonths', () => {
  it('gives each month next to the one before, a running one next to the same days', () => {
    const entries = [...ledger({ incomes: [60000, 60000, 60000, 66000] }), { date: '2026-12-02', amount: rupees(16000), category: 'Home', isBill: true, accountId: 'a' }];
    const months = getMoneyMonths({ entries, today: '2026-12-10' });
    expect(months.map((m) => m.key)).toEqual(['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(months[0].before).toBeNull();
    expect(months[3]).toMatchObject({ isRunning: false, needs: rupees(20000), wants: rupees(10000), saved: rupees(36000), before: { key: '2026-10', income: rupees(60000), saved: rupees(30000), isSameDays: false } });
    expect(months[4]).toMatchObject({ isRunning: true, needs: rupees(16000), needsShare: null, before: { end: '2026-11-10', isSameDays: true, needs: rupees(20000), wants: 0 } });
  });

  it('puts every entry in one part, and leaves out money that only moved', () => {
    const part = (t) => getMoneyPart({ category: 'Other', amount: 100, origin: 'spot', ...t });
    expect(part({ isIncome: true })).toBe('income');
    expect(part({ category: 'Food' })).toBe('need');
    expect(part({ origin: 'planned' })).toBe('need');
    expect(part({ category: 'Shopping' })).toBe('want');
    expect(part({ origin: 'goal', goalId: 'g' })).toBe('want');
    expect(part({ category: 'Investment' })).toBe('invested');
    [{ destinationAccountId: 'b' }, { origin: 'held_in' }, { amount: -100, refundTargetTransactionId: 's' }].forEach((t) => expect(part(t)).toBeNull());
  });
});

describe('planMoney', () => {
  const plan = ({ cash = 100000, holdings = [], goals = [], minimumBalance = 0, pattern = patternOf(), committed = 0, ...sheet } = {}) => planMoney({
    pattern, holdings, goals, committed: rupees(committed), goalReserve: getGoalMonthlyReserve(goals, { year: 2026, month: 12 }), minimumBalance: rupees(minimumBalance),
    sheet: buildBalanceSheet({ accounts: [{ type: 'bank', currentBalance: rupees(cash) }], holdings, ...sheet })
  });
  const kinds = (p) => p.steps.map((s) => s.kind);
  const step = (p, kind) => p.steps.find((s) => s.kind === kind);
  const monthly = (p) => p.steps.filter((s) => s.kind !== 'trim').reduce((total, s) => total + s.monthly, 0);

  it('has nothing to say without a pattern', () => expect(plan({ pattern: null })).toBeNull());

  it('builds one month of needs before anything else', () => {
    // 35,000 in hand less a usual month of 30,000: 5,000 in reserve, 15,000 short of the first month
    const p = plan({ cash: 35000, holdings: [{ id: 'l', kind: 'loan', name: 'Card loan', value: rupees(90000), rate: 18 }] });
    expect(p).toMatchObject({ reserve: rupees(5000), reserveTarget: rupees(60000), reserveMonths: 3 });
    expect(kinds(p)).toEqual(['reserve', 'loan']);
    expect(step(p, 'reserve')).toMatchObject({ monthly: rupees(15000), monthsHeld: 0.2 });
    expect(step(p, 'loan')).toMatchObject({ now: 0, monthly: rupees(15000), owed: rupees(90000) });
    expect(monthly(p)).toBe(rupees(30000));
  });

  it('clears a costly loan before the full reserve, but leaves a cheap one alone', () => {
    const p = plan({ cash: 80000, holdings: [
      { id: 'home', kind: 'loan', name: 'Home', value: rupees(2000000), rate: 8.5 },
      { id: 'p', kind: 'loan', name: 'Personal', value: rupees(40000), rate: 14 },
      { id: 'none', kind: 'loan', name: 'Unknown', value: rupees(40000), rate: null }
    ] });
    // 50,000 past a usual month, 20,000 of it the first month of needs
    expect(step(p, 'loan')).toMatchObject({ id: 'p', now: rupees(30000), monthly: rupees(10000) });
    expect(kinds(p).filter((k) => k === 'loan')).toHaveLength(1);
    expect(step(p, 'loan')).toMatchObject({
      title: 'Pay off Personal', why: '14% interest a year',
      lines: [
        { label: 'Still owed', amount: rupees(40000) }, { label: 'Interest in a year', amount: rupees(5600) },
        { label: 'Pay from your accounts now', amount: rupees(30000) }, { label: 'Then each month', amount: rupees(10000) }, { label: 'Done in', text: '1 month' }
      ]
    });
    expect(step(p, 'reserve')).toMatchObject({ have: rupees(20000), monthsHeld: 1 }); // what paying that leaves
    expect(monthly(p)).toBe(rupees(30000));
  });

  it('starts investing beside the reserve, and gives goals a share', () => {
    const p = plan({ cash: 60000, goals: [{ id: 'g', targetAmount: rupees(50000) }] });
    expect(kinds(p)).toEqual(['reserve', 'invest', 'goals']);
    expect(p.steps.map((s) => s.monthly)).toEqual([rupees(15000), rupees(10500), rupees(4500)]);
  });

  it('gives a goal with a date its share first, to the rupee, and other goals a part of the rest', () => {
    const trip = { id: 't', targetAmount: rupees(100000), targetDate: '2027-02-15' }; // 3 months: 33,334 a month
    const both = plan({ cash: 200000, goals: [{ ...trip, targetAmount: rupees(40000) }, { id: 'g', targetAmount: rupees(5000) }] });
    const share = rupees(13334);
    expect(step(both, 'goals')).toMatchObject({ count: 2, needed: share, monthly: share + rupees(4900) });
    expect(rupees(30000) - monthly(both)).toBeLessThan(rupees(100)); // the rest is rounded to hundreds
    // More than a month leaves over: all of it goes there, and nothing is promised twice
    const short = plan({ cash: 200000, goals: [trip] });
    expect(step(short, 'goals')).toMatchObject({ needed: rupees(33334), monthly: rupees(30000) });
    expect(monthly(short)).toBe(rupees(30000));
  });

  it('never suggests using money that bills still need', () => {
    const loan = { id: 'l', kind: 'loan', name: 'Card loan', value: rupees(90000), rate: 18 };
    expect(step(plan({ cash: 80000, holdings: [loan] }), 'loan').now).toBe(rupees(30000));
    expect(step(plan({ cash: 80000, holdings: [loan], committed: 55000 }), 'loan').now).toBe(rupees(5000));
    expect(plan({ cash: 80000, minimumBalance: 50000, committed: 70000 }).reserve).toBe(rupees(10000));
  });

  it('invests what is idle past the full reserve, less what the goals need', () => {
    const p = plan({ cash: 200000, goals: [{ id: 'g', targetAmount: rupees(50000) }] });
    expect(kinds(p)).toEqual(['invest', 'goals']);
    // 170,000 past a usual month, 60,000 in reserve, 50,000 for the goal
    expect(step(p, 'invest').now).toBe(rupees(60000));
    expect(plan({ cash: 30000, holdings: [{ kind: 'investment', type: 'deposit', value: rupees(500000) }] }).steps[0]).toMatchObject({ kind: 'invest', now: 0 });
  });

  it('counts the minimum balance as reserve', () => {
    expect(plan({ cash: 30000, minimumBalance: 12000 }).reserve).toBe(rupees(12000));
    expect(plan({ cash: 5000, minimumBalance: 12000 }).reserve).toBe(rupees(5000));
  });

  it('asks for more in reserve when income moves around', () => {
    expect(plan({ pattern: patternOf({ incomes: [20000, 90000, 40000, 100000] }) }).reserveMonths).toBe(6);
  });

  it('trims the largest want when less than a fifth is saved, by a quarter at most', () => {
    const tight = plan({ pattern: patternOf({ incomes: [33000, 33000, 33000, 33000] }), cash: 200000 });
    // Saved 3,000 of the 6,600 wanted; a quarter of Shopping is 2,000
    expect(tight.steps[0]).toMatchObject({ kind: 'trim', name: 'Shopping', monthly: rupees(2000) });
    expect(monthly(tight)).toBe(rupees(5000));
    const over = plan({ pattern: patternOf({ incomes: [20000, 20000, 20000, 20000] }), cash: 40000 });
    expect(kinds(over)).toEqual(['trim']);
  });

  it('covers bills the accounts cannot pay first, and invests nothing at once meanwhile', () => {
    const p = plan({ cash: 10000, cards: [{ billed: rupees(18000) }] });
    expect(p.steps[0]).toMatchObject({ kind: 'overdue', owed: rupees(8000), monthly: rupees(8000) });
    expect(p.reserve).toBe(0);
    expect(p.steps.every((s) => s.now === 0)).toBe(true);
  });
});
