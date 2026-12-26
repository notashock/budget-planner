import { describe, it, expect } from 'vitest';
import { formatChartTick, niceTicks } from '../components/chartGeometry.js';

describe('niceTicks', () => {
  it('never repeats a whole-rupee label when there is nothing to show', () => {
    expect(niceTicks(0, 100, 3)).toEqual([0, 100]);
  });

  it('picks round tick values that cover the data', () => {
    // ₹0 .. ₹17,940 -> ₹0, ₹5k, ₹10k, ₹15k, ₹20k
    expect(niceTicks(0, 1794000, 4)).toEqual([0, 500000, 1000000, 1500000, 2000000]);
    const ticks = niceTicks(-250000, 1210000, 4);
    expect(ticks[0]).toBeLessThanOrEqual(-250000);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(1210000);
    ticks.slice(1).forEach((v, i) => expect(v - ticks[i]).toBe(ticks[1] - ticks[0]));
  });
});

describe('formatChartTick (Y-axis label formatting)', () => {
  it('formats numbers under 10k as plain whole values with symbol (10, 100, 1000)', () => {
    // Input values are in minor units (paisa: 100 = 1 unit)
    expect(formatChartTick(0, '₹')).toBe('₹0');
    expect(formatChartTick(1000, '₹')).toBe('₹10');
    expect(formatChartTick(10000, '₹')).toBe('₹100');
    expect(formatChartTick(100000, '₹')).toBe('₹1,000');
    expect(formatChartTick(950000, '₹')).toBe('₹9,500');
  });

  it('formats thousands with "k" and lakhs with "L" (Indian system)', () => {
    expect(formatChartTick(1000000, '₹')).toBe('₹10k');
    expect(formatChartTick(5000000, '₹')).toBe('₹50k');
    expect(formatChartTick(10000000, '₹')).toBe('₹1L');
    expect(formatChartTick(15500000, '₹')).toBe('₹1.6L');
  });

  it('formats larger lakh values with "L" and crores with "Cr"', () => {
    expect(formatChartTick(100000000, '₹')).toBe('₹10L');
    expect(formatChartTick(250000000, '₹')).toBe('₹25L');
    expect(formatChartTick(1000000000, '₹')).toBe('₹1Cr');
    expect(formatChartTick(2550000000, '₹')).toBe('₹2.6Cr');
  });

  it('correctly handles negative values', () => {
    expect(formatChartTick(-2500000, '₹')).toBe('−₹25k');
    expect(formatChartTick(-50000, '₹')).toBe('−₹500');
  });
});
