import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { unplannedDailyRate } from '@budget/engine';
import { db } from '../db/index.js';
import * as schema from '../db/schema.js';

const DAY_MS = 24 * 60 * 60 * 1000;
function periodDays(m) {
  if (m.startDate && m.endDate) {
    return Math.round((Date.parse(`${m.endDate}T00:00:00Z`) - Date.parse(`${m.startDate}T00:00:00Z`)) / DAY_MS) + 1;
  }
  return new Date(Date.UTC(Number(m.year), Number(m.month), 0)).getUTCDate();
}

/**
 * Day-to-day spending rates of the periods in `months`, in minor units a day. A period with
 * nothing logged is missing data, not zero spending, so it is left out.
 */
export function burnRates(months, transactions, exceptAccountIds = []) {
  return months
    .map((m) => {
      const own = transactions.filter((t) => t.monthId === m.id);
      if (own.length === 0) return null;
      return unplannedDailyRate(own.filter((t) => t.origin !== 'transfer' && !exceptAccountIds.includes(t.accountId)), periodDays(m));
    })
    .filter((r) => r !== null);
}

/**
 * Daily day-to-day spending rates of the user's last `count` periods before
 * `month`, newest first. The recommender blends their median with this
 * period's pace (upgrade plan Phase 2).
 * @returns {Promise<number[]>} minor units per day
 */
export async function loadBurnHistory(userId, month, count = 3) {
  const prior = await db.query.months.findMany({
    where: and(
      eq(schema.months.userId, userId),
      or(
        lt(schema.months.year, month.year),
        and(eq(schema.months.year, month.year), lt(schema.months.month, month.month))
      )
    ),
    orderBy: [desc(schema.months.year), desc(schema.months.month)],
    limit: count
  });
  if (prior.length === 0) return [];
  const txs = await db.query.transactions.findMany({
    where: and(eq(schema.transactions.userId, userId), inArray(schema.transactions.monthId, prior.map((m) => m.id)))
  });
  return burnRates(prior, txs);
}
