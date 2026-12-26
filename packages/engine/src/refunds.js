/**
 * Refunds linked to a recorded spend (ADR 0062).
 *
 * A spend can be refunded in parts: each refund is its own transaction with a
 * negative amount and `refundTargetTransactionId` pointing at the spend. What
 * can still be refunded is the spend's amount minus every refund already linked
 * to it, never the spend's original amount on its own.
 */

const idOf = (t) => String(t?.id ?? t?._id ?? '');

/**
 * Total (positive, in minor units) already refunded against a spend.
 * @param {string} targetId - the spend's id
 * @param {Array<object>} transactions
 * @param {{ excludeId?: string }} [options] - leave out one refund (the one being edited)
 */
export function getRefundedAmount(targetId, transactions, options = {}) {
  if (!targetId) return 0;
  const target = String(targetId);
  const exclude = options.excludeId != null ? String(options.excludeId) : null;
  return (transactions || []).reduce((sum, t) => {
    if (!t || String(t.refundTargetTransactionId ?? '') !== target) return sum;
    if (exclude && idOf(t) === exclude) return sum;
    const amount = Number(t.amount) || 0;
    return amount < 0 ? sum + Math.abs(amount) : sum;
  }, 0);
}

/**
 * How much of a spend can still be refunded (minor units, never below 0).
 * @param {object} spend - the spend transaction (positive amount)
 * @param {Array<object>} transactions
 * @param {{ excludeId?: string }} [options]
 */
export function getRefundableRemaining(spend, transactions, options = {}) {
  if (!spend) return 0;
  const paid = Math.abs(Number(spend.amount) || 0);
  return Math.max(0, paid - getRefundedAmount(idOf(spend), transactions, options));
}

/** A refund that names the spend it gives money back for. */
export const isLinkedRefund = (t) => Boolean(t?.refundTargetTransactionId) && !t.isIncome && Number(t.amount) < 0;

const isSettled = (t) => t.status === undefined || t.status === 'successful';

/**
 * Spends and their refunds, for showing each spend at its net amount with its refunds under it.
 * A spend may come with `refunds` from the server (one can be in another month than its spend);
 * a refund also in `transactions` is taken from there, so a change not sent yet already counts.
 * @param {Array<object>} transactions
 */
export function linkRefunds(transactions = []) {
  const own = new Map((transactions || []).map((t) => [idOf(t), t]));
  const bySpend = new Map();
  own.forEach((t) => {
    if (!isLinkedRefund(t) || !isSettled(t)) return;
    const spendId = String(t.refundTargetTransactionId);
    bySpend.set(spendId, [...(bySpend.get(spendId) || []), t]);
  });

  /** Oldest first. */
  const refundsOf = (spend) => {
    if (!spend || spend.isIncome || !(Number(spend.amount) > 0)) return [];
    const elsewhere = (spend.refunds || []).filter((r) => !own.has(idOf(r)));
    return [...elsewhere, ...(bySpend.get(idOf(spend)) || [])]
      .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  };

  return {
    refundsOf,
    /** What the entry came to in the end, signed as `amount` is. */
    netAmount: (t) => {
      const amount = Number(t?.amount) || 0;
      const refunds = refundsOf(t);
      return refunds.length === 0 ? amount : Math.max(0, amount - refunds.reduce((sum, r) => sum + Math.abs(Number(r.amount) || 0), 0));
    },
    /** The spend a refund is for, when it is in the list. */
    spendOf: (refund) => (isLinkedRefund(refund) ? own.get(String(refund.refundTargetTransactionId)) : undefined)
  };
}

/**
 * A list for display with every refund right under its spend, marked with `refundOf` (the spend).
 * A refund whose spend is not in the list keeps its own place.
 * @param {Array<object>} list - entries, already filtered and sorted
 * @param {ReturnType<typeof linkRefunds>} links
 */
export function nestRefunds(list, links) {
  const shown = new Set(list.map(idOf));
  return list
    .filter((t) => !(isLinkedRefund(t) && shown.has(String(t.refundTargetTransactionId))))
    .flatMap((t) => [t, ...links.refundsOf(t).map((r) => ({ ...r, refundOf: t }))]);
}
