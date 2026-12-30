/**
 * Category model: learns one person's own categories from what they log.
 *
 * It is a naive Bayes text classifier. A description is split into words and
 * 3-letter pieces (so "biriyani" and "biryani" look alike); for each category
 * the model counts how often each piece was seen, and picks the category that
 * explains a new description best. Learning one more entry only adds to the
 * counts, so there is no separate training run: the model is rebuilt from the
 * user's entries in a few milliseconds, and an edited category corrects it.
 *
 * In order of trust:
 *   1. the same description before: the category it was given last;
 *   2. the counts, when the best category is clear enough for this person.
 * The word list below is only a starting point, worth less than one real entry.
 *
 * Nothing here is shared between users. Mirrors
 * apps/mobile/lib/engine/category_model.dart: both are checked against
 * test/fixtures/category_model.json.
 */

/** Built-in spending categories, in their usual order ('Other' is always offered too). */
export const DEFAULT_SPEND_CATEGORIES = ['Food', 'Travel', 'Shopping', 'Utilities', 'Entertainment', 'Health'];

/** Words that say what a spend was for, before the user has logged anything. */
export const CATEGORY_WORDS = {
  Food: 'grocery groceries swiggy zomato restaurant cafe coffee tea chai lunch dinner breakfast snack snacks milk vegetable vegetables fruit fruits bakery food pizza burger dominos mcdonald kfc blinkit zepto bigbasket instamart dmart meal water biryani dosa idli tiffin canteen dhaba juice lassi cake icecream sweets chicken',
  Travel: 'uber ola rapido metro bus train irctc flight cab taxi auto fuel petrol diesel parking toll fastag travel trip airport indigo railway redbus apsrtc tsrtc ksrtc platform',
  Shopping: 'amazon flipkart meesho myntra ajio shopping clothes shirt shoes soap detergent earphones charger cable battery electronics furniture stationery',
  Utilities: 'electricity power gas internet broadband wifi recharge mobile phone dth rent maintenance airtel jio bsnl vodafone bill subscription netflix spotify youtube charges fee tax',
  Entertainment: 'movie movies cinema cinemas pvr inox bookmyshow district concert game games show',
  Health: 'doctor hospital pharmacy medicine medicines medical clinic apollo dental dentist lab checkup gym health chemist physio insurance haircut salon'
};

/** The same for where income came from. Salary is left out: it is logged from its own schedule. */
export const INCOME_WORDS = {
  Freelance: 'freelance freelancing client project invoice gig consulting',
  Bonus: 'bonus incentive joining performance',
  Interest: 'interest fd deposit',
  Dividend: 'dividend dividends',
  Cashback: 'cashback reward rewards',
  Gift: 'gift gifted birthday wedding pocket',
  Rent: 'rent tenant',
  Sale: 'sold sale olx resale'
};

const HALF_LIFE_DAYS = 120;
const SEED_WEIGHT = 0.5; // each built-in word, against 1 for a real entry
const GRAM_WEIGHT = 0.2;
const SMOOTHING = 0.05;
/** A guess is shown when it is right at least this often for this person. */
const WANTED_ACCURACY = 0.65;
const START_CONFIDENCE = 0.5;
const CONFIDENCE_STEPS = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const MIN_CHECKS = 10;
/** Says nothing about what a spend was for, so it is never learned or suggested. */
const NO_LESSON = new Set(['', 'other', 'general', 'refund', 'transfer', 'held & lent', 'income', 'salary']);

const keyOf = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Words and their 3-letter pieces, each with its weight. Bare numbers are left out.
 * Joining words stay: for one person "paid to" can point to one category.
 */
export function categoryPieces(text) {
  const out = [];
  for (const word of keyOf(text).split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    out.push([word, 1]);
    const padded = `_${word}_`;
    for (let i = 0; i + 3 <= padded.length; i += 1) out.push([`#${padded.slice(i, i + 3)}`, GRAM_WEIGHT]);
  }
  return out;
}

