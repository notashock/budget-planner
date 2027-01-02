import { describe, it, expect } from 'vitest';
import { listPastCycles } from '../src/index.js';

const month = { id: 'm', year: 2026, month: 9, startDate: '2026-08-31', endDate: '2026-09-29', isSalaryCredited: true, incomeAmount: 5000, incomeCreditDate: '2026-08-31' };
const row = (date, amount, more = {}) => ({ monthId: 'm', date, amount, status: 'successful', origin: 'spot', accountId: 'bank', isIncome: false, ...more });
const last = (days) => days[days.length - 1];

describe('listPastCycles', () => {
  it('adds up what came in and went out of the accounts, day by day', () => {
    const [cycle] = listPastCycles([month], [
      row('2026-08-31', 6000, { origin: 'salary', isIncome: true }),
      row('2026-09-01', 300),
      row('2026-09-03', -100, { refundTargetTransactionId: 'x' }),
      row('2026-09-02', 900, { accountId: 'card' }),
      row('2026-09-02', 700, { origin: 'transfer', destinationAccountId: 'card' }),
      row('2026-09-02', 800, { origin: 'held_in', isIncome: true }),
      row('2026-09-02', 400, { status: 'planned' }),
      row('2026-09-30', 50)
    ], ['card']);
    expect(cycle.income).toHaveLength(30);
    expect(cycle.income[0]).toBe(6000);
    expect(last(cycle.income)).toBe(6000);
    expect(cycle.spent.slice(0, 4)).toEqual([0, 300, 300, 200]);
    expect(last(cycle.spent)).toBe(250);
  });

  it('counts a salary kept only on the cycle', () => {
    expect(last(listPastCycles([month], [row('2026-09-01', 300)])[0].income)).toBe(5000);
  });

  it('leaves out a cycle with nothing logged, or logged from its middle', () => {
    expect(listPastCycles([month], [])).toEqual([]);
    expect(listPastCycles([month], [row('2026-09-15', 300)])).toEqual([]);
  });
});
