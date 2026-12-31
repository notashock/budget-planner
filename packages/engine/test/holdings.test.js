import { describe, it, expect } from 'vitest';
import { getLoggedInvestments, isInvestment, measureHolding, splitSale } from '../src/index.js';

const at = (n) => new Date(Date.UTC(2026, 0, n));
const entry = (holdingRole, amount, day, over) => ({ holdingRole, amount, holdingAt: at(day), ...over });

describe('measureHolding', () => {
  it('adds what was put in after the value was typed, and takes off what came out', () => {
    const holding = { value: 1200, valueSetAt: at(5), cost: 0 };
    const entries = [entry('buy', 1000, 1), entry('buy', 300, 6), entry('back', -500, 7), entry('gain', 100, 7), entry('payout', 40, 8)];
    expect(measureHolding(holding, entries)).toEqual({ value: 900, putIn: 1300, inIt: 800, gotBack: 600, paid: 40, gain: 240, isClosed: false });
  });
  it('counts every entry when no value was typed, but not one the typed value had', () => {
    expect(measureHolding({ value: 0, cost: 0 }, [entry('buy', 10, 1), entry('buy', 5, 9)]).value).toBe(15);
    expect(measureHolding({ value: 0, cost: 0 }, [{ holdingRole: 'buy', amount: 10, holdingAt: null }])).toMatchObject({ value: 0, putIn: 10 });
  });
  it('tells no gain when the cost is not known', () => {
    expect(measureHolding({ value: 500, cost: null }, [])).toMatchObject({ value: 500, putIn: null, gain: null });
  });
  it('is closed only while the sale that ended it exists', () => {
    const sale = entry('back', -10, 3, { holdingMoveId: 'm' });
    expect(measureHolding({ value: 50, cost: 20, closedMoveId: 'm' }, [sale])).toMatchObject({ value: 0, gain: -10, isClosed: true });
    expect(measureHolding({ value: 50, cost: 20, closedMoveId: 'm' }, [])).toMatchObject({ value: 50, isClosed: false });
  });
});

describe('splitSale', () => {
  it.each([
    ['part, at a gain', { value: 1200, inIt: 1000 }, 600, false, { back: 500, gain: 100 }],
    ['part, at a loss', { value: 800, inIt: 1000 }, 400, false, { back: 400, gain: 0 }],
    ['all, for more than it was worth', { value: 1200, inIt: 1000 }, 1500, true, { back: 1000, gain: 500 }],
    ['all, for less', { value: 1200, inIt: 1000 }, 900, true, { back: 900, gain: 0 }],
    ['worth nothing any more', { value: 0, inIt: 100 }, 40, false, { back: 40, gain: 0 }],
    ['cost unknown', { value: 1000, inIt: null }, 1500, true, { back: 1500, gain: 0 }]
  ])('%s', (_name, measured, amount, isAll, split) => {
    expect(splitSale(measured, amount, isAll)).toEqual(split);
  });
});

it('counts a linked entry only in its holding, and an asset as money moved, not spent', () => {
  const sip = { date: '2026-01-02', amount: 500, category: 'Investment', isIncome: false };
  expect(getLoggedInvestments([sip, { ...sip, holdingId: 'h' }])).toBe(500);
  expect(isInvestment({ category: 'Asset' })).toBe(true);
  expect(isInvestment({ category: 'Assessment fee' })).toBe(false);
});
