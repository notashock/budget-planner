import { createRequire } from 'node:module';

// Bank alert parser (ADR 0078). The phone runs a Kotlin copy of these rules on SMS
// (apps/mobile/android/app/src/main/kotlin/com/budgetplanner/budget_mobile/capture/AlertParser.kt);
// the server runs this one on bank emails and uses redact() on every snippet.
// Both are checked against test/fixtures/capture_corpus.json: change a rule in both.

const require = createRequire(import.meta.url);
export const SENDERS = require('./senders.json');

const BY_HEADER = new Map();
for (const bank of SENDERS.banks) for (const h of bank.smsSenders) BY_HEADER.set(h, bank);

/** 'VM-HDFCBK-S' -> 'HDFCBK'. Personal numbers come back unchanged (all digits). */
export function normalizeSender(address) {
  return String(address || '').trim().toUpperCase().replace(/^[A-Z]{2}-/, '').replace(/-[A-Z]$/, '');
}

export function bankForSender(address) {
  return BY_HEADER.get(normalizeSender(address)) || null;
}

/** Bank whose domain (or a subdomain of it) sent this email address. */
export function bankForEmail(fromAddress) {
  const domain = String(fromAddress || '').toLowerCase().split('@').pop().replace(/>$/, '');
  return SENDERS.banks.find((b) => b.emailDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) || null;
}

const EXCLUDE = /\b(otp|one[- ]time password|verification code|pre-?approved|offer|eligible|apply now|will be (?:debited|deducted|charged)|is due|due (?:on|date|by)|minimum (?:amount )?due|has requested|collect request|requested money|statement (?:is|has been) generated|e-?mandate (?:registered|created))\b/i;
const FAILED = /\b(declined|failed|unsuccessful)\b/i;
const REVERSAL = /\b(revers\w*|refund\w*)\b/i;
const DEBIT = /\b(debited|spent|withdrawn|deducted|paid|sent|purchase|charged)\b/i;
const CREDIT = /\b(credited|received|deposited|refunded|reversed|added)\b/i;
// Card alerts that name no verb ("Txn Rs.500 On HDFC Bank Card 1234 At ..."): a debit, unless a credit word is there
const WEAK_DEBIT = /\b(txn|transaction|used|using)\b/i;
const CARD_WORD = /\bcard\b/i;

