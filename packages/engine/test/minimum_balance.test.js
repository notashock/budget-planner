import { describe, it, expect } from 'vitest';
import { growMinimumBalance } from '../src/index.js';

describe('growMinimumBalance', () => {
  it('raises by whole thousands of what is left above it', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000 })).toEqual({ raise: 400000, minimumBalance: 1400000 });
    expect(growMinimumBalance({ current: 1000000, closing: 1099999 }).raise).toBe(0);
    expect(growMinimumBalance({ current: 1000000, closing: 1100000 }).raise).toBe(100000);
    expect(growMinimumBalance({ current: 0, closing: 250000 }).minimumBalance).toBe(200000);
  });

  it('leaves out promised money and never goes down', () => {
    expect(growMinimumBalance({ current: 1000000, closing: 1470000, owed: 380000 }).raise).toBe(0);
    expect(growMinimumBalance({ current: 1000000, closing: 300000 })).toEqual({ raise: 0, minimumBalance: 1000000 });
  });
});
