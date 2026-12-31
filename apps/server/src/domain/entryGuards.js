import { and, eq } from 'drizzle-orm';
import { getRefundedAmount } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { ValidationError } from '../utils/errors.js';
import { assertNotHoldingEntry } from './holdingLinks.js';

const rupees = (minor) => (Math.abs(minor) / 100).toFixed(2);

/** Closed months are read-only, for transfers too. */
export async function assertMonthOpen(userId, monthId, what) {
  if (!monthId) return;
  const month = await db.query.months.findFirst({ where: and(eq(s.months.id, monthId), eq(s.months.userId, userId)) });
  if (month?.isClosed) {
    throw new ValidationError(`Cannot ${what} in a closed review period. Review periods are strictly read-only.`);
  }
}

/** A refund that names a spend must name one that exists, or it would be saved with no link. */
export async function assertRefundTargetExists(userId, { refundTargetTransactionId: targetId } = {}) {
  if (!targetId) return;
  const target = isValidUuid(String(targetId))
    ? await db.query.transactions.findFirst({ where: and(eq(s.transactions.id, targetId), eq(s.transactions.userId, userId)) })
    : null;
  if (!target) throw new ValidationError('The spend this refund is for no longer exists. Pick another one or leave it unlinked.');
  assertNotHoldingEntry(target, 'refunded. Log it as money taken out');
}

/** What has been refunded on a spend so far. */
async function refundedOn(userId, tx) {
  if (tx.isIncome || !(tx.amount > 0)) return 0;
  const refunds = await db.query.transactions.findMany({
    where: and(eq(s.transactions.refundTargetTransactionId, tx.id), eq(s.transactions.userId, userId))
  });
  return getRefundedAmount(tx.id, refunds);
}

/** A spend can't be edited to less than what was already refunded on it, nor turned into something else. */
export async function assertEditKeepsRefunds(userId, tx, payload) {
  const newAmount = payload.amount !== undefined ? Math.round(Number(payload.amount)) : tx.amount;
  const staysSpend = !payload.isIncome && (payload.status === undefined || payload.status === tx.status) && payload.isPaid !== false;
  if (newAmount >= tx.amount && staysSpend) return;
  const refunded = await refundedOn(userId, tx);
  if (refunded > 0 && (!staysSpend || newAmount < refunded)) {
    throw new ValidationError(`${rupees(refunded)} of this spend was refunded, so it can't be changed to less than that. Edit or delete the refund first.`);
  }
}

/** Deleting a refunded spend would leave its refund adding money that was never spent. */
export async function assertDeleteKeepsRefunds(userId, tx) {
  const refunded = await refundedOn(userId, tx);
  if (refunded > 0) throw new ValidationError(`${rupees(refunded)} of this spend was refunded. Delete the refund first.`);
}

/** Money that has moved must name the account it moved in: without one it drops out of every balance. */
export function assertKeepsAccount(tx, payload) {
  const staysSettled = payload.status ? payload.status === 'successful' : (payload.isPaid ?? tx.status === 'successful');
  if (staysSettled && payload.accountId !== undefined && !payload.accountId) throw new ValidationError('Choose an account for this entry');
}
