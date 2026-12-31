import { ValidationError } from '../utils/errors.js';
import { grownMinimumBalance } from './minimumBalance.js';
import { loadCycleState } from './openCycle.js';

export { SALARY_WINDOW_DAYS, addDays, windowFor, expectedPayday } from './openCycle.js';

const parts = (dateIso) => dateIso.split('-').map(Number);

/**
 * The user's next salary window, around the payday their past salaries point to. Null when no salary has
 * been credited yet (the first one is logged at setup and has no window).
 * `minimumBalance` is what logging it now sets (ADR 0084); null while it can't be logged.
 */
export async function getSalaryWindow(userId) {
  const { months, current, lastPaid, next, template, today } = await loadCycleState(userId);
  if (!next) return null;
  const open = current || months.find((m) => !m.isClosed);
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
