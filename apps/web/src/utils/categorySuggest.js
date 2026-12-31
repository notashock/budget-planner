import { INCOME_WORDS, trainCategoryModel, predictCategory } from '@budget/engine';
import { rememberedCategory } from './entryMemory.js';
import { learnedIncomeModel, learnedModel } from './categoryLearner.js';

let wordsOnly = null;

/**
 * Category suggested for a spend or planned bill from its description, by the
 * user's own model (ADR 0095). Before that has loaded: what this browser
 * remembers for the same description, otherwise the built-in words. Returns
 * null when unsure (the form keeps its default).
 *
 * Mirrored in apps/mobile/lib/engine/category_suggest.dart.
 */
export function suggestCategory(description, { remembered = rememberedCategory, model = learnedModel() } = {}) {
  if (model) return predictCategory(model, description)?.category || null;
  wordsOnly ||= trainCategoryModel();
  return remembered(description) || predictCategory(wordsOnly, description)?.category || null;
}

let incomeWordsOnly = null;

/** The income source suggested for a description, the same way; null when unsure. */
export function suggestIncomeSource(description, { model = learnedIncomeModel() } = {}) {
  incomeWordsOnly ||= trainCategoryModel([], { words: INCOME_WORDS });
  return predictCategory(model || incomeWordsOnly, description)?.category || null;
}
