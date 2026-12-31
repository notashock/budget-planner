/** Part of every leftover stays free to spend: a tenth of it, and never under ₹500 (minor units). */
export const FREE_GAP = { share: 0.1, least: 50000 };

const RUPEE = 100;
const toInt = (v) => Math.round(Number(v) || 0);
const wholeRupees = (v) => Math.floor(v / RUPEE) * RUPEE;

/**
 * The next month's minimum balance: this month's, raised by what was left over above it, less the
 * gap that stays free. It is never lowered here, only by the user.
 * @param {object} p
 * @param {number} p.current - the month's minimum balance
 * @param {number} p.closing - bank and wallet money at the month's end
 * @param {number} [p.owed=0] - part of that money already promised (held for others, bills, goals)
 */
export function growMinimumBalance({ current = 0, closing = 0, owed = 0 }) {
  const left = toInt(closing) - Math.max(0, toInt(owed)) - toInt(current);
  const gap = Math.max(FREE_GAP.least, Math.ceil(left * FREE_GAP.share));
  const raise = Math.max(0, wholeRupees(left - gap));
  return { raise, minimumBalance: toInt(current) + raise };
}

/**
 * Which accounts the month's savings sit in (ADR 0104). An account's own minimum balance is the most it
 * keeps of them, and it can't keep more than it has. Savings too small to fill every account are shared
 * in proportion. What fits in none is `rest`, so the amounts and `rest` always add up to `savings`.
 * @param {object} p
 * @param {number} p.savings - the overall minimum balance, or the part of it that is covered today
 * @param {Array} p.accounts - banks and wallets: id, name, minimumBalance, balance
 * @returns {{ accounts: Array<{ id, name, amount: number, cap: number }>, rest: number }} accounts with a minimum only
 */
export function splitSavings({ savings = 0, accounts = [] }) {
  const total = Math.max(0, toInt(savings));
  const rows = accounts
    .map((a) => ({ id: a.id, name: a.name, cap: Math.max(0, toInt(a.minimumBalance)), balance: toInt(a.balance) }))
    .filter((a) => a.cap > 0)
    .map(({ balance, ...a }) => ({ ...a, room: Math.max(0, Math.min(a.cap, balance)) }));
  const room = rows.reduce((sum, a) => sum + a.room, 0);
  const isFull = total >= room;
  const shared = rows.map((a) => ({ ...a, amount: isFull ? a.room : wholeRupees((a.room * total) / room) }));
  let rest = total - shared.reduce((sum, a) => sum + a.amount, 0);
  if (!isFull) {
    // Rupees lost to rounding go to the first accounts with room
    shared.forEach((a) => {
      const extra = Math.min(rest, a.room - a.amount);
      a.amount += extra;
      rest -= extra;
    });
  }
  return { accounts: shared.map(({ id, name, amount, cap }) => ({ id, name, amount, cap })), rest };
}
