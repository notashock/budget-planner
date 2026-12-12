import { describe, it, expect, beforeEach } from 'vitest';
import {
  clearUserScopedStorage,
  readCachedSimulation,
  writeCachedSimulation,
  readCachedAccountSimulations,
  writeCachedAccountSimulations
} from '../utils/userScope.js';
import { rememberAccount, lastAccountFor } from '../utils/entryMemory.js';

// Reported from a phone test: after one user signed out and another signed in,
// the first user's cards were still shown. The browser kept the last user's
// saved simulation (balances and cards) and showed it to whoever signed in next.
describe('Per-user browser storage', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('reads a saved simulation back only for the user who saved it', () => {
    writeCachedSimulation('user-a', { cards: [{ id: 'card-of-a' }] });
    writeCachedAccountSimulations('user-a', { acc: { endingBalance: 1 } });

    expect(readCachedSimulation('user-a')).toEqual({ cards: [{ id: 'card-of-a' }] });
    expect(readCachedSimulation('user-b')).toBeNull();
    expect(readCachedAccountSimulations('user-b')).toBeNull();
    expect(readCachedSimulation(null)).toBeNull();
  });

  it('ignores a simulation saved by an older version with no owner', () => {
    localStorage.setItem('budget_cached_simulation', JSON.stringify({ cards: [{ id: 'card-of-someone' }] }));
    expect(readCachedSimulation('user-b')).toBeNull();
  });

  it('forgets saved simulations and remembered entries on sign-out', () => {
    writeCachedSimulation('user-a', { cards: [{ id: 'card-of-a' }] });
    rememberAccount('transaction', 'bank', 'account-of-a');
    localStorage.setItem('bp.categoryUses.v1', '{}');
    localStorage.setItem('bp.choiceUses.v1', '{}');
    localStorage.setItem('budget_theme', 'dark');
    sessionStorage.setItem('budget_migration_dismissed', '1');

    clearUserScopedStorage();

    expect(readCachedSimulation('user-a')).toBeNull();
    expect(lastAccountFor('transaction')).toBeNull();
    expect(localStorage.getItem('bp.categoryUses.v1')).toBeNull();
    expect(localStorage.getItem('bp.choiceUses.v1')).toBeNull();
    expect(sessionStorage.getItem('budget_migration_dismissed')).toBeNull();
    // A device preference, not user data
    expect(localStorage.getItem('budget_theme')).toBe('dark');
  });
});
