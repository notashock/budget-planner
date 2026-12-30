/**
 * What an investment or asset cost, is worth and gave back, from the entries linked to it (ADR 0100).
 * Nothing is stored twice: editing or deleting an entry changes these figures by itself.
 *
 * An entry's `holdingRole` is one of:
 *   buy     money put in                      (a spend, invested)
 *   back    money that was put in, returned   (a negative spend: less invested)
 *   gain    what a sale paid on top of that   (income)
 *   payout  interest, dividend or rent        (income; the holding stays as it is)
 */

const toInt = (v) => Math.round(Number(v) || 0);
const time = (v) => (v ? new Date(v).getTime() : null);

/**
 * @param {object} holding - value (as last typed), valueSetAt, cost (paid outside the linked entries; null when unknown), closedMoveId
 * @param {Array} entries - the settled entries linked to it
 * @returns {{ value, putIn, inIt, gotBack, paid, gain, isClosed }} `inIt` is the part of what was put in
 *   that is still there. `putIn`, `inIt` and `gain` are null when the cost is not known.
 */
export function measureHolding(holding, entries = []) {
  const total = (roles, list = entries) => list.filter((t) => roles.includes(t.holdingRole)).reduce((n, t) => n + Math.abs(toInt(t.amount)), 0);
  const isClosed = Boolean(holding.closedMoveId) && entries.some((t) => t.holdingMoveId === holding.closedMoveId);
  // A value typed today already has the earlier entries in it
  const setAt = time(holding.valueSetAt);
  const since = entries.filter((t) => t.holdingAt && (setAt === null || time(t.holdingAt) > setAt));
  const value = isClosed ? 0 : Math.max(0, toInt(holding.value) + total(['buy'], since) - total(['back', 'gain'], since));
  const gotBack = total(['back', 'gain']);
  const paid = total(['payout']);
  const isKnown = holding.cost !== null && holding.cost !== undefined;
  const putIn = isKnown ? toInt(holding.cost) + total(['buy']) : null;
  return {
    value,
    putIn,
    inIt: isKnown ? Math.max(0, putIn - total(['back'])) : null,
    gotBack,
    paid,
    gain: isKnown ? value + gotBack + paid - putIn : null,
    isClosed
  };
}

/**
 * How money taken out splits into what had been put in and the gain on it. Selling part of a holding
 * returns the same part of its cost. With the cost unknown there is no gain to tell.
 * @param {{ value: number, inIt: number|null }} measured - before the sale
 */
export function splitSale({ value, inIt }, amount, isAll = false) {
  const got = Math.max(0, toInt(amount));
  if (inIt === null) return { back: got, gain: 0 };
  const cost = isAll || got >= value ? inIt : Math.round((inIt * got) / value);
  const back = Math.min(got, cost);
  return { back, gain: got - back };
}
