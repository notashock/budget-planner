import { isPassThrough } from './simulatorParts.js';
import { daysBetween } from './cardPayability.js';
import { getDaysInMonth, formatDate } from './calendar.js';
import { median } from './pace.js';

/** A cycle whose entries start later than this share of it was not recorded in full, and is no guide. */
const LATEST_START = 0.2;

/**
 * What came in and went out of the bank accounts in each past cycle, day by day, as running totals.
 * Spending is everything paid from an account: bills, everyday spending and investing. Card swipes are
 * paid by the card's bill, so they are left out, like transfers and money held for or lent to others.
 * @param {Array<object>} months - past cycles; a salary kept only on the cycle counts on its credit day
 * @param {Array<object>} transactions - their entries
 * @param {string[]} [exceptAccountIds] - the cards
 * @returns {Array<{ income: number[], spent: number[] }>} the cycles recorded in full, in the order given
 */
export function listPastCycles(months, transactions, exceptAccountIds = []) {
  const cards = new Set(exceptAccountIds.map(String));
  return months.flatMap((m) => {
    const start = m.startDate || formatDate(m.year, m.month, 1);
    const end = m.endDate || formatDate(m.year, m.month, getDaysInMonth(m.year, m.month));
    const length = Math.max(1, daysBetween(start, end) + 1);
    const dayOf = (date) => Math.min(length - 1, Math.max(0, daysBetween(start, date)));
    const own = transactions.filter((t) => t.monthId === m.id && t.date && t.status === 'successful');
    if (own.length === 0 || Math.min(...own.map((t) => dayOf(t.date))) > length * LATEST_START) return [];

    const income = new Array(length).fill(0);
    const spent = new Array(length).fill(0);
    own.forEach((t) => {
      if (t.origin === 'transfer' || t.destinationAccountId || isPassThrough(t) || cards.has(String(t.accountId))) return;
      // A refund linked to its spend is a negative amount, so it lowers the spending
      (t.isIncome ? income : spent)[dayOf(t.date)] += Math.round(Number(t.amount) || 0);
    });
    if (m.isSalaryCredited && !own.some((t) => t.origin === 'salary')) {
      income[dayOf(m.incomeCreditDate || start)] += Math.round(Number(m.incomeAmount) || 0);
    }
    const addUp = (days) => {
      let total = 0;
      return days.map((v) => { total += v; return total; });
    };
    return [{ income: addUp(income), spent: addUp(spent) }];
  });
}

/**
 * What to expect by day `days` of a cycle, `whole` cycles later: the middle of what past cycles had by then.
 * @param {Array<{ income: number[], spent: number[] }>} cycles
 * @param {'income'|'spent'} kind
 */
export function expectFromPast(cycles, kind, { whole = 0, days }) {
  return Math.max(0, median(cycles.map((c) => {
    const byDay = c[kind];
    return whole * byDay[byDay.length - 1] + (days > 0 ? byDay[Math.min(days, byDay.length) - 1] : 0);
  })));
}
