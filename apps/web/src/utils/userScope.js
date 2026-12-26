/**
 * What this browser keeps for the signed-in user, and only for them.
 *
 * Saved plan simulations carry balances and credit cards, so they are stored
 * with the id of the user they belong to and read back only for that user.
 * Everything a user typed or picked (remembered accounts, categories, choices)
 * is forgotten on sign-out, so the next person on this browser starts clean.
 */
import { forgetCategoryModel } from './categoryLearner.js';

const SIMULATION_KEY = 'budget_cached_simulation';
const ACCOUNT_SIMULATIONS_KEY = 'budget_cached_acc_simulations';

// Remembered per browser by entryMemory.js and categoryBook.js
const TYPED_BY_USER_KEYS = ['bp.entryMemory.v1', 'bp.categoryUses.v1', 'bp.choiceUses.v1'];

function storage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readOwned(key, userId) {
  const store = storage();
  if (!store || !userId) return null;
  try {
    const parsed = JSON.parse(store.getItem(key) || 'null');
    // Older versions saved the bare value with no owner: never trust it
    if (!parsed || typeof parsed !== 'object' || parsed.userId !== userId) return null;
    return parsed.data ?? null;
  } catch {
    return null;
  }
}

function writeOwned(key, userId, data) {
  const store = storage();
  if (!store || !userId) return;
  try {
    store.setItem(key, JSON.stringify({ userId, data }));
  } catch {
    // Storage full or blocked: the cache is a convenience only
  }
}

export const readCachedSimulation = (userId) => readOwned(SIMULATION_KEY, userId);
export const writeCachedSimulation = (userId, simulation) => writeOwned(SIMULATION_KEY, userId, simulation);
export const readCachedAccountSimulations = (userId) => readOwned(ACCOUNT_SIMULATIONS_KEY, userId);
export const writeCachedAccountSimulations = (userId, sims) => writeOwned(ACCOUNT_SIMULATIONS_KEY, userId, sims);

/** Forgets everything this browser kept for the user who is signing out. */
export function clearUserScopedStorage() {
  forgetCategoryModel();
  const store = storage();
  if (store) {
    for (const key of [SIMULATION_KEY, ACCOUNT_SIMULATIONS_KEY, ...TYPED_BY_USER_KEYS]) {
      try {
        store.removeItem(key);
      } catch {
        // Blocked storage holds nothing to clear
      }
    }
  }
  try {
    window.sessionStorage.removeItem('budget_migration_dismissed');
  } catch {
    // Same
  }
}
