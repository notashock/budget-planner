import { trainCategoryModel, learnCategory } from '@budget/engine';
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
let loadedAt = 0;
let owner = 0; // raised on sign-out, so a late answer is never kept for the next user

export const learnedModel = () => model;

/** The labelled spends as category uses for rankCategories, or null when there are none. */
export const learnedUses = () => (entries?.length ? entries.map((e) => ({ name: e.category, at: e.at })) : null);

/** Loads the user's labelled spends and rebuilds the model, at most every few minutes. */
export async function refreshCategoryModel(now = Date.now()) {
  if (model && now - loadedAt < FRESH_MS) return;
  const asked = owner;
  try {
    const res = await api.getCategoryEntries();
    if (asked !== owner || !Array.isArray(res?.entries)) return;
    entries = res.entries;
    model = trainCategoryModel(entries);
    loadedAt = now;
  } catch {
    // Suggestions are a convenience: the form works without them
  }
}

/** A spend was saved with this category: the next suggestion already knows it. */
export function teachCategory(name, category) {
  if (!model || !String(name || '').trim()) return;
  const entry = { name, category, at: new Date().toISOString() };
  entries.push(entry);
  learnCategory(model, entry);
}

/** Forgets the model on sign-out. */
export function forgetCategoryModel() {
  owner += 1;
  entries = null;
  model = null;
  loadedAt = 0;
}
