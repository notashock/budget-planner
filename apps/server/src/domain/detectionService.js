import crypto from 'crypto';
import { and, eq, ne, desc, inArray, gte, lte } from 'drizzle-orm';
import { db, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { ValidationError, NotFoundError, AppError } from '../utils/errors.js';
import { predictCategory, predictFromHabits, recallPayment, tidyPayee, trainDetectionModel, trainPaymentModel, predictDetection } from '@budget/engine';
import { BudgetExecution } from './budgetExecution.js';
import { CategoryService, UNNAMED } from './categoryService.js';
import { bankInText, cardKind, redact, SENDERS } from '../capture/parser.js';
import { serialize } from '../utils/serializer.js';
import { reverseGeocode } from '../services/reverseGeocode.js';

// Detected Transactions (ADR 0078): bank SMS / email suggestions. Nothing here
// moves money until confirm(), which goes through BudgetExecution like a manual entry.

const SOURCES = ['sms', 'gmail', 'notification'];
const MERGE_WINDOW_MS = 10 * 60_000;
const MAX_BATCH = 50;
// A debit on one of your accounts and a credit of the same amount on another:
// one transfer between your own accounts. NEFT batches can lag, so allow longer
// when either message names a transfer rail.
const PAIR_WINDOW_MS = 30 * 60_000;
const PAIR_WINDOW_TRANSFER_MS = 3 * 60 * 60_000;
// Kinds that put a place on the entry (transfers and mark-paid don't)
const PLACE_KINDS = ['spend', 'income', 'refund'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const str = (v, max) => (v === undefined || v === null ? null : String(v).trim().slice(0, max) || null);

/** Validates one detection from a client (trust boundary) into a row shape. */
function readDetection(raw) {
  const d = raw || {};
  if (!SOURCES.includes(d.source)) throw new ValidationError(`source must be one of ${SOURCES.join(', ')}`);
  if (!['debit', 'credit'].includes(d.direction)) throw new ValidationError("direction must be 'debit' or 'credit'");
  const amount = Number(d.amount);
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1e13) throw new ValidationError('amount must be a positive whole number of minor units');
  const currency = String(d.currency || 'INR').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new ValidationError('currency must be a 3-letter code');
  const receivedAt = new Date(d.receivedAt);
  if (Number.isNaN(receivedAt.getTime())) throw new ValidationError('receivedAt must be an ISO timestamp (the message time)');
  const txnDate = d.txnDate || receivedAt.toISOString().slice(0, 10);
  if (!ISO_DAY.test(txnDate)) throw new ValidationError('txnDate must be YYYY-MM-DD');
  const last4 = str(d.last4, 4);
  if (last4 && !/^\d{3,4}$/.test(last4)) throw new ValidationError('last4 must be 3 or 4 digits');
  const balanceAfter = d.balanceAfter === undefined || d.balanceAfter === null ? null : Number(d.balanceAfter);
  if (balanceAfter !== null && !Number.isSafeInteger(balanceAfter)) throw new ValidationError('balanceAfter must be a whole number');
  const otherLast4 = str(d.otherLast4, 4);
  if (otherLast4 && !/^\d{3,4}$/.test(otherLast4)) throw new ValidationError('otherLast4 must be 3 or 4 digits');
  const lat = coordinate(d.locationLat, 90);
  const lng = coordinate(d.locationLng, 180);
  return {
    source: d.source,
    direction: d.direction,
    amount,
    currency,
    txnDate,
    receivedAt,
    bankCode: str(d.bankCode, 20)?.toUpperCase() || null,
    last4,
    instrument: ['account', 'card'].includes(d.instrument) ? d.instrument : null,
    counterparty: str(d.counterparty, 60) || '',
    reference: str(d.reference, 30),
    balanceAfter,
    snippet: redact(d.snippet || ''),
    isTransfer: d.isTransfer === true || Boolean(otherLast4),
    otherLast4: otherLast4 === last4 ? null : otherLast4,
    // Both or neither; a bad pair is dropped rather than failing the alert
    locationLat: lat !== null && lng !== null ? lat : null,
    locationLng: lat !== null && lng !== null ? lng : null
  };
}

/** A coordinate from the phone, or null when missing or out of range. */
function coordinate(value, limit) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= limit ? Math.round(n * 1e5) / 1e5 : null;
}

