import { trainCategoryModel, predictCategory } from '@budget/engine';
import { rememberedCategory } from './entryMemory.js';
import { learnedModel } from './categoryLearner.js';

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
