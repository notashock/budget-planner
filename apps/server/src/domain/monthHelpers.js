import { and, eq, gte, inArray, isNull, lte, ne, or, lt } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { LedgerService, settledEffect } from './ledgerService.js';
import { moveUnpaidPlans } from './recurringPlans.js';
import { localNow, pad, dateIso, todayIso } from '../utils/clock.js';
import { findMonth } from './monthLookup.js';
import { waitingCycleOn } from './openCycle.js';

/**
 * Resolves `currentDay` for `simulate()` using explicit cycle bounds (`startDate`/`endDate`)
 * before falling back to calendar `(year, month)`.
 * Returns `1..31` for active cycle, `0` for future cycle, `null` for past cycle.
 */
export function resolveCurrentDay(month, now = localNow()) {
  if (!month) return null;
  const todayStr = dateIso(now);
  if (month.endDate && todayStr > month.endDate) return null;
  if (month.startDate && todayStr < month.startDate) return 0;
  if (month.startDate && month.endDate) return now.getDate();
  const currentYearMonth = now.getFullYear() * 12 + now.getMonth() + 1;
  const viewingYearMonth = Number(month.year) * 12 + Number(month.month);
  if (viewingYearMonth === currentYearMonth) return now.getDate();
  if (viewingYearMonth < currentYearMonth) return null;
  return 0;
}

/** First day of next month's salary window (5 days before its 1st): a credit from here on pays next month. */
export function nextSalaryWindowStart(year, monthNum) {
  const d = new Date(Date.UTC(year, monthNum, 1 - 5));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * A credit dated in next month's window pays next month when this month already
 * has its own earlier salary (e.g. Oct 30 funds November, so Nov 30 funds December).
 */
export async function isNextCycleCredit(userId, month, creditDate) {
  if (!creditDate || creditDate < nextSalaryWindowStart(month.year, month.month)) return false;
  const earlier = await db.query.transactions.findFirst({
    where: and(
      eq(s.transactions.userId, userId),
      eq(s.transactions.monthId, month.id),
      salaryTxCondition(),
      lt(s.transactions.date, nextSalaryWindowStart(month.year, month.month))
    )
  });
  return Boolean(earlier);
}

/** Whether an entry saved at `loggedAt` was already there when the month's salary was logged. */
async function loggedBeforeSalary(userId, month, loggedAt) {
  if (!loggedAt) return false;
  const salary = await db.query.transactions.findFirst({
    where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, month.id), salaryTxCondition())
  });
  return Boolean(salary) && new Date(loggedAt) < new Date(salary.createdAt);
}

/**
 * The cycle an entry belongs to around payday. The moment the salary is logged splits that
 * day: entries logged before it stay in the old cycle, entries logged after it (and anything
 * dated later) go to the new one. `month` is the cycle the date or the screen points at.
 * @param {object} [entry]
 * @param {boolean} [entry.settled] money already moved. A plan dated on payday stays in the cycle it was made for.
 * @param {Date|string} [entry.loggedAt] when an existing entry was saved; leave out for a new one
 */
export async function monthAfterSalary(userId, month, date, { settled = false, loggedAt = null } = {}) {
  if (!month || !date) return month;
  const next = month.month === 12
    ? await findMonth(userId, month.year + 1, 1)
    : await findMonth(userId, month.year, month.month + 1);
  if (next && !next.isClosed && next.isSalaryCredited && next.salaryCreditedDate && date >= next.salaryCreditedDate) {
    const early = settled && date === next.salaryCreditedDate && await loggedBeforeSalary(userId, next, loggedAt);
    return early ? month : next;
  }

  // The new cycle's own first day, when that is its payday
  const payday = month.isSalaryCredited ? month.salaryCreditedDate : month.incomeCreditDate;
  const firstDay = month.startDate || `${month.year}-${pad(month.month)}-01`;
  if (!settled || date !== payday || date !== firstDay || !(month.incomeAmount > 0)) return month;
  if (month.isSalaryCredited && !(await loggedBeforeSalary(userId, month, loggedAt))) return month;
  const previous = month.month === 1
    ? await findMonth(userId, month.year - 1, 12)
    : await findMonth(userId, month.year, month.month - 1);
  return previous && !previous.isClosed ? previous : month;
}

/** The month a date belongs to: the cycle still waiting for its salary, else by its period, else its calendar month. */
export async function monthCovering(userId, date) {
  const byPeriod = await db.query.months.findFirst({
    where: and(eq(s.months.userId, userId), lte(s.months.startDate, date), gte(s.months.endDate, date))
  });
  if (byPeriod?.isSalaryCredited) return byPeriod;
  // A cycle waiting for its salary comes before one made ahead of it, which has not begun
  const waiting = await waitingCycleOn(userId, date);
  if (waiting || byPeriod) return waiting || byPeriod;
  const [year, month] = String(date).split('-').map(Number);
  // Calendar months created without explicit period dates
  return year && month ? findMonth(userId, year, month) : null;
}

export function isHistoricalPastMonth(month, asOfDate = null) {
  if (!month) return false;
  const now = asOfDate ? new Date(asOfDate) : localNow();
  const todayIso = dateIso(now);

  if (month.endDate) {
    return month.endDate < todayIso;
  }

  const currentYear = now.getFullYear();
  const currentMonthNum = now.getMonth() + 1;
  if (month.year < currentYear) return true;
  if (month.year === currentYear && month.month < currentMonthNum) return true;
  return false;
}

/**
 * Attaches accountOpeningBalances to a month record. Accounts with no stored opening for the month
 * get their ledger balance at the month's start, so the plan doesn't start from an account's
 * creation-time opening and miss everything posted since. Read-only: nothing here is saved.
 */
