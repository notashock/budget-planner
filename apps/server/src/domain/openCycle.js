import { and, desc, eq } from 'drizzle-orm';
import { isFuturePeriod, predictPayday } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { pad, todayIso } from '../utils/clock.js';
import { dayInMonth } from './recurringPlans.js';

/**
 * The cycle in force runs until the next salary is logged, not until its end date (ADR 0099).
 *
 * Only what is read is stretched: the stored end date stays, because logging the salary works
 * out the next cycle from it. Every screen decides "current or past" from the end date, so
 * they all follow this one.
 */

/** Payouts land up to this many days either side of the payday. */
export const SALARY_WINDOW_DAYS = 5;

/** While the salary is awaited, how many days ahead the plan still shows. No figure is worked out from it. */
const WAITING_DAYS = 2;

export const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

const daysBetween = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

/**
 * The payday after a salary that landed on [lastIso]: the schedule's credit day in the
 * month after, clamped to month end (31 -> 30 Nov). The month is the one whose payday is
 * nearest a month after the last salary, so an early (28 Nov) or late (2 Dec) payout for a
 * 30 Nov payday still points at 30 Dec. With no credit day, one month after the last salary.
 */
export function expectedPayday(lastIso, creditDay) {
  const [y, m, d] = lastIso.split('-').map(Number);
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
 * Before, open (payday ± 5 days, both included) or late (after the window). A salary can also be
 * logged around the payday the user set ([setPayday]): a wrong prediction must not keep it out.
 */
export function windowFor(expectedDate, today, setPayday = null) {
  const opensOn = addDays(setPayday && setPayday < expectedDate ? setPayday : expectedDate, -SALARY_WINDOW_DAYS);
  const closesOn = addDays(expectedDate, SALARY_WINDOW_DAYS);
  const state = today < opensOn ? 'before' : (today > closesOn ? 'late' : 'open');
  return { expectedDate, opensOn, closesOn, state };
}

/**
 * The user's months, the one in force and the next payday.
 * @returns {Promise<{ months: object[], current: object|null, isCycle: boolean, lastPaid: string|null,
 *   next: object|null, lastPlanned: string|null, template: object|undefined, today: string }>}
 */
export async function loadCycleState(userId) {
  const [months, salaries, template, settings, planned] = await Promise.all([
    db.query.months.findMany({ where: eq(s.months.userId, userId), orderBy: [desc(s.months.year), desc(s.months.month)] }),
    db.query.transactions.findMany({
      columns: { date: true, monthId: true },
      where: and(eq(s.transactions.userId, userId), eq(s.transactions.origin, 'salary'), eq(s.transactions.status, 'successful'))
    }),
    db.query.salaryTemplates.findFirst({
      where: and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)),
      orderBy: [desc(s.salaryTemplates.version), desc(s.salaryTemplates.createdAt)]
    }),
    db.query.settings.findFirst({ where: eq(s.settings.userId, userId) }),
    db.query.transactions.findMany({
      columns: { date: true, monthId: true },
      where: and(eq(s.transactions.userId, userId), eq(s.transactions.status, 'planned'))
    })
  ]);
  const today = todayIso();

  // A salary row in a month not yet marked credited is the one being confirmed, not a past one
  const credited = months.filter((m) => m.isSalaryCredited);
  const creditedIds = new Set(credited.map((m) => m.id));
  const paidOn = [
    ...salaries.filter((t) => creditedIds.has(t.monthId)).map((t) => t.date),
    ...credited.map((m) => m.salaryCreditedDate)
  ].filter(Boolean).sort();
  const setDay = template?.expectedCreditDay || settings?.defaultIncomeCreditDay || null;
  const lastPaid = paidOn[paidOn.length - 1] || null;
  const expected = predictPayday(paidOn, setDay);
  // Until a third salary is logged, one odd payout can still pull the prediction away from the day the user set
  const setPayday = expected && setDay && credited.length < 3 ? expectedPayday(lastPaid, setDay) : null;

  // The newest month that has begun. A closed one is history, whatever its dates.
  const newest = months.find((m) => m.isSalaryCredited || !isFuturePeriod(m, today));
  const isCycle = template ? template.periodType === 'salary_cycle' : Boolean(newest?.startDate && !newest.startDate.endsWith('-01'));
  // A salary cycle begins when its salary is logged: one made ahead of it is still to come
  const paid = isCycle ? credited.find((m) => !m.isClosed) : null;
  const begun = paid || newest;
  const hasSalary = Boolean(begun && (begun.isSalaryCredited || begun.incomeAmount > 0)) && settings?.incomeMode !== 'irregular';
  return {
    months,
    current: hasSalary && !begun.isClosed ? begun : null,
    isCycle,
    lastPlanned: begun ? planned.filter((t) => t.monthId === begun.id).map((t) => t.date).sort().pop() || null : null,
    lastPaid,
    next: expected ? windowFor(expected, today, setPayday) : null,
    template,
    today
  };
}

const endOf = (month) => month.endDate
  || `${month.year}-${pad(month.month)}-${pad(new Date(Date.UTC(month.year, month.month, 0)).getUTCDate())}`;

/**
 * [month] as it is shown. The one in force stays open until the salary is logged, and says:
 * - `nextSalary`: when that is expected;
 * - `spendUntil`: the last day its money has to last, the one before the next payday (salary cycles only);
 * - `isWaiting`: that day is over and nothing is logged, so nobody knows how long the money has to last.
 * A salary cycle made ahead of its salary begins after it.
 */
export function keepOpen(state, month) {
  const { current, next, today, isCycle, lastPlanned } = state;
  if (!month || !current) return month;
  if (month.id !== current.id) {
    const isLater = month.year * 12 + month.month > current.year * 12 + current.month;
    if (!isCycle || !isLater || month.isSalaryCredited || month.isClosed) return month;
    const after = addDays(keepOpen(state, current).endDate || endOf(current), 1);
    if (month.startDate && month.startDate >= after) return month;
    const end = endOf(month);
    return { ...month, startDate: after, endDate: end > after ? end : after, plannedEndDate: end };
  }

  const end = endOf(month);
  const spendUntil = isCycle && next ? addDays(next.expectedDate, -1) : null;
  const isWaiting = today > (spendUntil || end);
  let until = spendUntil && spendUntil > end ? spendUntil : end;
  if (isWaiting) {
    // Bills still to come keep their own dates
    until = [until, addDays(today, WAITING_DAYS), lastPlanned || ''].sort().pop();
  }

  const shown = { ...month, nextSalary: next, spendUntil: isWaiting ? null : spendUntil, isWaiting };
  return until === end ? shown : { ...shown, startDate: month.startDate || `${month.year}-${pad(month.month)}-01`, endDate: until, plannedEndDate: end };
}

/** One month as it is shown (see keepOpen). */
export async function withOpenCycle(userId, month) {
  return month ? keepOpen(await loadCycleState(userId), month) : month;
}

/** All the user's months as they are shown, newest first. */
export async function listOpenCycles(userId) {
  const state = await loadCycleState(userId);
  return state.months.map((m) => keepOpen(state, m));
}

/** The cycle in force, when it holds [date] only because it waits for its salary. */
export async function waitingCycleOn(userId, date) {
  const state = await loadCycleState(userId);
  const month = keepOpen(state, state.current);
  return month?.plannedEndDate && date > month.plannedEndDate && date <= month.endDate ? state.current : null;
}
