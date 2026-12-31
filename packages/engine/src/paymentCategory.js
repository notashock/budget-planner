/**
 * Payment category model: learns which category one person picks for which payment.
 *
 * The category model (categoryModel.js) knows words. This one knows payments: the payee
 * together with the amount, the bank account and the time. The same person can be tea
 * for ₹20 and rent for ₹8,000, and a payment whose payee was never seen can still look
 * like the ₹40 metro ride from the same account every morning.
 *
 * In order of trust:
 *   1. the payee is known: the answer from the most alike of their past payments, the
 *      latest counting most, so a changed category is followed at once;
 *   2. the bank named nobody, but this account paid this exact amount before: the same;
 *   3. otherwise the counts over every combination (amount, account, time, words, and
 *      pairs of them), when they are clear enough for this person. See `predictFromHabits`.
 *
 * Nothing here is shared between users, and nothing is stored: it is rebuilt from the
 * person's entries each time.
 */
import { addCounts, classify, confidenceNeeded, newHead, payeePieces } from './naiveBayes.js';

const HALF_LIFE_DAYS = 90;
const OLDER_ANSWER = 0.45; // each older answer against the one after it: the latest outweighs all before it
const OTHER_ACCOUNT = 0.7;
const OTHER_TIME = 0.8;
const PAIR_WEIGHT = 0.5;
const MIN_EXAMPLES = 15; // fewer entries than this say nothing about habits
const MAX_CHECKS = 100;
const IST_OFFSET_MS = 330 * 60_000;

const keyOf = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Four-hour block of the day in India, or null when the time isn't known. */
function timeBlock(at) {
  const ms = at ? new Date(at).getTime() : NaN;
  return Number.isFinite(ms) ? Math.floor(new Date(ms + IST_OFFSET_MS).getUTCHours() / 4) : null;
}

const sizeOf = (amount) => Math.log2((Number(amount) || 0) / 100 + 1);

/** How alike two payments to the same payee are, 0 to 1. */
function alike(a, b) {
  let score = Math.exp(-Math.abs(sizeOf(a.amount) - sizeOf(b.amount)));
  if (a.accountId && b.accountId && a.accountId !== b.accountId) score *= OTHER_ACCOUNT;
  const [ta, tb] = [timeBlock(a.paidAt), timeBlock(b.paidAt)];
  if (ta !== null && tb !== null && ta !== tb) score *= OTHER_TIME;
  return score;
}

/** The features of a payment: what is known about it, and the pairs that go together. */
function features(p) {
  const size = p.amount > 0 ? `amt:${Math.round(sizeOf(p.amount))}` : null;
  const account = p.accountId ? `own:${p.accountId}` : null;
  const block = timeBlock(p.paidAt);
  const time = block === null ? null : `hour:${block}`;
  const single = [size, account, time].filter(Boolean);
  const out = [...payeePieces(p.payee), ...single.map((f) => [f, PAIR_WEIGHT])];
  for (let i = 0; i < single.length; i += 1) {
    for (let j = i + 1; j < single.length; j += 1) out.push([`${single[i]}+${single[j]}`, PAIR_WEIGHT]);
  }
  return out;
}

/**
 * @typedef {{ payee: string, amount: number, accountId?: string|null, paidAt?: string|Date|null }} Payment
 * @param {Array<Payment & { label: string, at?: string|Date }>} examples - oldest answer first; label: the category picked
 * @param {{ now?: number }} [options]
 */
export function trainPaymentModel(examples = [], { now = Date.now() } = {}) {
  const model = { byPayee: new Map(), unnamed: new Map(), head: newHead(), examples: 0 };
  for (const e of examples) {
    if (!e.label) continue;
    const payee = keyOf(e.payee);
    const key = payee || (e.accountId ? `${e.accountId}|${e.amount}` : null);
    const memory = payee ? model.byPayee : model.unnamed;
    if (key) memory.set(key, [...(memory.get(key) || []), e]);

    const f = features(e);
    const guess = classify(model.head, f);
    if (guess) {
      model.head.checks.push({ confidence: guess.confidence, right: guess.label === e.label });
      if (model.head.checks.length > MAX_CHECKS) model.head.checks.shift();
      model.head.needed = confidenceNeeded(model.head.checks);
    }
    const when = e.at ? new Date(e.at).getTime() : NaN;
    const ageDays = Number.isFinite(when) ? Math.max(0, (now - when) / 86400000) : 0;
    addCounts(model.head, e.label, f, 0.5 ** (ageDays / HALF_LIFE_DAYS));
    model.examples += 1;
  }
  return model;
}

/** The label of the most alike past payment to the same payee (or of the same unnamed amount), or null. */
export function recallPayment(model, payment) {
  const payee = keyOf(payment.payee);
  const past = payee ? model.byPayee.get(payee) : model.unnamed.get(`${payment.accountId}|${payment.amount}`);
  if (!past) return null;
  const scores = new Map();
  let weight = 1;
  for (let i = past.length - 1; i >= 0 && weight > 1e-6; i -= 1) {
    scores.set(past[i].label, (scores.get(past[i].label) || 0) + weight * alike(payment, past[i]));
    weight *= OLDER_ANSWER;
  }
  return [...scores.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** What this person's habits say about a payment to someone new, or null when unsure. */
export function predictFromHabits(model, payment) {
  if (model.examples < MIN_EXAMPLES) return null;
  const best = classify(model.head, features(payment));
  return best && best.confidence >= model.head.needed ? { category: best.label, confidence: best.confidence } : null;
}
