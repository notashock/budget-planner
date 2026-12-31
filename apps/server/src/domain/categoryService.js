import { and, desc, eq, gt, inArray, isNull, ne } from 'drizzle-orm';
import { trainCategoryModel, trainPaymentModel } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';

const MAX_ENTRIES = 1000;
const SKIPPED = ['other', 'general', 'refund', 'transfer'];
const NOT_A_SOURCE = ['salary', 'income'];
/** What an entry from a bank message is called when the bank named nobody and the user typed nothing. */
export const UNNAMED = { debit: 'Bank debit', credit: 'Bank credit' };
const nameOf = (name) => (name.trim() === UNNAMED.debit ? '' : name.trim());
const teaches = (r) => r.name !== 'Expense' && r.category && !SKIPPED.includes(r.category.trim().toLowerCase());

/**
 * The user's labelled spends and the payees they renamed, each as it stands now. Oldest answer
 * first. `name` is '' for a payment whose bank named nobody.
 */
async function answers(userId) {
  const columns = { category: s.transactions.category, amount: s.transactions.amount, accountId: s.transactions.accountId, at: s.transactions.date, updatedAt: s.transactions.updatedAt };
  const [spends, payees] = await Promise.all([
    db.select({ name: s.transactions.name, createdAt: s.transactions.createdAt, ...columns })
      .from(s.transactions)
      .where(and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.isIncome, false),
        ne(s.transactions.status, 'cancelled'),
        inArray(s.transactions.origin, ['spot', 'planned']),
        isNull(s.transactions.holdingId),
        gt(s.transactions.amount, 0)
      ))
      .orderBy(desc(s.transactions.updatedAt))
      .limit(MAX_ENTRIES),
    db.select({ name: s.detections.counterparty, savedAs: s.transactions.name, createdAt: s.detections.receivedAt, ...columns })
      .from(s.detections)
      .innerJoin(s.transactions, eq(s.transactions.id, s.detections.transactionId))
      .where(and(
        eq(s.detections.userId, userId),
        eq(s.detections.status, 'confirmed'),
        eq(s.detections.direction, 'debit'),
        eq(s.transactions.isIncome, false),
        ne(s.transactions.status, 'cancelled'),
        inArray(s.transactions.origin, ['spot', 'planned'])
      ))
      .orderBy(desc(s.transactions.updatedAt))
      .limit(MAX_ENTRIES)
  ]);
  // A payee kept as the entry's name is already among the spends
  const renamed = payees.filter((p) => nameOf(p.name).toLowerCase() !== nameOf(p.savedAs).toLowerCase());
  return [...spends, ...renamed]
    .map((r) => ({ ...r, name: nameOf(r.name) }))
    .filter(teaches)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_ENTRIES)
    .reverse();
}

/** A time only when it is the payment's own: an entry typed in days later says nothing about the hour. */
function timeOf(row) {
  const at = new Date(row.createdAt);
  return new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 10) === row.at ? at.toISOString() : null;
}

export const CategoryService = {
  /**
   * What this user's category model learns from (ADR 0095): their own spends and
   * plans with the category each has now, and the payee of every bank SMS they
   * logged. Oldest answer first, so an edited category is the latest lesson.
   * @returns {Promise<Array<{ name: string, category: string, at: string }>>}
   */
  async entries(userId) {
    return (await answers(userId)).filter((r) => r.name).map(({ name, category, at }) => ({ name, category, at }));
  },

  /**
   * Where this user's money came from besides the salary, oldest first: the sources they use, for
   * the income form's chips and suggestions. What a holding paid is logged with the holding.
   */
  async incomes(userId) {
    const t = s.transactions;
    const rows = await db.select({ name: t.name, category: t.category, at: t.date })
      .from(t)
      .where(and(
        eq(t.userId, userId), eq(t.isIncome, true), eq(t.status, 'successful'), eq(t.origin, 'spot'), gt(t.amount, 0), isNull(t.holdingId)
      ))
      .orderBy(desc(t.date), desc(t.createdAt))
      .limit(MAX_ENTRIES);
    return rows.filter((r) => r.name.trim() && teaches(r) && !NOT_A_SOURCE.includes(r.category.trim().toLowerCase())).reverse();
  },

  /**
   * The user's models, built fresh from their entries (a few milliseconds): `words` reads what a
   * payment is called (ADR 0095), `payments` the payee, amount, account and time together (ADR 0106).
   */
  async models(userId) {
    const rows = await answers(userId);
    return {
      words: trainCategoryModel(rows),
      payments: trainPaymentModel(rows.map((r) => ({ payee: r.name, amount: r.amount, accountId: r.accountId, paidAt: timeOf(r), label: r.category, at: r.at })))
    };
  }
};
