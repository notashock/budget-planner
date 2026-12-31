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

const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BY_NAME = SENDERS.banks.flatMap((bank) => (bank.names || []).map((name) => ({ bank, name, re: new RegExp(`\\b${escapeRe(name)}\\b`, 'i') })))
  .sort((a, b) => b.name.length - a.name.length);

/** The one bank this text names ("- Axis Bank"), or null when it names none or several. */
export function bankInText(text) {
  let rest = String(text || '').replace(/\s+/g, ' ');
  const found = new Set();
  // Longest name first, and each name is taken out once read: "SBI Card" is not also SBI
  for (const { bank, re } of BY_NAME) {
    if (!re.test(rest)) continue;
    found.add(bank);
    rest = rest.replace(new RegExp(re.source, 'gi'), ' ');
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Bank of an SMS: its known header, else a header that holds the bank's word when the text names that bank too. */
export function bankForSms(address, text) {
  const known = bankForSender(address);
  if (known) return known;
  const header = normalizeSender(address);
  const named = bankInText(text);
  return named?.headerWords?.some((w) => header.includes(w)) ? named : null;
}

/** Bank whose domain (or a subdomain of it) sent this email address. */
export function bankForEmail(fromAddress) {
  const domain = String(fromAddress || '').toLowerCase().split('@').pop().replace(/>$/, '');
  return SENDERS.banks.find((b) => b.emailDomains.some((d) => domain === d || domain.endsWith(`.${d}`))) || null;
}

const EXCLUDE = /\b(otp|one[- ]time password|verification code|pre-?approved|offer|eligible|apply now|will be (?:debited|deducted|charged|credited)|is due|due (?:on|date|by)|minimum (?:amount )?due|has requested|collect request|requested money|statement (?:is|has been) generated|e-?mandate (?:registered|created))\b/i;
const FAILED = /\b(declined|failed|unsuccessful)\b/i;
const REVERSAL = /\b(revers\w*|refund\w*)\b/i;
const DEBIT = /\b(debited|spent|withdrawn|deducted|paid|sent|purchase|charged)\b/i;
const CREDIT = /\b(credited|received|deposited|refunded|reversed|added)\b/i;
// Card alerts that name no verb ("Txn Rs.500 On HDFC Bank Card 1234 At ..."): a debit, unless a credit word is there
const WEAK_DEBIT = /\b(txn|transaction|used|using|money transfer)\b/i;
// Bank of Baroda: "Rs.200 Dr. from A/C XX1234 and Cr. to name@ybl"
const SHORT_DEBIT = /\bdr\b\.?/i;
const SHORT_CREDIT = /\bcr\b\.?/i;
const CARD_WORD = /\bcard\b/i;

const NUMBER = '(\\d[\\d,]*(?:\\.\\d{1,2})?)';
const MONEY = new RegExp(`(?:(?<![a-z])(?:rs|inr|rupees)|₹)\\s*[.:]?\\s*${NUMBER}`, 'gi');
// "500.00 INR": the currency comes after
const MONEY_AFTER = new RegExp(`(?<![\\w.,*/-])${NUMBER}\\s*(?:inr|rs|rupees)\\b`, 'gi');
// SBI's "debited by 300.0": no currency at all. Nine digits or more is a phone or reference number.
const BARE_AMOUNT = new RegExp(`\\b(?:debited|credited|withdrawn|spent|paid|received|sent|transferred)\\s+(?:by|for|with|of)\\s+(?:an?\\s+)?(?:amount\\s+(?:of\\s+)?)?(?!\\d{9})${NUMBER}(?![\\d/-])`, 'gi');
const FOREIGN = /\b(usd|eur|gbp|aed|sgd|aud|cad|jpy|chf)\s*([\d,]+(?:\.\d{1,2})?)/i;
const BALANCE = /(?:avl\.?\s*bal(?:ance)?|available\s+bal(?:ance)?|bal(?:ance)?)\s*(?:is|:|-)?\s*(?:rs|inr|₹)\s*[.:]?\s*(\d[\d,]*(?:\.\d{1,2})?)/i;
const ACCOUNT = /\b(a\/c|ac|acct|account|[a-z]*card)\b(?:\s*(?:no\.?|number|ending(?:\s*(?:with|in))?))?[\s:]*[x*.]*\s*(\d{3,5})\b/i;
// XX1234, **1234, 4XXXXXXXXXXX1234, xxxx xxxx xxxx 1234 (Amex shows 5 digits; the last 4 are kept)
const MASKED = /\b\d{0,6}(?:[x*]{2,}[ -]?)+(\d{3,5})\b/i;
const ACCOUNT_ALL = new RegExp(ACCOUNT.source, 'gi');
const MASKED_ALL = new RegExp(MASKED.source, 'gi');
// Bank-to-bank rails and wording. Whether it was between the user's OWN accounts
// is decided on the server, which knows their accounts (detectionService).
const TRANSFER = /\b(neft|imps|rtgs|fund(?:s)? transfer|transferred|self[- ]?transfer|own a\/c|own account)\b/i;
const REFERENCE = /\b(?:upi\/[a-z0-9]{2,5}\/|upi\s*ref(?:erence)?(?:\s*no\.?)?|upi|ref(?:erence)?(?:\s*(?:no|number))?\.?|rrn|utr|txn\s*id)[\s.:#-]*([a-z0-9]{6,22})\b/i;
const COUNTERPARTY = /\b(?:to|at|towards|by|from|info:?)\s+(?:vpa\s+)?([a-z0-9@._&'* -]{3,60}?)(?=\s+(?:on|dated?|ref(?:no)?|upi|via|avl|is|for|thru|using|at|by|to|from|towards)\b|(?<!\b(?:dr|mr|ms|mrs|st))\.(?!\S*@)|[;,()]|\s*$)/i;
// "to VPA q123@ybl (CHAI CORNER)", but not "(UPI Ref no ...)"
const VPA_NAME = /@[a-z]+\s*\((?!upi\b|ref|rrn|utr)([a-z][a-z0-9@._&'* -]{2,59})\)/i;
// "UPI/P2M/998877665501/CHAI POINT": the payee is the part after the reference
const UPI_PAYEE = /\bupi\/[a-z0-9]{2,5}\/\d{6,}\/([a-z0-9@._&' -]{2,40}?)(?=\s*[./]|\s+(?:on|ref|via|avl|bal)\b|\s*$)/i;
// ICICI cards: "on 25-Dec-26 on SWIGGY."
const CARD_PAYEE = /\bon\s+\d{1,2}-[a-z]{3}-\d{2,4}\s+on\s+([a-z0-9@._&' -]{2,40}?)(?=\s*[.,;]|\s+avl\b|\s*$)/i;
// ICICI: "debited for Rs 598.10 on 02-Jun-26; Dominos Pizza credited."
const CREDITED_PAYEE = /;\s*([a-z0-9@._&'* -]{2,60}?)\s+credited\b/i;
// Axis cards: "06-12-26 14:22:01 IST ZOMATO Avl Limit"
const TIMED_PAYEE = /\b\d{1,2}:\d{2}(?::\d{2})?\s+ist\s+([a-z0-9@._&'* -]{2,60}?)(?=\s+(?:avl|avail\w*|bal|not)\b|[.;,]|\s*$)/i;
// What the bank or the payer wrote about it, when nobody is named
const REMARK = /\b(?:remarks?|narration|purpose|note)\s*[:-]\s*([a-z0-9@._&'* /-]{2,60}?)(?=[.;,()]|\s+(?:avl|bal|ref|on)\b|\s*$)/i;
const PURPOSES = [
  [/\batm\b|\bcash withdrawal\b/i, 'ATM withdrawal'],
  [/\bsalary\b/i, 'Salary'],
  [/\bemi\b/i, 'EMI'],
  [/\binterest\b/i, 'Interest'],
  [/\bcashback\b/i, 'Cashback'],
  [/\bcash deposit/i, 'Cash deposit'],
  [/\b(?:cheque|chq)\b/i, 'Cheque'],
  [/\b(?:charges?|fees?)\b/i, 'Bank charges']
];
// "Not you? SMS BLOCK 2211 to 919951860002": the bank's footer names no payee
const FOOTER = /\b(?:not you|if not (?:you|u|done by you)|not done(?: by you)?\b|sms block|to block|to dispute|call \d|(?:never|do not|don't) share|if (?:you (?:did not|didn't|have not|haven't)|this (?:transaction|payment|was not))|in case (?:you have not|this)|please do not reply|(?:warm|best|kind) regards|this is an? (?:system|auto))/i;
const COUNTERPARTY_ALL = new RegExp(COUNTERPARTY.source, 'gi');
const NOT_A_PAYEE = /^(your|a\/c|ac|acct|account|[a-z]*card)\b|^[+\d]|\b(?:ac|acct|account|[a-z]*card)\b.*[x*\d]{2}|^(?:mob(?:ile)? (?:bk|bank(?:ing)?|no|number)|(?:inter)?net ?banking|neft|imps|rtgs|upi|clearing|transfer|using|vpa|rs|inr)\b/i;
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
      if (/\b(?:mobile|phone)\D{0,10}$/i.test(text.slice(0, m.index))) continue;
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

/** What the money was for, when the message names nobody ("ATM withdrawal"). */
function purposeOf(text) {
  return PURPOSES.find(([re]) => re.test(text))?.[1] || '';
}

function firstIndex(re, text) {
  const m = re.exec(text);
  return m ? m.index : Infinity;
}

/** The first money amount that isn't a balance or a limit. */
function findAmount(text) {
  for (const re of [MONEY, MONEY_AFTER]) {
    re.lastIndex = 0;
    let end = 0;
    for (let m; (m = re.exec(text));) {
      // Only the words since the amount before: "Bal Rs.100. Sent Rs.50" sent 50
      const before = text.slice(Math.max(end, m.index - 25), m.index).toLowerCase();
      end = m.index + m[0].length;
      if (/\b(bal|balance|limit|lmt|avl|available|outstanding)\b/.test(before)) continue;
      const minor = toMinor(m[1]);
      if (minor) return { amount: minor, currency: 'INR', span: [m.index, end] };
    }
  }
  const f = FOREIGN.exec(text);
  if (f && toMinor(f[2])) return { amount: toMinor(f[2]), currency: f[1].toUpperCase(), span: [f.index, f.index + f[0].length] };
  BARE_AMOUNT.lastIndex = 0;
  const m = BARE_AMOUNT.exec(text);
  const minor = m && toMinor(m[1]);
  return minor ? { amount: minor, currency: 'INR', span: [m.index, m.index + m[0].length] } : null;
}

const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})\\b`, 'gi');
const LONG_MONTH = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH},? (\\d{4})\\b`, 'gi');
const LONG_REFERENCE = /\b(?:upi\s+)?(?:transaction\s+)?ref(?:erence)?\.?\s*(?:no\.?|number|id)?\s*(?:is\b)?[\s:.-]*(?=\d{6})/gi;

/** The long wording of newer SMS, put the way the rules above read it. */
export function plainWording(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .replace(MONTH_FIRST, '$2 $1 $3')
    .replace(LONG_MONTH, '$1 $2 $3')
    .replace(LONG_REFERENCE, 'Ref ')
    .replace(/\bhas an? (debit|credit)\b/gi, 'has been $1ed')
    .trim();
}

/**
 * Reads a bank alert. Returns null when it isn't a completed debit or credit
 * (OTPs, offers, reminders, declined payments). The caller checks the sender.
 * @param {string} text
 * @param {{ receivedAt?: Date }} [opts]
 */
export function parseMessage(text, { receivedAt = new Date() } = {}) {
  const body = plainWording(text);
  // Safety advice after the alert names OTPs, offers and dues: only what comes before it is judged
  const footer = FOOTER.exec(body);
  const head = footer ? body.slice(0, footer.index) : body;
  if (!head.trim() || EXCLUDE.test(head)) return null;
  if (FAILED.test(head) && !REVERSAL.test(head)) return null;

  const found = findAmount(head);
  if (!found) return null;
  const acct = ACCOUNT.exec(body);
  const masked = acct ? null : MASKED.exec(body);
  let c = firstIndex(CREDIT, head);
  let d = firstIndex(DEBIT, head);
  if (d === Infinity && c === Infinity) d = firstIndex(WEAK_DEBIT, head);
  if (d === Infinity && c === Infinity && (acct || masked)) {
    d = firstIndex(SHORT_DEBIT, head);
    c = firstIndex(SHORT_CREDIT, head);
  }
  if (d === Infinity && c === Infinity) return null;
  const isReversal = REVERSAL.test(head);
  const direction = isReversal && c !== Infinity ? 'credit' : d < c ? 'debit' : 'credit';

  const ref = REFERENCE.exec(body);
  const cp = UPI_PAYEE.exec(head) || CARD_PAYEE.exec(head) || TIMED_PAYEE.exec(head)
    || (direction === 'debit' && CREDITED_PAYEE.exec(head)) || firstPayee(head) || REMARK.exec(head);
  const bal = BALANCE.exec(body);
  // "merchant@ybl MERCHANT NAME": the name reads better than the UPI id
  const raw = cp ? cp[1].trim().replace(/^\S+@\S+\s+(?=\S)/, '') : '';
  const named = (raw.includes('@') && VPA_NAME.exec(head)?.[1].trim()) || raw;
  const counterparty = named && !NOT_A_PAYEE.test(named) ? named.slice(0, 60) : purposeOf(head);
  const last4 = acct ? acct[2].slice(-4) : masked ? masked[1].slice(-4) : null;
  const otherLast4 = last4 ? otherAccountDigits(body, last4) : null;

  return {
    direction,
    amount: found.amount,
    currency: found.currency,
    last4,
    instrument: acct ? (/card/i.test(acct[1]) ? 'card' : 'account') : masked ? (CARD_WORD.test(body) ? 'card' : 'account') : null,
    reference: ref && /\d{6,}/.test(ref[1]) ? ref[1] : null,
    counterparty,
    txnDate: parseDate(body, receivedAt),
    balanceAfter: bal ? toMinor(bal[1]) : null,
    isReversal,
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
