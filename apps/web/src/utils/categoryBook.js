/**
 * Learned categories: which spending categories this person actually uses.
 *
 * Every saved spend or plan counts as one use of its category. A use counts
 * less as it ages (half after 45 days), so the list follows what someone
 * spends on now, not two years ago. The built-in categories start with a
 * small score so a new user still sees them, and a category typed under
 * "Other" becomes a real category the first time it is saved. Names match
 * without regard to case or spacing ("rent", "Rent ", "RENT" are one).
 *
 * Uses come from two places: the transactions already loaded (so it works
 * across devices) and a small list kept in this browser (so a new category
 * shows at once, before the data reloads).
 *
 * Mirrors apps/mobile/lib/engine/category_book.dart.
 */
export const OTHER = 'Other';
export const TOP_COUNT = 4;
const HALF_LIFE_DAYS = 45;
const DEFAULT_SEED = 0.25;
const KEY = 'bp.categoryUses.v1';
const MAX_LOCAL = 300;
const DAY = 24 * 60 * 60 * 1000;

/** Case- and space-insensitive key for a category name; '' for none. */
export function categoryKey(name) {
  return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * A typed name made tidy: spaces collapsed, and all-lower or all-upper
 * words given a capital ("pet care" -> "Pet Care"). Mixed case is kept as typed.
 */
export function tidyCategory(name) {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|\s)(\S)/g, (_m, sp, c) => sp + c.toUpperCase());
}

/**
 * Rank categories. uses: [{ name, at }] (at: ms or ISO date). defaults: built-in
 * names in their usual order. Returns { top, rest, names } where names maps a
 * key to the display name to use (the most recent spelling wins).
 */
export function rankCategories({ uses = [], defaults = [], now = Date.now(), top = TOP_COUNT } = {}) {
  const score = new Map();
  const names = new Map();
  const order = new Map();
  defaults.forEach((d, i) => {
    const k = categoryKey(d);
    if (!k || k === categoryKey(OTHER)) return;
    score.set(k, DEFAULT_SEED - i * 0.001);
    names.set(k, d);
    order.set(k, i);
  });
  const latest = new Map();
  for (const u of uses) {
    const k = categoryKey(u?.name);
    if (!k || k === categoryKey(OTHER)) continue;
    const at = typeof u.at === 'number' ? u.at : Date.parse(u.at || '') || now;
    const ageDays = Math.max(0, (now - at) / DAY);
    score.set(k, (score.get(k) || 0) + Math.pow(0.5, ageDays / HALF_LIFE_DAYS));
    if (!latest.has(k) || at >= latest.get(k)) {
      latest.set(k, at);
      // Built-in names keep their spelling; learned ones take the latest tidy spelling
      if (!order.has(k)) names.set(k, tidyCategory(u.name));
    }
  }
  const ranked = [...score.keys()].sort((a, b) =>
    score.get(b) - score.get(a) ||
    (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) ||
    a.localeCompare(b)
  );
  const display = ranked.map((k) => names.get(k));
  return { top: display.slice(0, top), rest: display.slice(top), names };
}

/** The display name already in use for a typed name, or the tidy typed name. */
export function resolveCategory(typed, known = []) {
  const k = categoryKey(typed);
  if (!k) return '';
  return known.find((n) => categoryKey(n) === k) || tidyCategory(typed);
}

// Money between own accounts isn't spending, so its category isn't offered
const isOwnTransfer = (t) => Boolean(t?.isTransfer || t?.origin === 'transfer' || t?.transferId || t?.destinationAccountId);

/** Spends (or incomes) in the loaded transactions, as uses. */
export function usesFromTransactions(transactions = [], kind = 'expense') {
  return transactions
    .filter((t) => (t?.type || 'expense') === kind && Boolean(t?.isIncome) === (kind === 'income') && !isOwnTransfer(t) && !t.holdingId && (t?.category || t?.tag))
    .map((t) => ({ name: t.category || t.tag, at: t.date || t.createdAt }));
}

function readLocal() {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Uses kept in this browser for a kind ('spend' | 'income'). */
export function localCategoryUses(kind = 'spend') {
  const list = readLocal()[kind];
  return Array.isArray(list) ? list : [];
}

/** Count one use of a category (call when an entry is saved). */
export function rememberCategoryUse(kind, name, now = Date.now()) {
  const tidy = tidyCategory(name);
  if (!tidy || categoryKey(tidy) === categoryKey(OTHER)) return;
  try {
    const all = readLocal();
    const list = [...(Array.isArray(all[kind]) ? all[kind] : []), { name: tidy, at: now }];
    all[kind] = list.slice(-MAX_LOCAL);
    window.localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable: the transactions still teach the ranking
  }
}

// ---- Tap-to-cycle controls: start on the option this person picks most ----
const CHOICE_KEY = 'bp.choiceUses.v1';

/** Most-used value for a control, or the fallback. options: values allowed. */
export function favouriteChoice(control, options, fallback) {
  try {
    const counts = JSON.parse(window.localStorage.getItem(CHOICE_KEY) || '{}')?.[control] || {};
    let best = fallback;
    let bestN = 0;
    for (const v of options) {
      const n = counts[String(v)] || 0;
      if (n > bestN) {
        best = v;
        bestN = n;
      }
    }
    return best;
  } catch {
    return fallback;
  }
}

/** Count one use of a control's value (call when an entry is saved). */
export function rememberChoice(control, value) {
  try {
    const all = JSON.parse(window.localStorage.getItem(CHOICE_KEY) || '{}') || {};
    const counts = { ...(all[control] || {}) };
    counts[String(value)] = (counts[String(value)] || 0) + 1;
    all[control] = counts;
    window.localStorage.setItem(CHOICE_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable: controls start on their usual option
  }
}
