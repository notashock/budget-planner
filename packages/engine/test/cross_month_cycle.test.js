import { describe, it, expect } from 'vitest';
import { getUpcomingOutflows, simulate } from '../src/index.js';

// A salary cycle 26 Nov - 25 Dec, named December (the month it mostly covers).
// Days are counted from the cycle's start, not by December's calendar.
const acc = { id: 'a1', type: 'bank', name: 'HDFC', isPrimary: true };
const cycle = { year: 2026, month: 12, startDate: '2026-11-26', endDate: '2026-12-25' };
const rent = {
  id: 'r1', name: 'Rent', amount: 3000000, date: '2026-12-05', plannedDate: '2026-12-05',
  plannedAmount: 3000000, status: 'planned', origin: 'planned', accountId: 'a1'
};
const run = (currentDay, month = cycle) => simulate({
  openingBalance: 13000000, incomeAmount: 0, safetyFloor: 0,
  currentDay, scale: 100,
  accounts: { bankAccounts: [acc], wallets: [] },
  accountOpeningBalances: [{ accountId: 'a1', openingBalance: 13000000 }], transfers: []
}, [], month, [rent], [], [], [acc]);

describe('a salary cycle that crosses into the next month', () => {
  it('on its first day (26 Nov) has 30 days left and counts the 5 Dec rent as still to come', () => {
    const sim = run(26);
    expect(sim.daysInMonth).toBe(30);
    expect(sim.dailyBalances[0].date).toBe('2026-11-26');
    expect(sim.dailyBalances.at(-1).date).toBe('2026-12-25');
    expect(sim.currentDay).toBe(1);
    expect(sim.safeVelocity.daysLeft).toBe(30);
    expect(sim.safeVelocity.committedUpcomingItems).toBe(3000000);
    expect(sim.events.find((e) => e.transactionId === 'r1').date).toBe('2026-12-05');
  });

  it('on 5 Dec has 21 days left', () => {
    const sim = run(5);
    expect(sim.currentDay).toBe(10);
    expect(sim.safeVelocity.daysLeft).toBe(21);
  });

  it('a plan carried over from the cycle before is overdue from the first day, and still counted once', () => {
    const dentist = { ...rent, id: 'd1', name: 'Dentist', amount: 120000, plannedAmount: 120000, date: '2026-11-10', plannedDate: '2026-11-10', day: 10 };
    for (const [today, iso] of [[26, '2026-11-26'], [5, '2026-12-05']]) {
      const sim = simulate({
        openingBalance: 13000000, incomeAmount: 0, safetyFloor: 0, currentDay: today, scale: 100,
        accounts: { bankAccounts: [acc], wallets: [] },
        accountOpeningBalances: [{ accountId: 'a1', openingBalance: 13000000 }], transfers: []
      }, [], cycle, [dentist], [], [], [acc]);
      const due = getUpcomingOutflows(sim.events, iso);
      expect(due.items.map((i) => [i.name, i.isOverdue, i.dueDate])).toEqual([['Dentist', true, '2026-11-10']]);
      expect(sim.safeVelocity.committedUpcomingItems).toBe(120000);
      expect(sim.dailyBalances.at(-1).balance ?? sim.dailyBalances.at(-1).closingBalance).toBe(12880000);
    }
  });

  it('a month that does not cross into the next is counted by its calendar, as before', () => {
    const sim = run(26, { year: 2026, month: 11, startDate: '2026-11-01', endDate: '2026-11-30' });
    expect(sim.daysInMonth).toBe(30);
    expect(sim.currentDay).toBe(26);
    expect(sim.safeVelocity.daysLeft).toBe(5);
  });

  it('respects cycle-scoped safetyFloor even when lower than account minimums, with no pastBreach carried', () => {
    const bankA = { id: 'b1', type: 'bank', name: 'Bank A', isPrimary: true, openingBalance: 250000, minimumBalance: 200000 };
    const bankB = { id: 'b2', type: 'bank', name: 'Bank B', isPrimary: false, openingBalance: 100000, minimumBalance: 100000 };
    const sim = simulate({
      openingBalance: 350000,
      incomeAmount: 0,
      safetyFloor: 200000, // ₹2,000 cycle floor < ₹3,000 sum of account minimums
      currentDay: 30,
      scale: 100,
      accounts: { bankAccounts: [bankA, bankB], wallets: [] },
      accountOpeningBalances: [
        { accountId: 'b1', openingBalance: 250000 },
        { accountId: 'b2', openingBalance: 100000 }
      ],
      transfers: []
    }, [], { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' }, [], [], [], [bankA, bankB]);

    expect(sim.safetyFloor).toBe(200000);
    expect(sim.floorBreached).toBe(false);
    expect(sim.pastBreach).toBeNull();
  });
});
