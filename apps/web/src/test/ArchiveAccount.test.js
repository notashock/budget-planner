import { describe, it, expect } from 'vitest';
import { moveMoneyFirstPrompt } from '../utils/archiveAccount.js';

const money = (minor) => `₹${Math.abs(minor) / 100}`;

describe('archiving an account', () => {
  it('goes ahead when the account is empty', () => {
    expect(moveMoneyFirstPrompt({ name: 'Old', currentBalance: 0 }, money)).toBeNull();
  });

  it('offers to move the money out first', () => {
    expect(moveMoneyFirstPrompt({ name: 'Old', currentBalance: 5050000 }, money)).toEqual({
      title: 'Move ₹50500 out first',
      message: 'Old still holds money. Move it to another account, then archive it.',
      confirmLabel: 'Move money',
      canMove: true
    });
  });

  it('asks to bring an overdrawn account back to zero', () => {
    expect(moveMoneyFirstPrompt({ name: 'Old', currentBalance: -2000 }, money)).toMatchObject({ title: 'Old is overdrawn by ₹20', canMove: false });
  });
});
