/**
 * The naive Bayes pieces the payment models share (detectionModel.js, paymentCategory.js):
 * counting features per label, picking the best label, and how sure to be before showing it.
 */

const GRAM_WEIGHT = 0.2;
const SMOOTHING = 0.05;
const WANTED_ACCURACY = 0.7;
const START_CONFIDENCE = 0.6;
const CONFIDENCE_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9];
const MIN_CHECKS = 8;

const keyOf = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** A payee's words and their 3-letter pieces, each with its weight. */
export function payeePieces(text) {
  const out = [];
  for (const word of keyOf(text).split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    out.push([`p:${word}`, 1]);
    const padded = `_${word}_`;
    for (let i = 0; i + 3 <= padded.length; i += 1) out.push([`g:${padded.slice(i, i + 3)}`, GRAM_WEIGHT]);
  }
  return out;
}

export function newHead() {
  return { labels: new Map(), vocabulary: new Set(), remembered: new Map(), checks: [], needed: START_CONFIDENCE };
}

export function addCounts(head, label, features, weight) {
  let c = head.labels.get(label);
  if (!c) head.labels.set(label, (c = { count: 0, total: 0, pieces: new Map() }));
  c.count += weight;
  for (const [f, w] of features) {
    c.pieces.set(f, (c.pieces.get(f) || 0) + w * weight);
    c.total += w * weight;
    head.vocabulary.add(f);
  }
}

/** Best label by the counts: { label, confidence } or null. `allowed` limits the labels. */
export function classify(head, features, allowed) {
  const labels = [...head.labels.entries()].filter(([l]) => !allowed || allowed.includes(l));
  if (!labels.length) return null;
  const known = features.filter(([f]) => head.vocabulary.has(f));
  if (!known.length) return null;
  const size = head.vocabulary.size;
  const all = labels.reduce((n, [, c]) => n + c.count, 0);
  const weight = known.reduce((n, [, w]) => n + w, 0);
  const scale = Math.min(1, 4 / weight);
  const scored = labels.map(([label, c]) => {
    let score = Math.log((c.count + 1) / (all + labels.length));
    for (const [f, w] of known) score += scale * w * Math.log(((c.pieces.get(f) || 0) + SMOOTHING) / (c.total + SMOOTHING * size));
    return { label, score };
  });
  const top = scored.reduce((a, b) => (b.score > a.score ? b : a));
  const sum = scored.reduce((n, s) => n + Math.exp(s.score - top.score), 0);
  return { label: top.label, confidence: 1 / sum };
}

/** The lowest confidence at which past guesses were right often enough for this person. */
export function confidenceNeeded(checks) {
  if (checks.length < MIN_CHECKS) return START_CONFIDENCE;
  for (const step of CONFIDENCE_STEPS) {
    const shown = checks.filter((c) => c.confidence >= step);
    if (shown.length < MIN_CHECKS / 2) break;
    if (shown.filter((c) => c.right).length / shown.length >= WANTED_ACCURACY) return step;
  }
  return CONFIDENCE_STEPS[CONFIDENCE_STEPS.length - 1];
}
