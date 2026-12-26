import { describe, it, expect } from 'vitest';
import { matchesSearch } from '../utils/searchText.js';

describe('matchesSearch', () => {
  const hit = (words, minor = 610250) => matchesSearch(words.split(' '), 'renamed shop food hdfc 24x7', minor);
  it('finds a payment by its amount, however it is typed', () => {
    ['6102', '6,102', '₹6,102.50', '61', 'shop 6102'].forEach((q) => expect(hit(q), q).toBe(true));
  });
  it('finds words, and nothing for another amount', () => {
    expect(hit('shop')).toBe(true);
    expect(hit('24x7')).toBe(true);
    ['102', '6103', '6102.6', 'cab', 'cab 6102', '₹'].forEach((q) => expect(hit(q), q).toBe(false));
  });
});
