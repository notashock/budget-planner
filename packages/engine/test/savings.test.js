import { describe, it, expect } from 'vitest';
import { describeAccountSavings, describeSavings, getGoalMonthlyReserve, getSavingsReason, simulate, splitSavings } from '../src/index.js';

const rs = (n) => n * 100;
const sum = (list) => list.reduce((total, n) => total + n, 0);

describe('splitSavings', () => {
  const split = (total, ...spares) => [...splitSavings({ total: rs(total), accounts: spares.map((n, i) => ({ id: `${i}`, spare: rs(n) })) }).values()].map((n) => n / 100);

  it('saves the same percentage of what each account has left', () => {
    expect(split(10400, 3000, 10000)).toEqual([2400, 8000]); // 80%
    expect(split(6500, 3000, 10000)).toEqual([1500, 5000]); // 50%
  });

  it('saves all that is left when the savings need it, never more', () => {
    expect(split(13000, 3000, 10000)).toEqual([3000, 10000]);
    expect(split(13000, 800, -500, 0)).toEqual([800, 0, 0]);
    expect(split(13000)).toEqual([]);
  });

  it('loses nothing to rounding', () => {
    const odd = split(100.5, 2000, 2000, 2000);
    expect(sum(odd)).toBe(100.5);
  });
});

describe('describeSavings', () => {
  const goals = [
    { id: 'later', name: 'Trip', status: 'logged', targetAmount: rs(9000) },
    { id: 'dated', name: 'Phone', status: 'active', targetAmount: rs(8000), targetDate: '2027-04-10' },
    { id: 'done', name: 'Shoes', status: 'achieved', targetAmount: rs(2000) }
  ];
  const goalReserve = getGoalMonthlyReserve(goals, { year: 2027, month: 1 });
  const rows = (floor, need, left = need - floor) => describeSavings({ floorReserve: rs(floor), goalSavings: rs(2000), fund: { need: rs(need), left: rs(Math.max(0, left)) }, goals, goalReserve })
    .map((r) => [r.label, r.amount / 100, r.remaining / 100]);

  it('fills the emergency fund first, then the goals, soonest first', () => {
    expect(rows(13000, 60000)).toEqual([['Emergency fund', 13000, 47000], ['Phone', 2000, 6000], ['Trip', 0, 9000]]);
    expect(rows(13000, 10000)).toEqual([['Emergency fund', 10000, 0], ['Phone', 5000, 3000], ['Trip', 0, 9000]]);
    expect(rows(30000, 10000)).toEqual([['Emergency fund', 10000, 0], ['Phone', 8000, 0], ['Trip', 9000, 0], ['Other savings', 5000, 0]]);
  });

  it('names one thing at a time: the fund, then the goal with the highest priority, then nothing', () => {
    const ranked = [{ ...goals[1], priority: 1 }, { ...goals[0], priority: 0 }, goals[2]];
    const reason = (floor, need) => getSavingsReason(describeSavings({ floorReserve: rs(floor), fund: { need: rs(need), left: rs(Math.max(0, need - floor)) }, goals: ranked }));
    expect(reason(13000, 60000)).toEqual({ label: 'Emergency fund', remaining: rs(47000) });
    expect(reason(13000, 10000)).toEqual({ label: 'Trip', remaining: rs(6000) });
    expect(reason(20000, 10000)).toEqual({ label: 'Phone', remaining: rs(7000) });
    expect(reason(30000, 10000)).toBeNull();
    expect(getSavingsReason(null)).toBeNull();
  });

  it('says nothing until the fund can be sized', () => {
    expect(describeSavings({ floorReserve: rs(13000), goals, goalReserve })).toBeNull();
  });

  it('counts each amount in one account only, a goal in its own', () => {
    const all = describeSavings({ floorReserve: rs(13000), goalSavings: rs(2000), fund: { need: rs(10000), left: 0 }, goals, goalReserve });
    const by = describeAccountSavings(all, [
      { id: 'a', savings: rs(6000), ownGoals: [{ key: 'goal-dated', amount: rs(2000) }] },
      { id: 'b', savings: rs(9000), ownGoals: [] }
    ]);
    const amounts = (id) => by.get(id).map((r) => [r.label, r.amount / 100]);
    expect(amounts('a')).toEqual([['Emergency fund', 4000], ['Phone', 2000]]);
    expect(amounts('b')).toEqual([['Emergency fund', 6000], ['Phone', 3000]]);
  });
});

