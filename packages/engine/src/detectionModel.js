/**
 * Detection model: learns how one person logs their bank alerts.
 *
 * A bank SMS or email comes in as a detection (amount, bank, account digits,
 * payee, time). The Detected card preselects how to log it: which account,
 * spend or transfer (income or refund for a credit), and the other account of
 * a transfer. This model makes those preselections from the person's own past
 * answers, and learns from every answer they give, most of all from the ones
 * where they changed what was preselected.
 *
 * Each choice ("head") is a naive Bayes classifier over the alert's features:
 * bank, account digits, card or account, payee words and 3-letter pieces,
 * amount size, time of day, and the transfer hints the parser found. Training
 * replays the answers oldest first: before learning an answer the model guesses
 * it, as the card would have, and an answer that differs from that guess (a
 * changed preselection) counts double. The guesses also set how sure each head
 * must be before it preselects anything for this person.
 *
 * In order of trust, per head:
 *   1. the same alert before (same bank and digits for the account, same payee
 *      for the rest): the answer given last time;
 *   2. the counts, when the best answer is clear enough for this person.
 *
 * Nothing here is shared between users. No weights are stored: the model is
 * rebuilt from the person's answers each time, in a few milliseconds.
 */

const HALF_LIFE_DAYS = 90;
const CHANGED_WEIGHT = 2;
const GRAM_WEIGHT = 0.2;
const SMOOTHING = 0.05;
const WANTED_ACCURACY = 0.7;
const START_CONFIDENCE = 0.6;
const CONFIDENCE_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9];
const MIN_CHECKS = 8;
const MAX_CHECKS = 100;
const IST_OFFSET_MS = 330 * 60_000;

/** How a detection can be logged, by its direction. */
export const DETECTION_KINDS = { debit: ['spend', 'transfer'], credit: ['income', 'refund', 'transfer'] };

const keyOf = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

function payeePieces(text) {
  const out = [];
  for (const word of keyOf(text).split(/[^\p{L}\p{M}\p{N}]+/u)) {
    if (word.length < 2 || /^\d+$/.test(word)) continue;
    out.push([`p:${word}`, 1]);
    const padded = `_${word}_`;
    for (let i = 0; i + 3 <= padded.length; i += 1) out.push([`g:${padded.slice(i, i + 3)}`, GRAM_WEIGHT]);
  }
  return out;
}

/** The alert's features, each with its weight. */
export function detectionFeatures(d) {
  const out = [[`dir:${d.direction}`, 1]];
  if (d.bankCode) out.push([`bank:${d.bankCode}`, 1]);
  if (d.bankCode || d.last4) out.push([`acct:${d.bankCode || ''}:${d.last4 || ''}`, 1]);
  if (d.instrument) out.push([`inst:${d.instrument}`, 1]);
  if (d.isTransfer) out.push(['hint:transfer', 1]);
  if (d.isReversal) out.push(['hint:reversal', 1]);
  if (d.otherLast4) out.push([`other:${d.otherLast4}`, 1]);
  const amount = Number(d.amount) || 0;
  if (amount > 0) out.push([`amt:${Math.round(Math.log2(amount / 100 + 1))}`, 0.5]);
  const at = d.receivedAt ? new Date(d.receivedAt).getTime() : NaN;
  if (Number.isFinite(at)) out.push([`hour:${Math.floor(new Date(at + IST_OFFSET_MS).getUTCHours() / 4)}`, 0.5]);
  out.push(...payeePieces(d.counterparty));
  return out;
}

/** The exact-match key a head remembers answers by. */
const REMEMBER = {
  account: (d) => (d.last4 ? `${d.bankCode || ''}:${d.last4}:${d.instrument || ''}` : null),
  kind: (d) => (keyOf(d.counterparty) ? `${d.direction}:${keyOf(d.counterparty)}` : null),
  other: (d) => (keyOf(d.counterparty) || d.otherLast4 ? `${d.direction}:${keyOf(d.counterparty)}:${d.otherLast4 || ''}` : null)
};

function newHead() {
  return { labels: new Map(), vocabulary: new Set(), remembered: new Map(), checks: [], needed: START_CONFIDENCE };
}

