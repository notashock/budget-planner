import { and, eq, isNotNull, inArray } from 'drizzle-orm';
import { getFundInputs, getMoneyPattern, measureHolding } from '@budget/engine';
import { db, savepoint } from '../db/index.js';
import * as s from '../db/schema.js';
import { safeError } from '../utils/safeError.js';
import { todayIso } from '../utils/clock.js';
import { monthInForce } from './monthHelpers.js';
import { settledByCategory } from './reportsExecution.js';

/** Fixed deposits count towards the emergency fund, at what they are worth now. */
async function loadDeposits(userId) {
  const deposits = await db.query.holdings.findMany({
    where: and(eq(s.holdings.userId, userId), eq(s.holdings.kind, 'investment'), eq(s.holdings.type, 'deposit'))
  });
  if (deposits.length === 0) return [];
  const t = s.transactions;
  const linked = Map.groupBy(await db.query.transactions.findMany({
    columns: { id: true, amount: true, date: true, holdingId: true, holdingRole: true, holdingMoveId: true, holdingAt: true },
    where: and(eq(t.userId, userId), eq(t.status, 'successful'), isNotNull(t.holdingId), inArray(t.holdingId, deposits.map((h) => h.id)))
  }), (e) => e.holdingId);
  return deposits.map((h) => ({ ...h, ...measureHolding(h, linked.get(h.id)) })).filter((h) => !h.isClosed);
}

/**
 * What Plan needs to say how full the emergency fund is, from the same rules as Wealth (ADR 0108).
 * Null when it can't be sized, or read: the plan shows its savings without it.
 * @param {Array} periods - listOpenCycles' answer
 * @param {number} [balance] - the money in all accounts now, for the month in force
 */
export async function loadFundInputs(userId, periods, balance) {
  try {
    const [entries, holdings] = await savepoint(() => Promise.all([settledByCategory(userId, null), loadDeposits(userId)]));
    return getFundInputs({
      pattern: getMoneyPattern({ entries, periods, today: todayIso() }),
      expectedIncome: monthInForce(periods)?.incomeAmount ?? 0,
      holdings,
      balance
    });
  } catch (err) {
    console.warn('[Plan] Could not size the emergency fund:', safeError(err).message || safeError(err));
    return null;
  }
}