/**
 * Same transaction -> same fingerprint, from whichever device or retry sent it.
 * With the bank's reference number that is enough; without one the message
 * time (to the second) keeps two same-amount spends at the same shop apart:
 * the phone asks the user about such repeats and sends both when told to.
 */
export function fingerprintOf(d) {
  const tail = d.reference
    ? `ref:${d.reference}`
    : `${d.txnDate}|${d.counterparty.toLowerCase()}|${d.receivedAt.toISOString().slice(0, 19)}`;
  const key = [d.direction, d.amount, d.currency, d.bankCode || '', d.last4 || '', tail].join('|');
  return crypto.createHash('sha256').update(key).digest('hex');
}

/** The user's account with these last digits, told apart by bank name when two share them. */
function loadAccounts(userId) {
  return db
    .select({ id: s.accounts.id, name: s.accounts.name, institution: s.accounts.institution, masked: s.accounts.accountNumberMasked, type: s.accounts.type })
    .from(s.accounts)
    .where(and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)));
}

const digitsOf = (a) => (a.masked || '').replace(/\D/g, '');
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Too common to name a bank by itself ("Bank of Baroda", "India Post Payments Bank")
const COMMON_WORDS = ['bank', 'india'];
const BANK_WORDS = SENDERS.banks.map((bank) => ({
  bank,
  words: [...new Set([bank.code, bank.name.split(' ')[0]].map((w) => w.toLowerCase()))]
    .filter((w) => !COMMON_WORDS.includes(w))
    .map((w) => new RegExp(`\\b${escapeRe(w)}\\b`, 'i'))
}));
// People name an SBI Card just "SBI"
const family = (code) => (code === 'SBICARD' ? 'SBI' : code);

/** The bank an account is at, from its institution and name ("HDFC Regalia"), or null. */
function bankOfAccount(a) {
  const text = `${a.institution || ''} ${a.name || ''}`;
  const full = bankInText(text);
  if (full) return family(full.code);
  const codes = new Set(BANK_WORDS.filter(({ words }) => words.some((w) => w.test(text))).map(({ bank }) => family(bank.code)));
  return codes.size === 1 ? [...codes][0] : null;
}

const sameDigits = (saved, seen) => saved.length >= 3 && (saved.endsWith(seen) || seen.endsWith(saved));

const isCredit = (a) => a.type === 'credit_card';

/** The kind of card an alert is surely about: 'credit', 'debit', or null when it doesn't say. */
function cardKindOf(d) {
  if (SENDERS.banks.find((b) => b.code === d.bankCode)?.type === 'card') return 'credit';
  return d.instrument === 'card' ? cardKind(d.snippet) : null;
}

/** Pure: false when the message itself rules this account out (a credit card alert, a bank account). */
export function accountFits(a, d) {
  const kind = cardKindOf(d);
  return !kind || isCredit(a) === (kind === 'credit');
}

/**
 * Pure: the one account in `rows` this alert belongs to, or null. In order:
 * the account digits; then the account the user picked for this bank and
 * digits last time (`learned`); then the only account of that kind at that bank.
 * The message's own facts come first: a credit card alert is never a bank account, a debit card
 * alert is never a credit card, and an account known to be at another bank is never picked by digits.
 * `digitsOnly` is for the other account named in a message, which is often at another bank.
 */