export async function attachAccountOpeningsToMonth(month) {
  if (!month) return month;

  // A current/future month marked closed without closedAt/closingBalances is shown open; the stored
  // flag is fixed by healPrematurelyClosedMonths at startup. Historical past months stay closed.
  if (month.isClosed && (!month.closedAt || !month.closingBalances) && !isHistoricalPastMonth(month)) {
    month = { ...month, isClosed: false, closedAt: null, closingBalances: null };
  }

  const [openings, accounts] = await Promise.all([
    db.query.monthAccountOpenings.findMany({ where: eq(s.monthAccountOpenings.monthId, month.id) }),
    db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, month.userId), eq(s.accounts.isArchived, false), ne(s.accounts.type, 'credit_card')),
      columns: { id: true }
    })
  ]);
  const stored = new Set(openings.map(o => o.accountId));
  const missing = accounts.map(a => a.id).filter(id => !stored.has(id));
  const startDate = month.startDate || `${month.year}-${pad(month.month)}-01`;
  const ledger = await LedgerService.balancesAtMonthStart(month.userId, missing, startDate, month.id);

  return {
    ...month,
    accountOpeningBalances: [
      ...openings.map(o => ({ accountId: o.accountId, amount: o.amount })),
      ...missing.map(accountId => ({ accountId, amount: ledger[accountId] ?? 0 }))
    ]
  };
}

/**
 * What the next month opens with: this month's openings plus what was really paid and received.
 *
 * Bills still unpaid, or a salary still to come, are not counted: they move into the next
 * month, or shift its opening once settled (trg_transactions_carry_openings). Counting them
 * here as well took them off twice.
 * @returns {Promise<{ total: number, accounts: { accountId: string, amount: number }[] }>}
 */
export async function openingsAfter(userId, rawMonth) {
  const month = rawMonth.accountOpeningBalances ? rawMonth : await attachAccountOpeningsToMonth(rawMonth);
  const [transactions, accounts] = await Promise.all([
    db.query.transactions.findMany({ where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, month.id)) }),
    db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false), ne(s.accounts.type, 'credit_card')),
      columns: { id: true }
    })
  ]);
  const openings = new Map(month.accountOpeningBalances.map((o) => [o.accountId, Number(o.amount) || 0]));
  const carried = accounts.map(({ id }) => ({
    accountId: id,
    amount: transactions.reduce((sum, t) => sum + settledEffect(t, id), openings.get(id) || 0)
  }));
  // Money in the month's opening that belongs to no account
  const unassigned = Math.max(0, (Number(month.openingBalance) || 0) - [...openings.values()].reduce((a, b) => a + b, 0));
  return { total: carried.reduce((sum, o) => sum + o.amount, unassigned), accounts: carried };
}

// The month's salary row (cycle job, credit-salary, month edit). Never matched by category alone:
// a refund filed under "Salary" or "Income" must not be taken for the salary.
export const salaryTxCondition = () => or(
  eq(s.transactions.origin, 'salary'),
  eq(s.transactions.name, 'Monthly Salary'),
  eq(s.transactions.name, 'Expected Monthly Salary'),
  and(eq(s.transactions.note, 'Monthly Salary'), eq(s.transactions.isIncome, true))
);

/**
 * What a user saved while they had no month (ADR 0082) joins the first month they get.
 * Goals come with their planned payments; entries and plans dated in the month are part of
 * it, and an unpaid plan from before it moves in, as at a rollover. Call it before the
 * month's openings are stored: older money is in the openings (balancesAtMonthStart).
 * @returns {Promise<boolean>} whether this is the user's first month
 */
export async function adoptEntriesWithoutMonth(userId, month) {
  const adopted = await db.update(s.goals)
    .set({ monthId: month.id, updatedAt: new Date() })
    .where(and(eq(s.goals.userId, userId), isNull(s.goals.monthId)))
    .returning({ id: s.goals.id });

  const key = `${month.year}-${pad(month.month)}`;
  const start = month.startDate || `${key}-01`;
  const end = month.endDate || `${key}-31`;
  const unfiled = and(eq(s.transactions.userId, userId), isNull(s.transactions.monthId));
  const inMonth = and(gte(s.transactions.date, start), lte(s.transactions.date, end));

  const other = await db.query.months.findFirst({
    where: and(eq(s.months.userId, userId), ne(s.months.id, month.id)),
    columns: { id: true }
  });
  if (other) {
    if (adopted.length > 0) {
      await db.update(s.transactions)
        .set({ monthId: month.id, updatedAt: new Date() })
        .where(and(unfiled, inMonth, eq(s.transactions.status, 'planned'), inArray(s.transactions.goalId, adopted.map((g) => g.id))));
    }
    return false;
  }

  await db.update(s.transactions).set({ monthId: month.id, updatedAt: new Date() }).where(and(unfiled, inMonth));
  await db.update(s.transfers).set({ monthId: month.id })
    .where(and(eq(s.transfers.userId, userId), isNull(s.transfers.monthId), gte(s.transfers.date, start), lte(s.transfers.date, end)));
  const overdue = await db.query.transactions.findMany({
    where: and(unfiled, eq(s.transactions.status, 'planned'), lt(s.transactions.date, start))
  });
  await moveUnpaidPlans(userId, overdue, month);
  return true;
}

/** The month in force: the newest one that has started. */
export const monthInForce = (periods) => periods
  .filter((p) => (p.startDate || `${p.year}-${String(p.month).padStart(2, '0')}-01`) <= todayIso())
  .sort((a, b) => b.year - a.year || b.month - a.month)[0];
