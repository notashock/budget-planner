import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { ValidationError } from '../utils/errors.js';

/** The rules an entry linked to a holding keeps wherever it is edited or deleted (ADR 0101). */

const isSaleRow = (tx) => tx.holdingRole === 'back' || tx.holdingRole === 'gain';

/** What an ordinary edit may change on a linked entry. Its category never does, so it is left out of the answer. */
export function holdingEditOf(tx, payload) {
  if (!tx.holdingId) return payload;
  const { category: _category, tag: _tag, ...rest } = payload;
  const amount = rest.amount === undefined ? tx.amount : Math.round(Number(rest.amount));
  const isStillPaid = (rest.status ?? tx.status) === tx.status && rest.isPaid !== false;
  const isStillIncome = Boolean(rest.isIncome ?? tx.isIncome) === tx.isIncome;
  if (!isStillPaid || !isStillIncome || amount === 0 || (amount > 0) !== (tx.amount > 0)) {
    throw new ValidationError('This entry belongs to an investment or asset. Delete it to log it as something else.');
  }
  // A sale is two rows that only change together
  const moves = amount !== tx.amount
    || (rest.date && String(rest.date).slice(0, 10) !== tx.date)
    || (rest.accountId !== undefined && rest.accountId !== tx.accountId);
  if (tx.holdingMoveId && isSaleRow(tx) && moves) throw new ValidationError('Edit this sale from its investment or asset on Wealth.');
  return rest;
}

export function assertNotHoldingEntry(tx, what) {
  if (tx?.holdingId) throw new ValidationError(`This entry belongs to an investment or asset, so it can't be ${what}.`);
}

/** After an entry is deleted: the rest of its sale goes too, and a holding that was only that entry. */
export async function afterHoldingEntryDeleted(userId, deleted) {
  if (!deleted.holdingId) return;
  const t = s.transactions;
  if (deleted.holdingMoveId) await db.delete(t).where(and(eq(t.userId, userId), eq(t.holdingMoveId, deleted.holdingMoveId)));
  const own = and(eq(s.holdings.id, deleted.holdingId), eq(s.holdings.userId, userId));
  const holding = await db.query.holdings.findFirst({ where: own });
  // A value or cost typed by the user is theirs to delete
  if (!holding || holding.valueSetAt || holding.cost !== 0 || holding.value !== 0) return;
  if (await db.$count(t, and(eq(t.userId, userId), eq(t.holdingId, holding.id))) === 0) await db.delete(s.holdings).where(own);
}

/** Puts entries into a holding, a refund as money back. */
export async function linkRows(rows, holdingId, holdingAt = null) {
  const idsOf = (isRefund) => rows.filter((r) => (r.amount < 0) === isRefund).map((r) => r.id);
  for (const [holdingRole, ids] of [['buy', idsOf(false)], ['back', idsOf(true)]]) {
    if (ids.length > 0) await db.update(s.transactions).set({ holdingId, holdingRole, holdingAt }).where(inArray(s.transactions.id, ids));
  }
}
