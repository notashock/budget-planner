import { describe, it, expect } from 'vitest';
import { simulate, buildCashAllocation, formatPeriodLabel } from '../src/index.js';

describe('Salary-cycle, carryover, floor, and label regression scenarios', () => {
  it('cross-year cycle (Dec 30 -> Jan 29) formats as "Dec 2026 - Jan 2027" and simulates 31 days', () => {
    const cycle = { year: 2027, month: 1, startDate: '2026-12-30', endDate: '2027-01-29' };
    expect(formatPeriodLabel(cycle)).toBe('Dec 2026 - Jan 2027');

    const acc = { id: 'a1', type: 'bank', name: 'Salary', isPrimary: true, openingBalance: 500000, minimumBalance: 100000 };
    const sim = simulate(
      {
        openingBalance: 500000,
        incomeAmount: 0,
        safetyFloor: 200000,
        currentDay: 31, // 2026-12-31 -> day 2 of cycle
        scale: 100,
        accounts: { bankAccounts: [acc], wallets: [] },
        accountOpeningBalances: [{ accountId: 'a1', openingBalance: 500000 }],
        transfers: []
      },
      [],
      cycle,
      [],
      [],
      [],
      [acc]
    );

    expect(sim.daysInMonth).toBe(31);
    expect(sim.dailyBalances[0].date).toBe('2026-12-30');
    expect(sim.dailyBalances.at(-1).date).toBe('2027-01-29');
    expect(sim.currentDay).toBe(2);
    expect(sim.safeVelocity.daysLeft).toBe(30);
  });

  it('respects explicit cycle safetyFloor below sum of account minimums with held & card reserves', () => {
    const bankA = { id: 'b1', type: 'bank', name: 'Salary', isPrimary: true, openingBalance: 300000, minimumBalance: 200000 };
    const bankB = { id: 'b2', type: 'bank', name: 'Personal', isPrimary: false, openingBalance: 200000, minimumBalance: 100000 };
    const sim = simulate(
      {
        openingBalance: 500000,
        incomeAmount: 0,
        safetyFloor: 200000, // ₹2,000 < ₹3,000 sum of account minimums
        currentDay: 30,
        scale: 100,
        accounts: { bankAccounts: [bankA, bankB], wallets: [] },
        accountOpeningBalances: [
          { accountId: 'b1', openingBalance: 300000 },
          { accountId: 'b2', openingBalance: 200000 }
        ],
        transfers: [],
        heldOpeningBalance: 50000,
        creditCards: [{ id: 'c1', name: 'Card', openingOutstanding: 100000, openBill: { statementId: 'st1', remaining: 100000, dueDate: '2027-01-05' } }]
      },
      [],
      { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' },
      [],
      [],
      [],
      [bankA, bankB]
    );

    expect(sim.safetyFloor).toBe(200000);
    expect(sim.pastBreach).toBeNull();
    const alloc = buildCashAllocation({
      todayBalance: sim.todayBalance,
      committedUpcomingItems: sim.safeVelocity.committedUpcomingItems,
      safetyFloor: sim.safetyFloor,
      goalReserve: sim.safeVelocity.goalReserve,
      heldReserve: sim.safeVelocity.heldReserve,
      cardReserve: sim.safeVelocity.cardReserve,
      freeSurplus: sim.safeVelocity.freeSurplus
    });
    expect(alloc.shortfall).toBe(0);
    expect(alloc.held).toBe(50000);
    expect(alloc.cards).toBe(100000);
    expect(alloc.floorReserve).toBe(200000);
    expect(alloc.free).toBe(150000);
  });

  it('falls back to sum of account minimums when cycle safetyFloor is 0', () => {
    const bankA = { id: 'b1', type: 'bank', name: 'Salary', isPrimary: true, openingBalance: 400000, minimumBalance: 200000 };
    const bankB = { id: 'b2', type: 'bank', name: 'Personal', isPrimary: false, openingBalance: 100000, minimumBalance: 100000 };
    const sim = simulate(
      {
        openingBalance: 500000,
        incomeAmount: 0,
        safetyFloor: 0,
        currentDay: 1,
        scale: 100,
        accounts: { bankAccounts: [bankA, bankB], wallets: [] },
        accountOpeningBalances: [
          { accountId: 'b1', openingBalance: 400000 },
          { accountId: 'b2', openingBalance: 100000 }
        ],
        transfers: []
      },
      [],
      { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' },
      [],
      [],
      [],
      [bankA, bankB]
    );
    expect(sim.safetyFloor).toBe(300000);
  });

  it('does not double-count card-bill when a planned card-bill transaction already exists, and zeros cardReserve when superseded', () => {
    const bankA = { id: 'b1', type: 'bank', name: 'Salary', isPrimary: true, openingBalance: 1000000, minimumBalance: 0 };
    const card = {
      id: 'c1',
      name: 'Pixel',
      openingOutstanding: 200000,
      payFromAccountId: 'b1',
      openBill: { statementId: 'st1', remaining: 200000, dueDate: '2026-12-21' }
    };
    const plannedBillTx = {
      id: 'tx-bill',
      name: 'Pixel bill',
      status: 'planned',
      origin: 'planned',
      amount: 200000,
      date: '2026-12-10',
      plannedDate: '2026-12-10',
      plannedAmount: 200000,
      isIncome: false,
      accountId: 'b1',
      destinationAccountId: 'c1',
      note: 'card_statement:st1'
    };

    const sim = simulate(
      {
        openingBalance: 1000000,
        incomeAmount: 0,
        safetyFloor: 0,
        currentDay: 1,
        scale: 100,
        accounts: { bankAccounts: [bankA], wallets: [] },
        accountOpeningBalances: [{ accountId: 'b1', openingBalance: 1000000 }],
        transfers: [],
        creditCards: [card]
      },
      [],
      { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' },
      [plannedBillTx],
      [],
      [],
      [bankA]
    );
    // Only 1 bill outflow of 200000 (not 400000)
    expect(sim.endingBalance).toBe(800000);
    // The planned bill is owed on cards, not also an upcoming bill
    expect(sim.safeVelocity.cardReserve).toBe(200000);
    expect(sim.safeVelocity.committedUpcomingItems).toBe(0);
    expect(sim.safeVelocity.freeSurplus).toBe(800000);
    expect(sim.accounts.b1.safeVelocity).toMatchObject({ cardReserve: 200000, committedUpcomingItems: 0 });
    // Paying the planned bill clears the card in the simulation
    expect(sim.cards[0].endingOutstanding).toBe(0);

    // Swipes beyond the billed amount are unbilled, not set aside
    const partial = simulate(
      {
        openingBalance: 1000000, incomeAmount: 0, safetyFloor: 0, currentDay: 1, scale: 100,
        accounts: { bankAccounts: [bankA], wallets: [] },
        accountOpeningBalances: [{ accountId: 'b1', openingBalance: 1000000 }],
        transfers: [],
        creditCards: [{ ...card, openingOutstanding: 250000 }]
      },
      [],
      { year: 2026, month: 12, startDate: '2026-11-30', endDate: '2026-12-29' },
      [plannedBillTx], [], [], [bankA]
    );
    expect(partial.safeVelocity.cardReserve).toBe(200000);
    expect(partial.safeVelocity.freeSurplus).toBe(800000);
    expect(partial.cardUnbilled).toBe(50000);

    const supersededSim = simulate(
      {
        openingBalance: 1000000,
        incomeAmount: 0,
        safetyFloor: 0,
        currentDay: null,
        scale: 100,
        accounts: { bankAccounts: [bankA], wallets: [] },
        accountOpeningBalances: [{ accountId: 'b1', openingBalance: 1000000 }],
        transfers: [],
        creditCards: [{ ...card, superseded: true, openBill: null }]
      },
      [],
      { year: 2026, month: 11, startDate: '2026-11-01', endDate: '2026-11-29' },
      [],
      [],
      [],
      [bankA]
    );
    expect(supersededSim.safeVelocity.cardReserve).toBe(0);
  });
});