export function resolveAccount(rows, d, learned = null, { digitsOnly = false } = {}) {
  if (!rows?.length) return null;
  const bank = d.bankCode ? SENDERS.banks.find((b) => b.code === d.bankCode) : null;
  const isCard = d.instrument === 'card' || bank?.type === 'card';
  const prefer = (list, test) => (list.some(test) ? list.filter(test) : list);
  const atBank = (a) => {
    const at = bankOfAccount(a);
    return Boolean(at && d.bankCode && at === family(d.bankCode));
  };
  const elsewhere = (a) => Boolean(bank && bankOfAccount(a) && !atBank(a));
  const ofKind = (list) => {
    if (cardKindOf(d)) return list.filter((a) => accountFits(a, d));
    if (isCard) return prefer(list, isCredit);
    return d.instrument === 'account' ? prefer(list, (a) => !isCredit(a)) : list;
  };

  if (d.last4) {
    const hits = prefer(ofKind(rows.filter((a) => sameDigits(digitsOf(a), d.last4) && (digitsOnly || !elsewhere(a)))), atBank);
    if (hits.length === 1) return hits[0].id;
    if (hits.length > 1) return hits.some((a) => a.id === learned) ? learned : null;
  }
  if (digitsOnly) return null;
  if (learned && rows.some((a) => a.id === learned)) return learned;
  // Accounts saved without digits: the only one of that kind at that bank.
  // A debit card's digits are never the account's, so they rule nothing out.
  let pool = rows.filter((a) => atBank(a) && (!d.last4 || cardKindOf(d) === 'debit' || !digitsOf(a)));
  pool = isCard ? ofKind(pool) : pool.filter((a) => !isCredit(a));
  return pool.length === 1 ? pool[0].id : null;
}

const HISTORY_LIMIT = 500;

/** How a logged entry was logged: spend, income, refund or transfer. */
function kindOf(tx) {
  if (tx.origin === 'transfer') return 'transfer';
  if (tx.isIncome) return 'income';
  return Number(tx.amount) < 0 ? 'refund' : 'spend';
}

/**
 * The user's answers: each confirmed detection with how its entry stands now,
 * so a later edit of the entry (another account, spend turned transfer) teaches too.
 */
async function answerHistory(userId) {
  const rows = await db
    .select({ d: s.detections, tx: s.transactions })
    .from(s.detections)
    .innerJoin(s.transactions, eq(s.transactions.id, s.detections.transactionId))
    .where(and(eq(s.detections.userId, userId), eq(s.detections.status, 'confirmed')))
    .orderBy(desc(s.detections.updatedAt))
    .limit(HISTORY_LIMIT);
  return rows.reverse().map(({ d, tx }) => {
    const kind = kindOf(tx);
    const debitSide = d.direction === 'debit';
    const own = kind === 'transfer' ? (debitSide ? tx.accountId : tx.destinationAccountId) : tx.accountId;
    const other = kind === 'transfer' ? (debitSide ? tx.destinationAccountId : tx.accountId) : null;
    return {
      detection: d,
      name: tx.name,
      answer: { kind, accountId: own || d.accountId || null, otherAccountId: other || d.otherAccountId || null, at: d.updatedAt?.toISOString?.() || d.updatedAt }
    };
  });
}

/** A detection the way the payment models see it. */
const paymentOf = (d, accountId) => ({ payee: d.counterparty, amount: d.amount, accountId: accountId || d.accountId || null, paidAt: d.receivedAt });

/** The user's detection model (ADR 0103) and what they called each payee, built fresh from their answers. */
async function detectionModels(userId) {
  const history = await answerHistory(userId);
  const named = history.filter((h) => h.name && h.name.toLowerCase() !== h.detection.counterparty.toLowerCase() && !Object.values(UNNAMED).includes(h.name));
  return {
    kinds: trainDetectionModel(history),
    names: trainPaymentModel(named.map((h) => ({ ...paymentOf(h.detection, h.answer.accountId), label: h.name, at: h.answer.at })))
  };
}

export const detectionModel = async (userId) => (await detectionModels(userId)).kinds;

/**
 * Pure: the category for a spend, by how sure each source is: what this person picked for the same
 * payee (at this amount, account and time), what the payee's words say, then their habits (ADR 0106).
 */
export function suggestCategory({ words, payments }, payment) {
  return recallPayment(payments, payment)
    || (payment.payee && predictCategory(words, payment.payee)?.category)
    || predictFromHabits(payments, payment)?.category
    || null;
}

