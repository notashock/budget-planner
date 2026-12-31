import { INCOME_WORDS, trainCategoryModel, learnCategory } from '@budget/engine';
import { api } from '../api.js';

/**
 * The signed-in user's category model (ADR 0095), kept in memory only.
 *
 * It is built from their own labelled spends when the entry sheet opens, and
 * every save teaches it at once. Until it has loaded, or without a connection,
 * suggestions fall back to what this browser remembers and the built-in words.
 */
const FRESH_MS = 5 * 60 * 1000;
let entries = null;
let model = null;
// The same for where income came from
let incomes = null;
let incomeModel = null;
let loadedAt = 0;
let owner = 0; // raised on sign-out, so a late answer is never kept for the next user

export const learnedModel = () => model;

/** The labelled spends as category uses for rankCategories, or null when there are none. */
export const learnedUses = () => (entries?.length ? entries.map((e) => ({ name: e.category, at: e.at })) : null);

export const learnedIncomeModel = () => incomeModel;

/** The logged incomes as source uses for rankCategories, or null when there are none. */
export const learnedIncomeUses = () => (incomes?.length ? incomes.map((e) => ({ name: e.category, at: e.at })) : null);

/** Loads the user's labelled spends and rebuilds the model, at most every few minutes. True when it did. */
export async function refreshCategoryModel(now = Date.now()) {
  if (model && now - loadedAt < FRESH_MS) return false;
  const asked = owner;
  try {
    const res = await api.getCategoryEntries();
    if (asked !== owner || !Array.isArray(res?.entries)) return false;
    entries = res.entries;
    model = trainCategoryModel(entries);
    incomes = Array.isArray(res.incomes) ? res.incomes : [];
    incomeModel = trainCategoryModel(incomes, { words: INCOME_WORDS });
    loadedAt = now;
    return true;
  } catch {
    // Suggestions are a convenience: the form works without them
    return false;
  }
}

/** A spend was saved with this category: the next suggestion already knows it. */
export function teachCategory(name, category) {
  if (!model || !String(name || '').trim()) return;
  const entry = { name, category, at: new Date().toISOString() };
  entries.push(entry);
  learnCategory(model, entry);
}

/** An income was saved with this source. */
export function teachIncome(name, category) {
  if (!incomeModel || !String(name || '').trim()) return;
  const entry = { name, category, at: new Date().toISOString() };
  incomes.push(entry);
  learnCategory(incomeModel, entry);
}

/** Forgets the model on sign-out. */
export function forgetCategoryModel() {
  owner += 1;
  entries = null;
  model = null;
  incomes = null;
  incomeModel = null;
  loadedAt = 0;
}
