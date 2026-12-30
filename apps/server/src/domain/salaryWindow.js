import { ValidationError } from '../utils/errors.js';
import { dayInMonth } from './recurringPlans.js';
import { grownMinimumBalance } from './minimumBalance.js';
import { loadCycleState } from './openCycle.js';

export { SALARY_WINDOW_DAYS, addDays, windowFor } from './openCycle.js';

const parts = (dateIso) => dateIso.split('-').map(Number);
const daysBetween = (a, b) => { const [ay, am, ad] = parts(a); const [by, bm, bd] = parts(b); return Math.abs(Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000; };

/**
 * The payday after a salary that landed on [lastIso]: the schedule's credit day in the
 * month after, clamped to month end (31 -> 30 Nov). The month is the one whose payday is
 * nearest a month after the last salary, so an early (28 Nov) or late (2 Dec) payout for a
 * 30 Nov payday still points at 30 Dec. With no credit day, one month after the last salary.
 */
export function expectedPayday(lastIso, creditDay) {
  const [y, m, d] = parts(lastIso);
  const monthLater = dayInMonth(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, d);
  if (!creditDay) return monthLater;
  let best = null;
  for (let k = 0; k <= 2; k += 1) {
    const mm = ((m - 1 + k) % 12) + 1;
    const yy = y + Math.floor((m - 1 + k) / 12);
    const c = dayInMonth(yy, mm, creditDay);
    if (c > lastIso && (!best || daysBetween(c, monthLater) < daysBetween(best, monthLater))) best = c;
  }
  return best;
}

/**
 * The user's next salary window, around the payday their past salaries point to. Null when no salary has
 * been credited yet (the first one is logged at setup and has no window).
 * `minimumBalance` is what logging it now sets (ADR 0084); null while it can't be logged.
 */
export async function getSalaryWindow(userId) {
  const { months, lastPaid, next, template, today } = await loadCycleState(userId);
  if (!next) return null;
  const open = months.find((m) => !m.isClosed);
  return {
    lastCreditedDate: lastPaid,
    ...next,
    minimumBalance: open && next.state !== 'before' ? await grownMinimumBalance(userId, open) : null,
    today,
    amount: template?.amount || open?.incomeAmount || 0,
    accountId: template?.receivingAccountId || open?.salaryAccountId || null,
    period: open ? { year: open.year, month: open.month, isSalaryCredited: Boolean(open.isSalaryCredited) } : null
  };
}

/**
 * Throws unless [date] can be logged as the next salary: inside the window, or after it
 * when the user confirmed a late salary ([late]); never before it, never after today.
 */
export function assertInWindow(win, date, late) {
  if (!win) return;
  const when = (d) => { const [y, m, dd] = parts(d); return `${dd} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`; };
  if (win.state === 'before') throw new ValidationError(`Next salary can be logged from ${when(win.opensOn)}`);
  if (date > win.today) throw new ValidationError('A salary cannot be logged before it arrives');
  if (date <= win.lastCreditedDate || date < win.opensOn) {
    throw new ValidationError(`The salary date must be between ${when(win.opensOn)} and today`);
  }
  if (win.state === 'late' && !late) {
    throw new ValidationError(`Your salary was due by ${when(win.closesOn)}. Confirm it came late to log it.`);
  }
}
