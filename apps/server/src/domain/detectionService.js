import crypto from 'crypto';
import { and, eq, ne, desc, inArray, gte, lte } from 'drizzle-orm';
import { db, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { ValidationError, NotFoundError, AppError } from '../utils/errors.js';
import { BudgetExecution } from './budgetExecution.js';
import { redact, SENDERS } from '../capture/parser.js';
import { serialize } from '../utils/serializer.js';

// Detected Transactions (ADR 0078): bank SMS / email suggestions. Nothing here
// moves money until confirm(), which goes through BudgetExecution like a manual entry.

const SOURCES = ['sms', 'gmail', 'notification'];
const MERGE_WINDOW_MS = 10 * 60_000;
const MAX_BATCH = 50;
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
    snippet: redact(d.snippet || '')
  };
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
    .select({ id: s.accounts.id, institution: s.accounts.institution, masked: s.accounts.accountNumberMasked, type: s.accounts.type })
    .from(s.accounts)
    .where(and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)));
}

/** Pure: picks the one account in `rows` these digits point at, or null. */
function resolveAccount(rows, d) {
  if (!d.last4 || !rows?.length) return null;
  let hits = rows.filter((a) => (a.masked || '').replace(/\D/g, '').endsWith(d.last4));
  if (d.instrument === 'card' && hits.some((a) => a.type === 'credit_card')) hits = hits.filter((a) => a.type === 'credit_card');
  if (hits.length > 1 && d.bankCode) {
    const bank = SENDERS.banks.find((b) => b.code === d.bankCode);
    const names = [d.bankCode, bank?.name].filter(Boolean).map((n) => n.toLowerCase());
    const byBank = hits.filter((a) => names.some((n) => (a.institution || '').toLowerCase().includes(n.split(' ')[0])));
    if (byBank.length) hits = byBank;
  }
  return hits.length === 1 ? hits[0].id : null;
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
  return rows.find((r) => (
    (accountId && r.accountId === accountId) ||
    (d.last4 && r.last4 === d.last4) ||
    (d.bankCode && r.bankCode === d.bankCode && !(d.last4 && r.last4))
  )) || null;
}

// `d` is already validated; `getAccounts` loads the user's accounts once per batch, only if needed
async function insertOne(userId, d, getAccounts) {
  const fingerprint = fingerprintOf(d);
  const existing = await db.query.detections.findFirst({
    where: and(eq(s.detections.userId, userId), eq(s.detections.fingerprint, fingerprint))
  });
  if (existing) return { detection: existing, duplicate: true };

  const accountId = d.last4 ? resolveAccount(await getAccounts(), d) : null;
  const twin = await findCrossSourceTwin(userId, d, accountId);
  const [row] = await db
    .insert(s.detections)
    .values({
      ...d,
      userId,
      fingerprint,
      accountId: accountId || twin?.accountId || null,
      status: twin ? 'merged' : 'pending',
      mergedIntoId: twin?.id || null
    })
    .onConflictDoNothing({ target: [s.detections.userId, s.detections.fingerprint] })
    .returning();
  if (row) return { detection: row, duplicate: false };
  // Lost a race with the same detection from another request
  const raced = await db.query.detections.findFirst({
    where: and(eq(s.detections.userId, userId), eq(s.detections.fingerprint, fingerprint))
  });
  return { detection: raced, duplicate: true };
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
    name: str(body.name, 80) || det.counterparty || (det.direction === 'debit' ? 'Bank debit' : 'Bank credit'),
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
      if (!body.otherAccountId) throw new ValidationError('otherAccountId is required for a transfer');
      const [from, to] = det.direction === 'debit' ? [accountId, body.otherAccountId] : [body.otherAccountId, accountId];
      return { kind: 'record', ownAccountId, payload: { ...base, amount, origin: 'transfer', accountId: from, destinationAccountId: to } };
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
    for (const d of parsed) {
      const { detection, duplicate } = await insertOne(userId, d, getAccounts);
      results.push({ ...serialize(detection), duplicate });
    }
    return { detections: results };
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
    return { detections: serialize(rows) };
  },

  /** Logs a pending detection as a spend, income, refund, transfer or mark-paid. Safe to retry. */
  async confirm(userId, id, body = {}) {
    const det = await getOwned(userId, id);
    if (det.status === 'confirmed' && det.transactionId) return { detection: serialize(det), transaction: null, alreadyConfirmed: true };
    if (det.status !== 'pending') throw conflict(det);
    const plan = ledgerPayload(det, body);

    const claimed = await claim(userId, det, 'confirmed');
    if (!claimed) throw conflict(await getOwned(userId, id));
    // confirm() runs in one DB transaction (see bottom): if the ledger write fails,
    // the claim rolls back with it and the detection stays pending.
    const tx = plan.kind === 'pay'
      ? await BudgetExecution.markTransactionPaid(userId, plan.transactionId, plan.payload)
      : await BudgetExecution.recordGlobalTransaction(userId, plan.payload);
    const txId = tx?.id || tx?.transaction?.id || null;
    const [done] = await db
      .update(s.detections)
      .set({ transactionId: txId, accountId: plan.ownAccountId || det.accountId, updatedAt: new Date() })
      .where(eq(s.detections.id, det.id))
      .returning();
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