function addCounts(head, label, features, weight) {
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
function classify(head, features, allowed) {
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

function confidenceNeeded(checks) {
  if (checks.length < MIN_CHECKS) return START_CONFIDENCE;
  for (const step of CONFIDENCE_STEPS) {
    const shown = checks.filter((c) => c.confidence >= step);
    if (shown.length < MIN_CHECKS / 2) break;
    if (shown.filter((c) => c.right).length / shown.length >= WANTED_ACCURACY) return step;
  }
  return CONFIDENCE_STEPS[CONFIDENCE_STEPS.length - 1];
}

/** What the card would have preselected for `d` on this head. */
function guess(head, name, d, features, allowed) {
  const key = REMEMBER[name](d);
  const last = key ? head.remembered.get(key) : undefined;
  if (last !== undefined && (!allowed || allowed.includes(last))) return { label: last, confidence: 1, from: 'remembered' };
  // With one kind of answer seen, every payee would look like it: wait for a second
  if (name === 'kind' && [...head.labels.keys()].filter((l) => allowed.includes(l)).length < 2) return null;
  const best = classify(head, features, allowed);
  if (!best || best.confidence < head.needed) return null;
  return { ...best, from: 'learned' };
}

function learnHead(model, name, d, features, label, ageWeight) {
  const head = model.heads[name];
  const allowed = name === 'kind' ? DETECTION_KINDS[d.direction] : undefined;
  const before = guess(head, name, d, features, allowed);
  const raw = classify(head, features, allowed);
  if (raw) {
    head.checks.push({ confidence: raw.confidence, right: raw.label === label });
    if (head.checks.length > MAX_CHECKS) head.checks.shift();
    head.needed = confidenceNeeded(head.checks);
  }
  // The person changed what the card would have preselected: that answer counts double
  const changed = Boolean(before && before.label !== label);
  if (changed) model.changes += 1;
  addCounts(head, label, features, ageWeight * (changed ? CHANGED_WEIGHT : 1));
  const key = REMEMBER[name](d);
  if (key) head.remembered.set(key, label);
}

/**
 * Learns one answer: the detection and how it was logged.
 * @param {object} model - from trainDetectionModel; changed in place
 * @param {object} d - detection (direction, amount, bankCode, last4, instrument, counterparty, receivedAt, ...)
 * @param {{ kind: string, accountId?: string|null, otherAccountId?: string|null, at?: string|number }} answer
 */
export function learnDetection(model, d, answer) {
  if (!DETECTION_KINDS[d.direction]?.includes(answer.kind)) return model;
  const features = detectionFeatures(d);
  const when = typeof answer.at === 'number' ? answer.at : Date.parse(answer.at || d.receivedAt || '');
  const ageDays = Number.isFinite(when) ? Math.max(0, (model.now - when) / 86400000) : 0;
  const ageWeight = 0.5 ** (ageDays / HALF_LIFE_DAYS);
  learnHead(model, 'kind', d, features, answer.kind, ageWeight);
  if (answer.accountId) learnHead(model, 'account', d, features, answer.accountId, ageWeight);
  if (answer.kind === 'transfer' && answer.otherAccountId) learnHead(model, 'other', d, features, answer.otherAccountId, ageWeight);
  model.answers += 1;
  return model;
}

/**
 * A model of how one user logs their detections.
 * @param {Array<{ detection: object, answer: object }>} history - oldest first
 * @param {{ now?: number }} [options]
 */
export function trainDetectionModel(history = [], { now = Date.now() } = {}) {
  const model = { now, answers: 0, changes: 0, heads: { kind: newHead(), account: newHead(), other: newHead() } };
  history.forEach(({ detection, answer }) => learnDetection(model, detection, answer));
  return model;
}

/**
 * Preselections for a new detection. Each is null when the model is unsure.
 * @param {object} model
 * @param {object} d
 * @param {{ accounts?: string[] }} [options] - ids that can still be picked (archived ones left out)
 * @returns {{ kind: object|null, account: object|null, other: object|null }}
 */
export function predictDetection(model, d, { accounts } = {}) {
  if (!model) return { kind: null, account: null, other: null };
  const features = detectionFeatures(d);
  const kind = guess(model.heads.kind, 'kind', d, features, DETECTION_KINDS[d.direction] || []);
  // An account is only guessed for a bank the person has logged from before
  const knownBank = d.bankCode && model.heads.account.vocabulary.has(`bank:${d.bankCode}`);
  const account = knownBank || model.heads.account.remembered.has(REMEMBER.account(d)) ? guess(model.heads.account, 'account', d, features, accounts) : null;
  const otherAllowed = accounts && account ? accounts.filter((id) => id !== account.label) : accounts;
  const other = kind?.label === 'transfer' ? guess(model.heads.other, 'other', d, features, otherAllowed) : null;
  return { kind, account, other };
}
