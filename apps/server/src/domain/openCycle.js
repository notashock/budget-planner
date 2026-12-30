import { and, desc, eq } from 'drizzle-orm';
import { isFuturePeriod, predictPayday } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { pad, todayIso } from '../utils/clock.js';

/**
 * The cycle in force runs until the next salary is logged, not until its end date (ADR 0099).
 *
 * Only what is read is stretched: the stored end date stays, because logging the salary works
 * out the next cycle from it. Every screen decides "current or past" from the end date, so
 * they all follow this one.
 */

/** Payouts land up to this many days either side of the payday. */
export const SALARY_WINDOW_DAYS = 5;

/** Once the payday is over, how many days the money left has to last at least. */
const WAITING_DAYS = 2;

export const addDays = (iso, n) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Before, open (payday ± 5 days, both included) or late (after the window). */
export function windowFor(expectedDate, today) {
  const opensOn = addDays(expectedDate, -SALARY_WINDOW_DAYS);
  const closesOn = addDays(expectedDate, SALARY_WINDOW_DAYS);
  const state = today < opensOn ? 'before' : (today > closesOn ? 'late' : 'open');
  return { expectedDate, opensOn, closesOn, state };
}

/**
 * The user's months, the one in force and the next payday.
 * @returns {Promise<{ months: object[], current: object|null, isCycle: boolean, lastPaid: string|null,
 *   next: object|null, template: object|undefined, today: string }>}
 */
export async function loadCycleState(userId) {
  const [months, salaries, template, settings] = await Promise.all([
    db.query.months.findMany({ where: eq(s.months.userId, userId), orderBy: [desc(s.months.year), desc(s.months.month)] }),
    db.query.transactions.findMany({
      columns: { date: true, monthId: true },
      where: and(eq(s.transactions.userId, userId), eq(s.transactions.origin, 'salary'), eq(s.transactions.status, 'successful'))
    }),
    db.query.salaryTemplates.findFirst({
      where: and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)),
      orderBy: [desc(s.salaryTemplates.version), desc(s.salaryTemplates.createdAt)]
    }),
    db.query.settings.findFirst({ where: eq(s.settings.userId, userId) })
  ]);
  const today = todayIso();

  // A salary row in a month not yet marked credited is the one being confirmed, not a past one
  const credited = months.filter((m) => m.isSalaryCredited);
  const creditedIds = new Set(credited.map((m) => m.id));
  const paidOn = [
    ...salaries.filter((t) => creditedIds.has(t.monthId)).map((t) => t.date),
    ...credited.map((m) => m.salaryCreditedDate)
  ].filter(Boolean).sort();
  const expected = predictPayday(paidOn, template?.expectedCreditDay || settings?.defaultIncomeCreditDay || null);

  // The newest month that has begun. A closed one is history, whatever its dates.
  const begun = months.find((m) => m.isSalaryCredited || !isFuturePeriod(m, today));
  const hasSalary = Boolean(begun && (begun.isSalaryCredited || begun.incomeAmount > 0)) && settings?.incomeMode !== 'irregular';
  return {
    months,
    current: hasSalary && !begun.isClosed ? begun : null,
    isCycle: template ? template.periodType === 'salary_cycle' : Boolean(begun?.startDate && !begun.startDate.endsWith('-01')),
    lastPaid: paidOn[paidOn.length - 1] || null,
    next: expected ? windowFor(expected, today) : null,
    template,
    today
  };
}

/** [month] as it is shown: the one in force stays open until the salary is logged, and says when that is expected. */
export function keepOpen(state, month) {
  if (!month || !state.current || month.id !== state.current.id) return month;
  const { next, today, isCycle } = state;
  const key = `${month.year}-${pad(month.month)}`;
  const end = month.endDate || `${key}-${pad(new Date(Date.UTC(month.year, month.month, 0)).getUTCDate())}`;

  let until = end;
  // A salary cycle has to last until the day before the next payday
  if (isCycle && month.isSalaryCredited && next && today < next.expectedDate) {
    const dayBefore = addDays(next.expectedDate, -1);
    if (dayBefore > until) until = dayBefore;
  }
  if (today > until) until = addDays(today, WAITING_DAYS);

  const shown = { ...month, nextSalary: next };
  return until === end ? shown : { ...shown, startDate: month.startDate || `${key}-01`, endDate: until, plannedEndDate: end };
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

/** The cycle still waiting for its salary, when it holds [date] past its own end date. */
export async function waitingCycleOn(userId, date) {
  const state = await loadCycleState(userId);
  const month = keepOpen(state, state.current);
  return month && date >= (month.startDate || '') && date <= (month.endDate || '') ? state.current : null;
}