/**
 * Preselections for what is waiting: the detection model names the kind, account and other account
 * (ADR 0103), the category models the category, and the payee gives the note. All stay editable.
 */
async function withSuggestions(userId, rows, { models, accounts } = {}) {
  const pending = rows.filter((r) => r.status === 'pending');
  const out = serialize(rows);
  if (!pending.length) return out;
  const [categories, { kinds, names }, own] = await Promise.all([
    pending.some((r) => r.direction === 'debit') ? CategoryService.models(userId) : null,
    models || detectionModels(userId),
    accounts || loadAccounts(userId)
  ]);
  const ids = own.map((a) => a.id);
  return out.map((r, i) => {
    const row = rows[i];
    if (row.status !== 'pending') return r;
    const guess = predictDetection(kinds, row, { accounts: ids });
    // The model adds to the rules: its own guess never goes against what the message says.
    // An answer the user gave before for these digits stands.
    if (guess.account?.from === 'learned' && !accountFits(own.find((a) => a.id === guess.account.label), row)) {
      guess.account = predictDetection(kinds, row, { accounts: own.filter((a) => accountFits(a, row)).map((a) => a.id) }).account;
    }
    const kind = guess.kind?.label || null;
    const payment = paymentOf(row, guess.account?.label);
    const shown = { ...r };
    if (kind) shown.suggestedKind = kind;
    if (!row.accountId && guess.account) shown.suggestedAccountId = guess.account.label;
    if (kind === 'transfer' && !row.otherAccountId && guess.other) shown.suggestedOtherAccountId = guess.other.label;
    const note = recallPayment(names, payment) || tidyPayee(row.counterparty);
    if (note) shown.suggestedNote = note;
    if (row.direction === 'debit' && (kind || 'spend') === 'spend') {
      const category = suggestCategory(categories, payment);
      if (category) shown.suggestedCategory = category;
    }
    return shown;
  });
}

/** An earlier detection of the same transaction from another source (SMS vs email). */
async function findCrossSourceTwin(userId, d, accountId) {
  const rows = await db
    .select()
    .from(s.detections)
    .where(and(
      eq(s.detections.userId, userId),
      eq(s.detections.direction, d.direction),
      eq(s.detections.amount, d.amount),
      ne(s.detections.source, d.source),
      ne(s.detections.status, 'merged'),
      gte(s.detections.receivedAt, new Date(d.receivedAt.getTime() - MERGE_WINDOW_MS)),
      lte(s.detections.receivedAt, new Date(d.receivedAt.getTime() + MERGE_WINDOW_MS))
    ));
  // Two UPI payments never share a reference (12 digits, the same number in the SMS and the email)
  const isUpiRef = (ref) => /^\d{12}$/.test(ref || '');
  const twins = rows.filter((r) => (
    (accountId && r.accountId === accountId) ||
    (d.last4 && r.last4 === d.last4) ||
    (d.bankCode && r.bankCode === d.bankCode && !(d.last4 && r.last4))
  ) && !(isUpiRef(d.reference) && isUpiRef(r.reference) && d.reference !== r.reference));
  if (!twins.length) return null;
  // One that already has its email (or SMS) is another payment of the same amount
  const taken = await db
    .select({ id: s.detections.mergedIntoId })
    .from(s.detections)
    .where(and(
      eq(s.detections.userId, userId),
      eq(s.detections.source, d.source),
      eq(s.detections.direction, d.direction),
      inArray(s.detections.mergedIntoId, twins.map((r) => r.id))
    ));
  return twins.find((r) => !taken.some((t) => t.id === r.id)) || null;
}

/**
 * The other leg of a transfer between two of the user's own accounts: a pending
 * detection (or one confirmed as a transfer to this account) going the other
 * way, same amount, on a different account, close in time.
 */
