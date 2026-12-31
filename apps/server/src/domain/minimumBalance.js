import { and, eq, inArray, lt, ne, or } from 'drizzle-orm';
import { PASS_THROUGH_ORIGINS, getGoalMonthlyReserve, growMinimumBalance, passThroughDeltas } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { CardService } from './cardService.js';
import { loadGoalsForUser } from './simulationService.js';
import { openingsAfter } from './monthHelpers.js';
import { todayIso } from '../utils/clock.js';

const sum = (list) => list.reduce((total, n) => total + (Number(n) || 0), 0);

/** What a new month starts with: the month before's minimum balance, else the user's default. */
export const inheritedMinimumBalance = (previous, settings) => previous?.safetyFloor || settings?.defaultSafetyFloor || 0;

/** The minimums set on the user's accounts: what the plan keeps in a month without its own minimum balance. */
export async function accountMinimums(userId) {
  const accounts = await db.query.accounts.findMany({
    where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false), ne(s.accounts.type, 'credit_card')),
    columns: { minimumBalance: true }
  });
  return sum(accounts.map((a) => a.minimumBalance));
}

const isUsersFirstMonth = async (userId, month) => !(await db.query.months.findFirst({
  where: and(
    eq(s.months.userId, userId),
    or(lt(s.months.year, month.year), and(eq(s.months.year, month.year), lt(s.months.month, month.month)))
  ),
  columns: { id: true }
}));

/** Money in the accounts that is not left over: held for others, billed on cards, unpaid plans, this month's goal share. */
async function promisedMoney(userId, month) {
  const [flows, cards, goals, plans, monthlyItems] = await Promise.all([
    db.query.transactions.findMany({
      where: and(
        eq(s.transactions.userId, userId), eq(s.transactions.status, 'successful'),
        inArray(s.transactions.origin, PASS_THROUGH_ORIGINS)
      ),
      columns: { origin: true, amount: true }
    }),
    CardService.listCards(userId),
    loadGoalsForUser(userId),
    db.query.transactions.findMany({
      where: and(
        eq(s.transactions.userId, userId), eq(s.transactions.monthId, month.id),
        eq(s.transactions.status, 'planned'), eq(s.transactions.isIncome, false)
      )
    }),
    db.query.items.findMany({
      where: and(eq(s.items.userId, userId), eq(s.items.type, 'recurring')),
      columns: { id: true }
    })
  ]);
  const today = todayIso();
  // At the end of a cycle its unpaid plans move into the next one, all but the monthly Variable
  // ones (ADR 0085). In a cycle still waiting
  // for its salary, only what is overdue was the old money's to pay.
  const monthlyIds = new Set(monthlyItems.map((i) => i.id));
  const isMonthly = (t) => Boolean(t.recurrence) || monthlyIds.has(t.plannedItemId || t.legacyItemId);
  const unpaid = plans.filter((t) => (t.isFixed || !isMonthly(t)) && (month.isSalaryCredited || t.date <= today));
  const held = sum(flows.map((t) => passThroughDeltas(t.origin, t.amount).held));
  return Math.max(0, held)
    + sum(cards.map((c) => c.openBill?.remaining))
    // A card bill's planned payment is in the card's open bill already
    + sum(unpaid.filter((t) => !t.destinationAccountId).map((t) => t.amount))
    + getGoalMonthlyReserve(goals, month).total;
}

/**
 * The minimum balance for the cycle a salary is about to fund (ADR 0084): the month's own,
 * raised by what is left over at that moment, less the gap that stays free. Call it before the salary
 * and the next month are saved.
 * @param {object} month - the open month: ending if its own salary is in, else the one waiting for it
 */
export async function grownMinimumBalance(userId, month) {
  const settings = await db.query.settings.findFirst({ where: eq(s.settings.userId, userId) });
  const own = inheritedMinimumBalance(month, settings);
  // The first salary, logged at setup: nothing is left over from an earlier month
  if (!month.isSalaryCredited && await isUsersFirstMonth(userId, month)) return own;

  const { raise, minimumBalance } = growMinimumBalance({
    current: own || await accountMinimums(userId),
    closing: (await openingsAfter(userId, month)).total,
    owed: await promisedMoney(userId, month)
  });
  return raise > 0 ? minimumBalance : own;
}