describe('simulate: savings on each account', () => {
  const run = (emergencyFund = null, goals = []) => simulate(
    { safetyFloor: rs(10400), currentDay: 5, incomeAmount: 0, emergencyFund, accounts: { bankAccounts: [
      { id: 'salary', name: 'Salary', openingBalance: rs(20000), isPrimary: true, minimumBalance: 0 },
      { id: 'other', name: 'Other', openingBalance: rs(25000), minimumBalance: 0 }
    ], wallets: [] } },
    [],
    { year: 2027, month: 1 },
    [['Rent', 17000, 'salary'], ['Fees', 15000, 'other']].map(([name, amount, id]) => ({
      id: name, name, status: 'planned', origin: 'planned', amount: rs(amount), plannedAmount: rs(amount), date: '2027-01-20', plannedDate: '2027-01-20', accountId: id, bankAccountId: id, accountType: 'bank'
    })),
    goals
  );

  it('saves 80% of the 3,000 and the 10,000 left, which adds up to the savings', () => {
    const { accounts, savings, safeVelocity, savingsFor } = run();
    expect([accounts.salary.savings, accounts.other.savings]).toEqual([rs(2400), rs(8000)]);
    expect([accounts.salary.safeVelocity.freeSurplus, accounts.other.safeVelocity.freeSurplus]).toEqual([rs(600), rs(2000)]);
    expect([savings, safeVelocity.freeSurplus, savingsFor]).toEqual([rs(10400), rs(2600), null]);
  });

  it('says what each account saves for, and what the fund still needs', () => {
    const { accounts, savingsFor } = run({ target: rs(60000), deposits: rs(5000), usualMonth: null, balance: rs(45000) });
    expect(savingsFor).toEqual([{ key: 'emergency', label: 'Emergency fund', amount: rs(10400), remaining: rs(44600) }]);
    expect(accounts.salary.savingsFor).toEqual([{ key: 'emergency', label: 'Emergency fund', amount: rs(2400), remaining: rs(44600) }]);
  });

  it('takes a payment planned on a card out of no account, so the accounts add up to the total', () => {
    const plan = (name, amount, accountId, accountType) => ({
      id: name, name, status: 'planned', origin: 'planned', amount: rs(amount), plannedAmount: rs(amount), date: '2027-01-20', plannedDate: '2027-01-20', accountId, bankAccountId: accountId, accountType
    });
    const { accounts, safeVelocity } = simulate(
      { safetyFloor: rs(13000), currentDay: 5, incomeAmount: 0, creditCards: [{ id: 'card', name: 'Card', type: 'credit_card', openingBalance: 0, payFromAccountId: 'salary' }], accounts: { bankAccounts: [
        { id: 'salary', name: 'Salary', openingBalance: rs(13000), isPrimary: true, minimumBalance: 0 },
        { id: 'other', name: 'Other', openingBalance: rs(12000), minimumBalance: 0 }
      ], wallets: [] } },
      [],
      { year: 2027, month: 1 },
      [plan('Rent', 8000, 'salary', 'bank'), plan('Subscription', 2400, 'card', 'credit_card')],
      []
    );
    expect(safeVelocity.committedUpcomingItems).toBe(rs(8000));
    expect(safeVelocity.freeSurplus).toBe(rs(4000));
    expect(accounts.salary.safeVelocity.freeSurplus + accounts.other.safeVelocity.freeSurplus).toBe(rs(4000));
  });

  it('tells what is planned on a card apart from what is owed on it, and who will pay it', () => {
    const plan = (name, amount, date) => ({
      id: name, name, status: 'planned', origin: 'planned', amount: rs(amount), plannedAmount: rs(amount), date, plannedDate: date, accountId: 'card', bankAccountId: 'card', accountType: 'credit_card'
    });
    const run = (currentDay) => simulate(
      { safetyFloor: 0, currentDay, incomeAmount: 0, creditCards: [{ id: 'card', name: 'Card', type: 'credit_card', openingOutstanding: rs(5000), payFromAccountId: 'other' }], accounts: { bankAccounts: [
        { id: 'salary', name: 'Salary', openingBalance: rs(13000), isPrimary: true, minimumBalance: 0 },
        { id: 'other', name: 'Other', openingBalance: rs(12000), minimumBalance: 0 }
      ], wallets: [] } },
      [],
      { year: 2027, month: 1 },
      [plan('Music', 100, '2027-01-20'), plan('Overdue', 300, '2027-01-02'), plan('Today', 200, '2027-01-05')],
      []
    );
    const sim = run(5);
    const [card] = sim.cards;
    expect([card.outstanding, card.unbilled, card.planned]).toEqual([rs(5000), rs(5000), rs(600)]);
    expect(card.plannedPayments.map((p) => [p.name, p.date, p.amount])).toEqual([['Overdue', '2027-01-02', rs(300)], ['Today', '2027-01-05', rs(200)], ['Music', '2027-01-20', rs(100)]]);
    expect([sim.cardPlanned, sim.safeVelocity.cardPlanned]).toEqual([rs(600), rs(600)]);
    expect([sim.accounts.salary.safeVelocity.cardPlanned, sim.accounts.other.safeVelocity.cardPlanned]).toEqual([0, rs(600)]);
    expect(run(null).cardPlanned).toBe(0); // a closed month has nothing to come
  });
});
