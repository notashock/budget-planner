import { and, desc, eq, gt, inArray, ne } from 'drizzle-orm';
import { trainCategoryModel } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';

const MAX_ENTRIES = 1000;
const SKIPPED = ['other', 'general', 'refund', 'transfer'];
const teaches = (r) => r.name.trim() && r.name !== 'Expense' && r.category && !SKIPPED.includes(r.category.trim().toLowerCase());

export const CategoryService = {
  /**
   * What this user's category model learns from (ADR 0095): their own spends and
   * plans with the category each has now, and the payee of every bank SMS they
   * logged. Oldest answer first, so an edited category is the latest lesson.
   * @returns {Promise<Array<{ name: string, category: string, at: string }>>}
   */
  async entries(userId) {
    const columns = { category: s.transactions.category, at: s.transactions.date, updatedAt: s.transactions.updatedAt };
    const [spends, payees] = await Promise.all([
      db.select({ name: s.transactions.name, ...columns })
        .from(s.transactions)
        .where(and(
          eq(s.transactions.userId, userId),
          eq(s.transactions.isIncome, false),
          ne(s.transactions.status, 'cancelled'),
          inArray(s.transactions.origin, ['spot', 'planned']),
          gt(s.transactions.amount, 0)
        ))
        .orderBy(desc(s.transactions.updatedAt))
        .limit(MAX_ENTRIES),
      db.select({ name: s.detections.counterparty, savedAs: s.transactions.name, ...columns })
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
    const renamed = payees.filter((p) => p.name.trim().toLowerCase() !== p.savedAs.trim().toLowerCase());
    return [...spends, ...renamed]
      .filter(teaches)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_ENTRIES)
      .reverse()
      .map(({ name, category, at }) => ({ name, category, at }));
  },

  /** The user's model, built fresh from their entries (a few milliseconds). */
  async model(userId) {
    return trainCategoryModel(await CategoryService.entries(userId));
  }
};
