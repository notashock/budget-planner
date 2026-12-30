import { getDaysInMonth, formatDate } from './calendar.js';

/**
 * The next payday, learned from the salaries already logged (ADR 0099).
 *
 * Employers pay by a rule: a day of the month, the last day, or either moved off a weekend.
 * Every rule is scored on the past paydays, the newest counting most, and the one that was
 * least wrong gives the next date. Until there are three, it is simply the day the user set.
 */

const DAY_MS = 86400000;
/** How many past paydays are looked at, and what each older one counts for. */
const HISTORY = 12;
const FADE = 0.85;
const ENOUGH_TO_LEARN = 3;
/** Two logs closer than this are one payday (a correction, or the salary in two parts). */
const SAME_PAYDAY_DAYS = 15;
/** Days added to a rule's average error, so a more special rule has to earn its place. */
const NOT_SET_DAY = 0.25;
const MOVED_OFF_WEEKEND = 0.1;

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysApart = (a, b) => Math.abs(toMs(a) - toMs(b)) / DAY_MS;

/** A date moved off Saturday or Sunday: to the Friday before or the Monday after. */
function offWeekend(iso, move) {
  const weekday = new Date(toMs(iso)).getUTCDay();
  if (!move || (weekday !== 0 && weekday !== 6)) return iso;
  const days = move === 'before' ? (weekday === 6 ? -1 : -2) : (weekday === 6 ? 2 : 1);
  return toIso(toMs(iso) + days * DAY_MS);
}

/** The rule's payday in the month [offset] months from the one [iso] is in. */
function paydayIn(rule, iso, offset) {
  const [y, m] = iso.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1 + offset, 1));
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth() + 1;
  return offWeekend(formatDate(year, month, Math.min(rule.day, getDaysInMonth(year, month))), rule.move);
}

const missedBy = (rule, iso) => Math.min(...[-1, 0, 1].map((k) => daysApart(paydayIn(rule, iso, k), iso)));

/** One month after a date, clamped to the month's end. */
function monthAfter(iso) {
  return paydayIn({ day: Number(iso.slice(8)), move: null }, iso, 1);
}

/** Past paydays, newest first, one per salary. */
function distinctPaydays(dates) {
  const kept = [];
  for (const d of [...new Set(dates.filter(Boolean))].sort().reverse()) {
    if (kept.length === 0 || daysApart(kept[kept.length - 1], d) >= SAME_PAYDAY_DAYS) kept.push(d);
  }
  return kept.slice(0, HISTORY);
}

/**
 * @param {string[]} paidOn - 'YYYY-MM-DD' of every salary logged, in any order
 * @param {number|null} [setDay] - the salary day the user set (1-31), if any
 * @returns {string|null} the next payday, after the last one; null with no salary logged
 */
export function predictPayday(paidOn = [], setDay = null) {
  const past = distinctPaydays(paidOn);
  if (past.length === 0) return null;
  const last = past[0];
  const base = Number(setDay) || Number(last.slice(8));

  const learns = past.length >= ENOUGH_TO_LEARN;
  const days = new Set(learns ? [base, 31, ...past.map((d) => Number(d.slice(8)))] : [base]);
  let best = null;
  for (const day of days) {
    for (const move of learns ? [null, 'before', 'after'] : [null]) {
      const rule = { day, move };
      let missed = 0;
      let weights = 0;
      past.forEach((d, i) => {
        const weight = FADE ** i;
        missed += weight * missedBy(rule, d);
        weights += weight;
      });
      const cost = missed / weights + (day === base ? 0 : NOT_SET_DAY) + (move ? MOVED_OFF_WEEKEND : 0);
      if (!best || cost < best.cost - 1e-9) best = { rule, cost };
    }
  }

  // The rule's payday nearest a month on, so one paid early or late does not skip a month
  const monthOn = monthAfter(last);
  return [0, 1, 2]
    .map((k) => paydayIn(best.rule, last, k))
    .filter((d) => d > last)
    .sort((a, b) => daysApart(a, monthOn) - daysApart(b, monthOn))[0];
}

/** The reminder starts this many days before the payday, and stays until the salary is logged. */
export const SALARY_REMINDER_DAYS = 3;

/**
 * What the salary reminder says, or null when it is too early.
 * @param {{ expectedDate: string }|null} nextSalary
 * @param {string} today - 'YYYY-MM-DD'
 * @returns {{ title: string, isLate: boolean }|null}
 */
export function getSalaryReminder(nextSalary, today) {
  if (!nextSalary?.expectedDate) return null;
  const days = Math.round((toMs(nextSalary.expectedDate) - toMs(today)) / DAY_MS);
  if (days > SALARY_REMINDER_DAYS) return null;
  if (days < 0) return { title: 'Salary not logged yet', isLate: true };
  const when = days === 0 ? 'today' : (days === 1 ? 'tomorrow' : `in ${days} days`);
  return { title: `Salary expected ${when}`, isLate: false };
}
