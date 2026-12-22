import { and, eq } from 'drizzle-orm';
import { db, withTransaction } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { NotFoundError } from '../utils/errors.js';
import { BudgetExecution } from './budgetExecution.js';
import { TransferService } from './transferService.js';

/**
 * "Change type": saves the new entry and deletes the one it replaces as one step, so a
 * failure in either leaves the original as it was. body.replaces is
 * { transactionId } or, for a move, { transferId }; without it this is a plain save.
 * @param {string} userId
 * @param {object} body - The request body
 * @param {(entry: object) => Promise<object>} save - Saves the new entry
 */
export async function saveReplacing(userId, body, save) {
  const { replaces, ...entry } = body || {};
  if (!replaces) return save(entry);
  return withTransaction(async () => {
    const saved = await save(entry);
    if (replaces.transferId) {
      await TransferService.deleteTransfer(userId, replaces.transferId);
    } else {
      // deleteTransaction accepts an entry that is already gone; here that would add a second one
      const original = isValidUuid(replaces.transactionId) && await db.query.transactions.findFirst({
        where: and(eq(s.transactions.id, replaces.transactionId), eq(s.transactions.userId, userId))
      });
      if (!original) throw new NotFoundError('The entry you are changing no longer exists.');
      await BudgetExecution.deleteTransaction(userId, original.id);
    }
    return saved;
  });
}
