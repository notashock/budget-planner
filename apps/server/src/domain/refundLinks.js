import { eq, and, isNotNull } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { isLinkedRefund } from '@budget/engine';

/** Every settled refund that names its spend. Few rows, so it is read next to the entries, not after them. */
export const loadLinkedRefunds = (userId) => db.query.transactions.findMany({
  where: and(
    eq(s.transactions.userId, userId),
    eq(s.transactions.status, 'successful'),
    isNotNull(s.transactions.refundTargetTransactionId)
  )
});

/**
 * Gives each spend its refunds as `refunds`, also those from another month, so the apps can show it at
 * its net amount. A spend never refunded has no such field. Amounts stay as saved.
 */
export function attachRefunds(transactions, linkedRefunds) {
  const bySpend = Map.groupBy(linkedRefunds.filter(isLinkedRefund), (r) => r.refundTargetTransactionId);
  return bySpend.size === 0 ? transactions : transactions.map((t) => (bySpend.has(t.id) ? { ...t, refunds: bySpend.get(t.id) } : t));
}