async function findTransferLeg(userId, d, accountId) {
  if (!accountId && !d.bankCode) return null;
  const window = PAIR_WINDOW_TRANSFER_MS;
  const rows = await db
    .select()
    .from(s.detections)
    .where(and(
      eq(s.detections.userId, userId),
      ne(s.detections.direction, d.direction),
      eq(s.detections.amount, d.amount),
      eq(s.detections.currency, d.currency),
      inArray(s.detections.status, ['pending', 'confirmed']),
      gte(s.detections.receivedAt, new Date(d.receivedAt.getTime() - window)),
      lte(s.detections.receivedAt, new Date(d.receivedAt.getTime() + window))
    ))
    .orderBy(desc(s.detections.receivedAt));
  return rows.find((r) => {
    const known = Boolean(accountId && r.accountId);
    // Two different accounts: by account when both are known, else by digits, else by bank
    const apart = known
      ? r.accountId !== accountId
      : r.last4 && d.last4
        ? r.last4 !== d.last4
        : Boolean(r.bankCode && d.bankCode && r.bankCode !== d.bankCode);
    if (!apart) return false;
    if (r.status === 'confirmed') return Boolean(accountId) && r.otherAccountId === accountId && r.isTransfer;
    // Digits that point at each other: the same money, even hours apart
    const linked = Boolean(
      (accountId && r.otherAccountId === accountId) ||
      (d.otherLast4 && r.last4 === d.otherLast4) ||
      (r.otherLast4 && d.last4 === r.otherLast4)
    );
    // Both legs of one UPI/IMPS transfer carry the same reference; different ones are two payments
    if (r.reference && d.reference) return r.reference === d.reference || linked;
    if (linked) return true;
    // A card purchase is never a transfer by timing alone
    const cardPurchase = (x) => x.instrument === 'card' && x.direction === 'debit';
    if (cardPurchase(r) || cardPurchase(d)) return false;
    // Same amount at the same time is a coincidence unless a message names a transfer,
    // or it is a card bill: a bank debit and the card's "payment received"
    const near = Math.abs(r.receivedAt.getTime() - d.receivedAt.getTime()) <= PAIR_WINDOW_MS;
    const cardBill = [r, d].some((x) => x.instrument === 'card' && x.direction === 'credit');
    return Boolean(r.isTransfer || d.isTransfer || (near && cardBill));
  }) || null;
}

// `d` is already validated; `getAccounts` loads the user's accounts once per batch, only if needed
async function insertOne(userId, d, getAccounts, getModel) {
  const fingerprint = fingerprintOf(d);
  const existing = await db.query.detections.findFirst({
    where: and(eq(s.detections.userId, userId), eq(s.detections.fingerprint, fingerprint))
  });
  if (existing) return { detection: existing, duplicate: true };

  const accounts = await getAccounts();
  // Stored only when these digits were logged before; a softer guess is a preselection in list()
  const guess = predictDetection(await getModel(), d, { accounts: accounts.map((a) => a.id) }).account;
  const learned = guess?.from === 'remembered' ? guess.label : null;
  const accountId = resolveAccount(accounts, d, learned);
  const twin = await findCrossSourceTwin(userId, d, accountId);
  const ownAccount = accountId || twin?.accountId || null;
  // "credited to A/c XX9012": one of the user's own accounts?
  let otherAccountId = d.otherLast4 ? resolveAccount(await getAccounts(), { ...d, last4: d.otherLast4, instrument: 'account' }, null, { digitsOnly: true }) : null;
  if (otherAccountId === ownAccount) otherAccountId = null;
  // The other leg already arrived (debit at one bank, credit at the other)?
  const leg = twin ? null : await findTransferLeg(userId, d, ownAccount);
  if (leg) otherAccountId = leg.accountId || otherAccountId;
  const [row] = await db
    .insert(s.detections)
    .values({
      ...d,
      userId,
      fingerprint,
      accountId: ownAccount,
      otherAccountId,
      isTransfer: d.isTransfer || Boolean(otherAccountId) || Boolean(leg),
      // The second leg folds into the first, so one transfer is logged, not a spend plus an income
      status: twin || leg ? 'merged' : 'pending',
      mergedIntoId: twin?.id || leg?.id || null
    })
    .onConflictDoNothing({ target: [s.detections.userId, s.detections.fingerprint] })
    .returning();
  if (row && leg && leg.status === 'pending') {
    await db
      .update(s.detections)
      .set({ isTransfer: true, otherAccountId: ownAccount || leg.otherAccountId, updatedAt: new Date() })
      .where(and(eq(s.detections.id, leg.id), eq(s.detections.userId, userId)));
  }
  if (row) return { detection: row, duplicate: false };
  // Lost a race with the same detection from another request
  const raced = await db.query.detections.findFirst({
    where: and(eq(s.detections.userId, userId), eq(s.detections.fingerprint, fingerprint))
  });
  return { detection: raced, duplicate: true };
}