function count(model, category, text, weight) {
  let c = model.categories.get(keyOf(category));
  if (!c) model.categories.set(keyOf(category), c = { name: category, entries: 0, total: 0, pieces: new Map() });
  c.entries += weight;
  for (const [piece, w] of categoryPieces(text)) {
    c.pieces.set(piece, (c.pieces.get(piece) || 0) + w * weight);
    c.total += w * weight;
    model.vocabulary.add(piece);
  }
  return c;
}

/** Best category by the counts alone: { category, confidence } or null when no piece is known. */
function classify(model, text) {
  const pieces = categoryPieces(text).filter(([p]) => model.vocabulary.has(p));
  if (pieces.length === 0) return null;
  const size = model.vocabulary.size;
  let entries = 0;
  model.categories.forEach((c) => { entries += c.entries; });
  // Long descriptions repeat themselves: scale the evidence so confidence stays honest
  const weight = pieces.reduce((n, [, w]) => n + w, 0);
  const scale = Math.min(1, 3 / weight);
  const scored = [...model.categories.values()].map((c) => {
    let score = Math.log((c.entries + 1) / (entries + model.categories.size));
    for (const [p, w] of pieces) {
      score += scale * w * Math.log(((c.pieces.get(p) || 0) + SMOOTHING) / (c.total + SMOOTHING * size));
    }
    return { category: c.name, score };
  });
  const top = scored.reduce((a, b) => (b.score > a.score ? b : a));
  const sum = scored.reduce((n, s) => n + Math.exp(s.score - top.score), 0);
  return { category: top.category, confidence: 1 / sum };
}

/** The lowest confidence at which this person's past guesses were right often enough. */
function confidenceNeeded(checks) {
  if (checks.length < MIN_CHECKS) return START_CONFIDENCE;
  for (const step of CONFIDENCE_STEPS) {
    const shown = checks.filter((c) => c.confidence >= step);
    if (shown.length < MIN_CHECKS / 2) break;
    if (shown.filter((c) => c.right).length / shown.length >= WANTED_ACCURACY) return step;
  }
  return CONFIDENCE_STEPS[CONFIDENCE_STEPS.length - 1];
}

/**
 * Learns one entry. Before learning it, the model is asked to guess it, and
 * whether it was right sets how sure it must be before it suggests anything.
 * @param {object} model - from trainCategoryModel; changed in place
 * @param {{ name: string, category: string, at?: string|number }} entry
 */
export function learnCategory(model, { name, category, at }) {
  const key = keyOf(name);
  if (!key || NO_LESSON.has(keyOf(category))) return model;
  if (!model.remembered.has(key)) {
    const guess = classify(model, name);
    if (guess) model.checks.push({ confidence: guess.confidence, right: keyOf(guess.category) === keyOf(category) });
    if (model.checks.length > 100) model.checks.shift();
    model.needed = confidenceNeeded(model.checks);
  }
  const when = typeof at === 'number' ? at : Date.parse(at || '');
  const ageDays = Number.isFinite(when) ? Math.max(0, (model.now - when) / 86400000) : 0;
  const learned = count(model, category, name, 0.5 ** (ageDays / HALF_LIFE_DAYS));
  model.remembered.set(key, learned.name);
  return model;
}

/**
 * A model of one user's categories.
 * @param {Array<{ name: string, category: string, at?: string|number }>} entries - oldest first
 * @param {{ now?: number, words?: object }} [options] - words to start from, CATEGORY_WORDS by default
 */
export function trainCategoryModel(entries = [], { now = Date.now(), words: starting = CATEGORY_WORDS } = {}) {
  const model = { now, categories: new Map(), vocabulary: new Set(), remembered: new Map(), checks: [], needed: START_CONFIDENCE };
  for (const [category, words] of Object.entries(starting)) {
    words.split(' ').forEach((word) => count(model, category, word, SEED_WEIGHT));
  }
  entries.forEach((entry) => learnCategory(model, entry));
  return model;
}

/**
 * The category to suggest for a description, or null when unsure.
 * @returns {{ category: string, confidence: number, from: 'remembered'|'learned' } | null}
 */
export function predictCategory(model, name) {
  const last = model.remembered.get(keyOf(name));
  if (last) return { category: last, confidence: 1, from: 'remembered' };
  const guess = classify(model, name);
  return guess && guess.confidence >= model.needed ? { ...guess, from: 'learned' } : null;
}
