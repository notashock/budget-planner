/** The minimum balance grows in whole thousands (minor units); smaller change stays free to spend. */
export const MINIMUM_BALANCE_STEP = 100000;

/**
 * The next month's minimum balance: this month's, raised by what was left over above it.
 * It is never lowered here, only by the user.
 * @param {object} p
 * @param {number} p.current - the month's minimum balance
 * @param {number} p.closing - bank and wallet money at the month's end
 * @param {number} [p.owed=0] - part of that money already promised (held for others, bills, goals)
 */
export function growMinimumBalance({ current = 0, closing = 0, owed = 0 }) {
  const left = Math.round(closing) - Math.max(0, Math.round(owed)) - Math.round(current);
  const raise = Math.max(0, Math.floor(left / MINIMUM_BALANCE_STEP) * MINIMUM_BALANCE_STEP);
  return { raise, minimumBalance: Math.round(current) + raise };
}