const MONEY = /(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/gi;
const FOREIGN = /\b(usd|eur|gbp|aed|sgd|aud|cad|jpy|chf)\s*([\d,]+(?:\.\d{1,2})?)/i;
const BALANCE = /(?:avl\.?\s*bal(?:ance)?|available\s+bal(?:ance)?|bal(?:ance)?)\s*(?:is|:|-)?\s*(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i;
const ACCOUNT = /\b(a\/c|ac|acct|account|[a-z]*card)\b(?:\s*(?:no\.?|number|ending(?:\s*(?:with|in))?))?[\s:]*[x*.]*\s*(\d{3,5})\b/i;
// XX1234, **1234, 4XXXXXXXXXXX1234, xxxx xxxx xxxx 1234 (Amex shows 5 digits; the last 4 are kept)
const MASKED = /\b\d{0,6}(?:[x*]{2,}[ -]?)+(\d{3,5})\b/i;
const ACCOUNT_ALL = new RegExp(ACCOUNT.source, 'gi');
const MASKED_ALL = new RegExp(MASKED.source, 'gi');
// Bank-to-bank rails and wording. Whether it was between the user's OWN accounts
// is decided on the server, which knows their accounts (detectionService).
const TRANSFER = /\b(neft|imps|rtgs|fund(?:s)? transfer|transferred|self[- ]?transfer|own a\/c|own account)\b/i;
const REFERENCE = /\b(?:upi\/[a-z0-9]{2,5}\/|upi\s*ref(?:erence)?(?:\s*no\.?)?|upi|ref(?:erence)?(?:\s*(?:no|number))?\.?|rrn|utr|txn\s*id)[\s.:#-]*([a-z0-9]{6,22})\b/i;
const COUNTERPARTY = /\b(?:to|at|towards|by|from|info:?)\s+(?:vpa\s+)?([a-z0-9@._&' -]{3,40}?)(?=\s+(?:on|ref|upi|via|avl|is|for|thru|using|at|by|to)\b|[.;,()]|\s*$)/i;
// "UPI/P2M/998877665501/CHAI POINT": the payee is the part after the reference
const UPI_PAYEE = /\bupi\/[a-z0-9]{2,5}\/\d{6,}\/([a-z0-9@._&' -]{2,40}?)(?=\s*[./]|\s+(?:on|ref|via|avl|bal)\b|\s*$)/i;
// ICICI cards: "on 25-Dec-26 on SWIGGY."
const CARD_PAYEE = /\bon\s+\d{1,2}-[a-z]{3}-\d{2,4}\s+on\s+([a-z0-9@._&' -]{2,40}?)(?=\s*[.,;]|\s+avl\b|\s*$)/i;
// "Not you? SMS BLOCK 2211 to 919951860002": the bank's footer names no payee
const FOOTER = /\b(?:not you|if not (?:you|u|done by you)|not done by you|sms block|to block|to dispute|call \d)/i;
const COUNTERPARTY_ALL = new RegExp(COUNTERPARTY.source, 'gi');
const NOT_A_PAYEE = /^(your|a\/c|ac|acct|account|[a-z]*card)\b|^[+\d]|\bac\s+[x*\d]/i;
const ISO_DATE = /\b(20\d{2})-(\d{2})-(\d{2})\b/;
const DATE = /\b(\d{1,2})(?:[-/ ]?([a-z]{3})[-/ ,]*|[-/ ](\d{1,2})[-/ ,]+)(\d{2,4})\b/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** '12,345.5' -> 1234550 (minor units), integer math only. */
export function toMinor(text) {
  const [whole, frac = ''] = String(text).replace(/,/g, '').split('.');
  if (!/^\d+$/.test(whole)) return null;
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

function istDate(date) {
  return new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function parseDate(text, fallback) {
  const iso = ISO_DATE.exec(text);
  const m = iso ? [null, iso[3], null, iso[2], iso[1]] : DATE.exec(text);
  if (m) {
    const day = Number(m[1]);
    const mon = m[2] ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : Number(m[3]);
    let year = Number(m[4]);
    if (year < 100) year += 2000;
    const iso = `${year}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00Z`);
    if (mon >= 1 && mon <= 12 && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  return istDate(fallback);
}

/** Last digits of a second account in the message ("from A/c XX1234 to A/c XX5678"). */
function otherAccountDigits(text, own) {
  const seen = [];
  for (const re of [ACCOUNT_ALL, MASKED_ALL]) {
    re.lastIndex = 0;
    for (let m; (m = re.exec(text));) {
      const digits = (re === ACCOUNT_ALL ? m[2] : m[1]).slice(-4);
      if (!seen.includes(digits)) seen.push(digits);
    }
  }
  return seen.find((d) => d !== own) || null;
}

/** The first "to/at/by/from X" that names someone, not the user's own account or card. */
function firstPayee(text) {
  COUNTERPARTY_ALL.lastIndex = 0;
  for (let m; (m = COUNTERPARTY_ALL.exec(text));) if (!NOT_A_PAYEE.test(m[1].trim())) return m;
  return null;
}

function firstIndex(re, text) {
  const m = re.exec(text);
  return m ? m.index : Infinity;
}

/** The first money amount that isn't a balance or a limit. */
function findAmount(text) {
  MONEY.lastIndex = 0;
  for (let m; (m = MONEY.exec(text));) {
    const before = text.slice(Math.max(0, m.index - 25), m.index).toLowerCase();
    if (/\b(bal|balance|limit|lmt)\b/.test(before)) continue;
    const minor = toMinor(m[1]);
    if (minor) return { amount: minor, currency: 'INR', span: [m.index, m.index + m[0].length] };
  }
  const f = FOREIGN.exec(text);
  if (f && toMinor(f[2])) return { amount: toMinor(f[2]), currency: f[1].toUpperCase(), span: [f.index, f.index + f[0].length] };
  return null;
}

/**
 * Reads a bank alert. Returns null when it isn't a completed debit or credit
 * (OTPs, offers, reminders, declined payments). The caller checks the sender.
 * @param {string} text
 * @param {{ receivedAt?: Date }} [opts]
 */
export function parseMessage(text, { receivedAt = new Date() } = {}) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  if (!body || EXCLUDE.test(body)) return null;
  if (FAILED.test(body) && !REVERSAL.test(body)) return null;

  const found = findAmount(body);
  if (!found) return null;
  const c = firstIndex(CREDIT, body);
  let d = firstIndex(DEBIT, body);
  if (d === Infinity && c === Infinity) d = firstIndex(WEAK_DEBIT, body);
  if (d === Infinity && c === Infinity) return null;
  const direction = REVERSAL.test(body) && c !== Infinity ? 'credit' : d < c ? 'debit' : 'credit';

  const acct = ACCOUNT.exec(body);
  const masked = acct ? null : MASKED.exec(body);
  const ref = REFERENCE.exec(body);
  const footer = FOOTER.exec(body);
  const head = footer ? body.slice(0, footer.index) : body;
  const cp = UPI_PAYEE.exec(head) || CARD_PAYEE.exec(head) || firstPayee(head);
  const bal = BALANCE.exec(body);
  const counterparty = cp ? cp[1].trim() : '';
  const last4 = acct ? acct[2].slice(-4) : masked ? masked[1].slice(-4) : null;
  const otherLast4 = last4 ? otherAccountDigits(body, last4) : null;

  return {
    direction,
    amount: found.amount,
    currency: found.currency,
    last4,
    instrument: acct ? (/card/i.test(acct[1]) ? 'card' : 'account') : masked ? (CARD_WORD.test(body) ? 'card' : 'account') : null,
    reference: ref && /\d{6,}/.test(ref[1]) ? ref[1] : null,
    counterparty: NOT_A_PAYEE.test(counterparty) ? '' : counterparty.slice(0, 60),
    txnDate: parseDate(body, receivedAt),
    balanceAfter: bal ? toMinor(bal[1]) : null,
    isReversal: REVERSAL.test(body),
    otherLast4,
    isTransfer: TRANSFER.test(body) || otherLast4 !== null
  };
}

/**
 * Masks digit runs of 5 or more (references, phone numbers, codes) outside the
 * amount, and cuts to 160 characters. Account last-4s stay readable.
 */
export function redact(text) {
  const body = String(text || '').replace(/\s+/g, ' ').trim();
  const found = findAmount(body);
  const [a, b] = found ? found.span : [-1, -1];
  return body
    .replace(/\d{5,}/g, (run, at) => (at >= a && at < b ? run : `${'*'.repeat(run.length - 2)}${run.slice(-2)}`))
    .slice(0, 160);
}
