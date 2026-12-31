import { describe, it, expect } from 'vitest';
import { growMinimumBalance, splitSavings } from '../src/index.js';

describe('growMinimumBalance', () => {
  it('raises by what is left above it, less a gap of a tenth and at least 500', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000 })).toEqual({ raise: 420000, minimumBalance: 1420000 });
    expect(growMinimumBalance({ current: 1000000, closing: 3000000 }).raise).toBe(1800000);
    expect(growMinimumBalance({ current: 1000000, closing: 1050000 }).raise).toBe(0);
    expect(growMinimumBalance({ current: 0, closing: 250037 }).minimumBalance).toBe(200000);
  });

  it('leaves out promised money and never goes down', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000, owed: 380000 }).raise).toBe(40000);
    expect(growMinimumBalance({ current: 1000000, closing: 300000 })).toEqual({ raise: 0, minimumBalance: 1000000 });
  });
});

describe('splitSavings', () => {
  const hdfc = { id: 'h', name: 'HDFC', minimumBalance: 500000, balance: 2000000 };
  const icici = { id: 'i', name: 'ICICI', minimumBalance: 250000, balance: 300000 };
  const cash = { id: 'c', name: 'Cash', minimumBalance: 0, balance: 90000 };
  const amounts = (r) => [...r.accounts.map((a) => a.amount), r.rest];

  it('fills each account up to its own minimum, and what is over fits in any', () => {
    expect(splitSavings({ savings: 1420000, accounts: [hdfc, icici, cash] })).toEqual({
      accounts: [{ id: 'h', name: 'HDFC', amount: 500000, cap: 500000 }, { id: 'i', name: 'ICICI', amount: 250000, cap: 250000 }],
      rest: 670000
    });
  });

  it('shares savings too small for every minimum in proportion, and loses nothing to rounding', () => {
    expect(amounts(splitSavings({ savings: 300000, accounts: [hdfc, icici] }))).toEqual([200000, 100000, 0]);
    const odd = splitSavings({ savings: 100050, accounts: [hdfc, icici] });
    expect(odd.accounts.reduce((sum, a) => sum + a.amount, 0)).toBe(100050);
    expect(odd.rest).toBe(0);
  });

  it('never puts more in an account than it has', () => {
    expect(amounts(splitSavings({ savings: 750000, accounts: [{ ...hdfc, balance: 20000 }, { ...icici, balance: -5000 }] }))).toEqual([20000, 0, 730000]);
    expect(splitSavings({ savings: 0, accounts: [hdfc] }).accounts[0].amount).toBe(0);
    expect(splitSavings({ savings: 500000 })).toEqual({ accounts: [], rest: 500000 });
  });
});
