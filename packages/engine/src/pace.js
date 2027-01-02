/** Day-to-day (unplanned) spends in a period's transactions, in minor units. */
function unplannedAmounts(transactions) {
  return (transactions || [])
    .filter((tx) => {
      if (tx.isIncome) return false;
      if (['held_in', 'held_return', 'lent_out', 'lent_repaid'].includes(tx.origin)) return false;
      if (Number(tx.amount) <= 0) return false;
      // Pending debits are real outflows already committed, so they count toward pace
      if (tx.status && tx.status !== 'successful' && tx.status !== 'pending') return false;
      if (tx.origin === 'spot') return true;
      if (!tx.plannedItemId && tx.origin !== 'planned' && tx.origin !== 'goal') return true;
      return false;
    })
    .map((tx) => Math.round(Number(tx.amount)));
}

/**
 * Daily day-to-day spending rate over `days`. One-off spikes are capped at the
 * 90th percentile so a single big purchase does not set the pace for the month.
 * shortcut: the cap needs 5+ spends to mean anything; below that amounts are used as-is.
 * @param {Array<object>} transactions
 * @param {number} days
 * @returns {number} minor units per day
 */
export function unplannedDailyRate(transactions, days) {
  const amounts = unplannedAmounts(transactions);
  let cap = Infinity;
  if (amounts.length >= 5) {
    const sorted = [...amounts].sort((a, b) => a - b);
    cap = sorted[Math.ceil(0.9 * sorted.length) - 1];
  }
  const total = amounts.reduce((sum, a) => sum + Math.min(a, cap), 0);
  return Math.round(total / Math.max(1, days));
}

/** The middle value. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * The day-to-day rate to expect from here on: this period's own rate blended with the median of
 * past periods, leaning on history early on, when a few days of data say little.
 * @param {object} p
 * @param {Array<object>} p.transactions - this period's
 * @param {number} p.daysPassed
 * @param {number} p.daysInMonth
 * @param {number[]} [p.history] - past periods' rates, minor units a day
 * @param {number} [p.minDays=1] - without history, spread the spending over at least this many days
 */
export function blendPace({ transactions, daysPassed, daysInMonth, history = [], minDays = 1 }) {
  const past = (Array.isArray(history) ? history : []).map(Number).filter((r) => Number.isFinite(r) && r >= 0);
  const current = unplannedDailyRate(transactions, past.length > 0 ? daysPassed : Math.max(minDays, daysPassed));
  const historyWeight = past.length > 0 ? 1 - Math.min(1, daysPassed / daysInMonth) : 0;
  const rate = Math.round((1 - historyWeight) * current + historyWeight * (past.length > 0 ? median(past) : 0));
  return { rate, history: past };
}