/** Puts the opposite-direction legs merged into `det` back in the review list. */
async function releaseTransferLegs(userId, det) {
  await db
    .update(s.detections)
    .set({ status: 'pending', mergedIntoId: null, isTransfer: false, otherAccountId: null, updatedAt: new Date() })
    .where(and(
      eq(s.detections.userId, userId),
      eq(s.detections.mergedIntoId, det.id),
      eq(s.detections.status, 'merged'),
      ne(s.detections.direction, det.direction)
    ));
}

async function getOwned(userId, id) {
  if (!isValidUuid(String(id))) throw new NotFoundError('Detection not found');
  const det = await db.query.detections.findFirst({ where: and(eq(s.detections.id, id), eq(s.detections.userId, userId)) });
  if (!det) throw new NotFoundError('Detection not found');
  return det;
}

/** Moves a pending detection to a new status exactly once; a repeat of the same answer is a no-op. */
async function claim(userId, det, status) {
  const [row] = await db
    .update(s.detections)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(s.detections.id, det.id), eq(s.detections.userId, userId), eq(s.detections.status, 'pending')))
    .returning();
  return row || null;
}

function conflict(det) {
  return new AppError(`This detection is already ${det.status}`, 409, 'DETECTION_ALREADY_ANSWERED', { status: det.status, transactionId: det.transactionId });
}

/**
 * The place for a confirmed entry: what the user picked, else the spot the
 * phone was at when the alert came in (named by the reverse geocoder, or by
 * its coordinates when that is offline).
 */
async function placeFor(det, body) {
  if (body.location !== undefined && body.location !== null && String(body.location).trim()) {
    return { location: body.location, locationLat: body.locationLat ?? null, locationLng: body.locationLng ?? null };
  }
  const lat = body.locationLat ?? det.locationLat;
  const lng = body.locationLng ?? det.locationLng;
  if (lat === null || lat === undefined || lng === null || lng === undefined) return {};
  let name = null;
  try {
    name = (await reverseGeocode(lat, lng))?.name || null;
  } catch {
    // Bad coordinates or the lookup failed: fall back to the coordinates
  }
  return { location: name || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`, locationLat: lat, locationLng: lng };
}

/** Builds the ledger write for a confirm choice. */
function ledgerPayload(det, body) {
  const as = body.as || (det.direction === 'debit' ? 'spend' : 'income');
  const amount = body.amount !== undefined ? Number(body.amount) : det.amount;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ValidationError('amount must be a positive whole number of minor units');
  if (det.currency !== 'INR' && body.amount === undefined) {
    throw new ValidationError(`This was charged in ${det.currency}. Send the amount in rupees (minor units) to log it.`);
  }
  const date = body.date || det.txnDate;
  if (!ISO_DAY.test(date)) throw new ValidationError('date must be YYYY-MM-DD');
  const accountId = body.accountId || det.accountId || undefined;
  // The detection's own account (for a transfer, the side the message was about)
  const ownAccountId = accountId || null;
  const base = {
    name: str(body.name, 80) || det.counterparty || UNNAMED[det.direction],
    note: str(body.note, 500) || '',
    date,
    accountId
  };

  switch (as) {
    case 'spend':
      return { kind: 'record', ownAccountId, payload: { ...base, amount, category: str(body.category, 40) || 'Other', isIncome: false } };
    case 'income':
      return { kind: 'record', ownAccountId, payload: { ...base, amount, category: str(body.category, 40) || 'Income', isIncome: true } };
    case 'refund':
      return { kind: 'record', ownAccountId, payload: { ...base, amount: -amount, category: str(body.category, 40) || 'Refund', isIncome: false } };
    case 'transfer': {
      const other = body.otherAccountId || det.otherAccountId;
      if (!other) throw new ValidationError('otherAccountId is required for a transfer');
      if (other === accountId) throw new ValidationError('Pick a different account for the other side of the transfer');
      const [from, to] = det.direction === 'debit' ? [accountId, other] : [other, accountId];
      return { kind: 'record', ownAccountId, otherAccountId: other, payload: { ...base, amount, origin: 'transfer', accountId: from, destinationAccountId: to } };
    }
    case 'mark_paid':
      if (!body.transactionId) throw new ValidationError('transactionId of the planned transaction is required');
      return { kind: 'pay', ownAccountId, transactionId: body.transactionId, payload: { amount, date, accountId } };
    default:
      throw new ValidationError("as must be one of spend, income, refund, transfer, mark_paid");
  }
}

export const DetectionService = {
  /** Stores a batch; duplicates come back marked, never stored twice. */
  async ingest(userId, body = {}) {
    const items = Array.isArray(body.detections) ? body.detections : [body];
    if (!items.length) throw new ValidationError('detections is empty');
    if (items.length > MAX_BATCH) throw new ValidationError(`At most ${MAX_BATCH} detections per request`);
    const results = [];
    // Validate the whole batch first, so one bad item stores nothing instead of half the batch
    const parsed = items.map(readDetection);
    let accounts;
    const getAccounts = async () => (accounts ??= await loadAccounts(userId));
    let models;
    const getModel = async () => (models ??= await detectionModels(userId)).kinds;
    for (const d of parsed) {
      const { detection, duplicate } = await insertOne(userId, d, getAccounts, getModel);
      results.push({ detection, duplicate });
    }
    // The phone puts these on its notification's buttons
    const shown = await withSuggestions(userId, results.map((r) => r.detection), { models, accounts });
    return { detections: shown.map((d, i) => ({ ...d, duplicate: results[i].duplicate })) };
  },

  async list(userId, query = {}) {
    const wanted = String(query.status || 'pending').split(',').filter((v) => ['pending', 'confirmed', 'ignored', 'merged'].includes(v));
    if (!wanted.length) throw new ValidationError('status must be pending, confirmed, ignored or merged');
    const rows = await db
      .select()
      .from(s.detections)
      .where(and(eq(s.detections.userId, userId), inArray(s.detections.status, wanted)))
      .orderBy(desc(s.detections.receivedAt))
      .limit(200);
    return { detections: await withSuggestions(userId, rows) };
  },

  /** Logs a pending detection as a spend, income, refund, transfer or mark-paid. Safe to retry. */
  async confirm(userId, id, body = {}, place = {}) {
    const det = await getOwned(userId, id);
    if (det.status === 'confirmed' && det.transactionId) return { detection: serialize(det), transaction: null, alreadyConfirmed: true };
    if (det.status !== 'pending') throw conflict(det);
    const plan = ledgerPayload(det, body);
    const as = body.as || (det.direction === 'debit' ? 'spend' : 'income');
    if (PLACE_KINDS.includes(as)) Object.assign(plan.payload, place);

    const claimed = await claim(userId, det, 'confirmed');
    if (!claimed) throw conflict(await getOwned(userId, id));
    // confirm() runs in one DB transaction (see bottom): if the ledger write fails,
    // the claim rolls back with it and the detection stays pending.
    const tx = plan.kind === 'pay'
      ? await BudgetExecution.markTransactionPaid(userId, plan.transactionId, plan.payload)
      : await BudgetExecution.recordGlobalTransaction(userId, plan.payload);
    const txId = tx?.id || tx?.transaction?.id || null;
    const isTransfer = as === 'transfer';
    const [done] = await db
      .update(s.detections)
      .set({
        transactionId: txId,
        accountId: plan.ownAccountId || det.accountId,
        ...(isTransfer ? { isTransfer: true, otherAccountId: plan.otherAccountId } : {}),
        updatedAt: new Date()
      })
      .where(eq(s.detections.id, det.id))
      .returning();
    // Not a transfer after all: the other leg folded into this one is its own entry again
    if (!isTransfer) await releaseTransferLegs(userId, det);
    return { detection: serialize(done), transaction: tx };
  },

  /** The user already logged this by hand: link it instead of logging it again. */
  async link(userId, id, body = {}) {
    const det = await getOwned(userId, id);
    if (!isValidUuid(String(body.transactionId || ''))) throw new ValidationError('transactionId is required');
    const tx = await db.query.transactions.findFirst({
      where: and(eq(s.transactions.id, body.transactionId), eq(s.transactions.userId, userId))
    });
    if (!tx) throw new NotFoundError('Transaction not found');
    if (det.status === 'confirmed' && det.transactionId === tx.id) return { detection: serialize(det) };
    if (!(await claim(userId, det, 'confirmed'))) throw conflict(await getOwned(userId, id));
    const [done] = await db
      .update(s.detections)
      .set({ transactionId: tx.id, updatedAt: new Date() })
      .where(eq(s.detections.id, det.id))
      .returning();
    return { detection: serialize(done) };
  },

  async ignore(userId, id) {
    const det = await getOwned(userId, id);
    if (det.status === 'ignored') return { detection: serialize(det) };
    const row = await claim(userId, det, 'ignored');
    if (!row) throw conflict(await getOwned(userId, id));
    return { detection: serialize(row) };
  },

  async listBanks(userId) {
    const rows = await db.select().from(s.userBanks).where(eq(s.userBanks.userId, userId));
    return { banks: serialize(rows) };
  },

  /** Saves the banks the user confirmed or turned down after the inbox scan. */
  async saveBanks(userId, body = {}) {
    const banks = Array.isArray(body.banks) ? body.banks : null;
    if (!banks || !banks.length || banks.length > 50) throw new ValidationError('banks must be a list of 1 to 50 entries');
    for (const b of banks) {
      const bankCode = str(b.bankCode, 20)?.toUpperCase();
      if (!bankCode || !/^[A-Z0-9_]+$/.test(bankCode)) throw new ValidationError('bankCode must be letters, digits or _');
      const status = b.status || 'tracked';
      if (!['tracked', 'ignored'].includes(status)) throw new ValidationError("status must be 'tracked' or 'ignored'");
      const senderHeaders = (Array.isArray(b.senderHeaders) ? b.senderHeaders : [])
        .map((h) => String(h).trim().toUpperCase())
        .filter((h) => /^[A-Z0-9]{3,11}$/.test(h))
        .slice(0, 20);
      await db
        .insert(s.userBanks)
        .values({ userId, bankCode, senderHeaders, status })
        .onConflictDoUpdate({ target: [s.userBanks.userId, s.userBanks.bankCode], set: { senderHeaders, status, updatedAt: new Date() } });
    }
    return this.listBanks(userId);
  }
};

// Claim + ledger write + link commit together or not at all (db/index.js withTransaction).
transactional(DetectionService, ['confirm', 'link', 'saveBanks']);

// Naming the place asks a map service, which can take seconds: done before the
// transaction opens, so no database connection or lock waits for it.
const confirmInTransaction = DetectionService.confirm;
DetectionService.confirm = async (userId, id, body = {}) => {
  const det = await getOwned(userId, id);
  const as = body.as || (det.direction === 'debit' ? 'spend' : 'income');
  let place = {};
  if (det.status === 'pending' && PLACE_KINDS.includes(as)) {
    ledgerPayload(det, body); // a choice that can't be saved is refused without the lookup
    place = await placeFor(det, body);
  }
  return confirmInTransaction(userId, id, body, place);
};
