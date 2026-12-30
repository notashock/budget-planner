import { eq, ne, and, or, asc, gte, lt, lte, sql, inArray, isNotNull } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { FOOD_CATEGORY, buildBreakdown, calculateIrregularMetrics, formatDate, getDaysInMonth, getMoneyPart, getNetWorth, linkRefunds, listEntries } from '@budget/engine';
import { GeminiAssistantAdapter } from '../ai/geminiAdapter.js';
import { config } from '../config.js';
import { serialize } from '../utils/serializer.js';
import { NotFoundError } from '../utils/errors.js';
import { attachRefunds, loadLinkedRefunds } from './refundLinks.js';
import { CardService } from './cardService.js';
import { PersonFundService } from './personFundService.js';
import { todayIso } from '../utils/clock.js';
import { findMonth } from './monthLookup.js';

/**
 * Settled entries added up by day and kind, for calculateIrregularMetrics: it only sums
 * them, so it gives the same figures as with every single entry, from far fewer rows.
 */
function settledTotals(userId) {
  const t = s.transactions;
  const isTransfer = sql`(${t.origin} = 'transfer' or ${t.category} = 'Transfer' or ${t.destinationAccountId} is not null)`;
  const isPassThrough = sql`${t.origin} in ('held_in', 'held_return', 'lent_out', 'lent_repaid')`;
  const origin = sql`case when ${isTransfer} then 'transfer' when ${isPassThrough} then ${t.origin} else 'spot' end`;
  return db.select({
    date: t.date,
    status: t.status,
    isIncome: t.isIncome,
    accountId: t.accountId,
    origin: sql`${origin}`.as('kind'),
    amount: sql`sum(case when ${isPassThrough} then abs(${t.amount}) else ${t.amount} end)`.mapWith(Number)
  })
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.status, 'successful')))
    .groupBy(t.date, t.status, t.isIncome, t.accountId, sql`kind`)
    .orderBy(asc(t.date));
}

/** Settled entries added up by day, month, category and kind, linked refunds one by one: all buildBreakdown needs. */
export function settledByCategory(userId, accountId) {
  const t = s.transactions;
  const spend = alias(t, 'spend');
  const billOf = (row) => sql`(${row.origin} = 'planned' or ${row.plannedItemId} is not null or ${row.recurrence} is not null)`;
  // Only food needs its name: it tells groceries from eating out
  const nameOf = (row) => sql`(case when ${row.category} ~* '${sql.raw(FOOD_CATEGORY.source)}' then ${row.name} end)`;
  const conditions = [eq(t.userId, userId), eq(t.status, 'successful')];
  // A refund paid into another account still lowers what this account's spend came to
  if (accountId) conditions.push(or(eq(t.accountId, accountId), eq(t.destinationAccountId, accountId), eq(spend.accountId, accountId)));
  return db.select({
    date: t.date,
    monthId: t.monthId,
    category: t.category,
    name: sql`${nameOf(t)}`.as('food_name'),
    origin: t.origin,
    isIncome: t.isIncome,
    accountId: t.accountId,
    destinationAccountId: t.destinationAccountId,
    goalId: t.goalId,
    isBill: sql`${billOf(t)}`.as('is_bill'),
    refundOf: {
      date: spend.date,
      monthId: spend.monthId,
      category: spend.category,
      name: nameOf(spend),
      origin: spend.origin,
      goalId: spend.goalId,
      accountId: spend.accountId,
      isBill: sql`${billOf(spend)}`
    },
    count: sql`count(*)`.mapWith(Number),
    amount: sql`sum(case when ${t.origin} in ('held_in', 'held_return', 'lent_out', 'lent_repaid') then abs(${t.amount}) else ${t.amount} end)`.mapWith(Number)
  })
    .from(t)
    .leftJoin(spend, and(eq(spend.id, t.refundTargetTransactionId), eq(spend.userId, userId), eq(spend.status, 'successful'), lt(t.amount, 0), eq(t.isIncome, false)))
    .where(and(...conditions))
    .groupBy(t.date, t.monthId, t.category, t.origin, t.isIncome, t.accountId, t.destinationAccountId, t.goalId, sql`is_bill`, sql`food_name`, spend.id)
    .orderBy(asc(t.date));
}

/** Everything planned and not settled yet, at its planned amount. */
async function plannedEntries(userId, accountId) {
  const t = s.transactions;
  const rows = await db.query.transactions.findMany({
    columns: {
      date: true, monthId: true, amount: true, plannedAmount: true, category: true, origin: true,
      isIncome: true, goalId: true, accountId: true, destinationAccountId: true
    },
    where: and(
      eq(t.userId, userId),
      eq(t.status, 'planned'),
      accountId ? or(eq(t.accountId, accountId), eq(t.destinationAccountId, accountId)) : undefined
    )
  });
  return rows.map((r) => ({ ...r, amount: r.plannedAmount ?? r.amount }));
}

/** Bills that come every month, paid or still planned, as buildBreakdown lists them. */
async function repeatingBills(userId, accountId) {
  const t = s.transactions;
  // Bills planned before entries carried a recurrence point at a monthly item
  const monthlyItems = db.select({ id: s.items.id }).from(s.items).where(and(eq(s.items.userId, userId), eq(s.items.type, 'recurring')));
  const rows = await db.query.transactions.findMany({
    columns: { name: true, date: true, monthId: true, amount: true, plannedAmount: true, status: true, isFixed: true },
    where: and(
      eq(t.userId, userId),
      eq(t.isIncome, false),
      ne(t.status, 'cancelled'),
      or(isNotNull(t.recurrence), inArray(t.plannedItemId, monthlyItems)),
      accountId ? eq(t.accountId, accountId) : undefined
    )
  });
  return rows.map((r) => ({ ...r, amount: r.status === 'planned' ? r.plannedAmount ?? r.amount : r.amount }));
}

/**
 * Read-only reports: the month-end review (with optional AI insight) and irregular-income metrics.
 * Merged into BudgetExecution, so callers use BudgetExecution.<method>().
 */
export const ReportsExecution = {
  /**
   * Generates month-end review with tag breakdowns and optional AI insights.
   */
  async getMonthEndReview(userId, year, monthNum, options = {}) {
    const month = await findMonth(userId, year, monthNum);

    if (!month) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    const accountId = options.accountId;
    const isAccountSpecific = Boolean(accountId && accountId !== 'all');

    let targetAccount = null;
    if (isAccountSpecific) {
      targetAccount = await db.query.accounts.findFirst({
        where: and(eq(s.accounts.id, accountId), eq(s.accounts.userId, userId))
      });
    }

    const txConditions = [
      eq(s.transactions.userId, userId),
      eq(s.transactions.monthId, month.id)
    ];
    if (isAccountSpecific) {
      txConditions.push(eq(s.transactions.accountId, accountId));
    }

    const [transactions, transfers] = await Promise.all([
      db.query.transactions.findMany({ where: and(...txConditions) }),
      db.query.transfers.findMany({
        where: and(eq(s.transfers.userId, userId), eq(s.transfers.monthId, month.id))
      })
    ]);

    // Only categories that were actually spent in
    const tagBreakdown = {};

    let totalUnplannedActual = 0;
    let totalMatchedActual = 0;
    let directIncome = 0;
    // Once the salary is logged it is one of the income entries, so the month's expected salary is not added to it
    let salaryLogged = false;
    // Held & Lent money: cash that moved but was never income or expense
    const passThrough = { heldIn: 0, heldReturned: 0, lentOut: 0, lentRepaid: 0 };
    const passThroughKey = { held_in: 'heldIn', held_return: 'heldReturned', lent_out: 'lentOut', lent_repaid: 'lentRepaid' };

    // Card swipes are spending; paying a card bill is a transfer and never counted again
    const cardAccounts = await db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.type, 'credit_card'))
    });
    const cardNames = new Map(cardAccounts.map((c) => [c.id, c.name]));
    const cardSpendMap = new Map();

    const { spendOf } = linkRefunds(transactions);

    transactions.forEach((tx) => {
      if (passThroughKey[tx.origin]) {
        if (tx.status === 'successful') passThrough[passThroughKey[tx.origin]] += Math.abs(tx.amount);
        return;
      }
      // Only money that actually moved: a planned bill not yet paid, or a cancelled one, is no spending
      if (tx.status !== 'successful') return;
      // Transfers move money between your own accounts (including card bill payments)
      if (tx.origin === 'transfer') return;
      if (!tx.isIncome && cardNames.has(tx.accountId) && tx.status === 'successful') {
        cardSpendMap.set(tx.accountId, (cardSpendMap.get(tx.accountId) || 0) + tx.amount);
      }
      if (tx.isIncome) {
        directIncome += tx.amount;
        if (tx.origin === 'salary' || tx.category === 'Salary') salaryLogged = true;
        return;
      }

      // A refund comes off its spend's category and is no entry of its own there
      const spend = spendOf(tx);
      const cat = (spend || tx).category || 'Other';
      if (!tagBreakdown[cat]) tagBreakdown[cat] = { count: 0, total: 0 };
      if (!spend) tagBreakdown[cat].count++;
      tagBreakdown[cat].total += tx.amount;

      // A planned bill settled in place (origin 'planned') is matched, not unplanned
      if (!tx.plannedItemId && tx.origin !== 'planned') {
        totalUnplannedActual += tx.amount;
      } else {
        totalMatchedActual += tx.amount;
      }
    });

    let totalTransferIn = 0;
    let totalTransferOut = 0;

    if (isAccountSpecific) {
      transfers.forEach((tr) => {
        if (tr.sourceAccountId === accountId) {
          totalTransferOut += tr.amount;
        }
        if (tr.destinationAccountId === accountId) {
          totalTransferIn += tr.amount;
        }
      });
    }

    const totalIncome = isAccountSpecific
      ? (directIncome + totalTransferIn)
      : (salaryLogged ? 0 : month.incomeAmount || 0) + directIncome;

    const totalExpenses = totalUnplannedActual + totalMatchedActual + totalTransferOut;
    const netCashflow = totalIncome - totalExpenses;

    let suggestedAllowance = 0;
    if (totalUnplannedActual > 0) {
      const withBuffer = totalUnplannedActual * 1.1;
      suggestedAllowance = Math.ceil(withBuffer / 5000) * 5000;
    } else {
      suggestedAllowance = month.unplannedAllowance || 10000;
    }

    const review = {
      isAccountSpecific,
      accountId: isAccountSpecific ? accountId : null,
      accountName: targetAccount ? targetAccount.name : (isAccountSpecific ? 'Account' : 'Unified (All Accounts)'),
      accountType: targetAccount ? targetAccount.type : null,
      totalIncome,
      directIncome,
      totalTransferIn,
      totalExpenses,
      directExpenses: totalUnplannedActual + totalMatchedActual,
      totalTransferOut,
      netCashflow,
      unplannedAllowance: month.unplannedAllowance || 0,
      totalUnplannedActual,
      totalMatchedActual,
      variance: (month.unplannedAllowance || 0) - totalUnplannedActual,
      tagBreakdown,
      passThrough,
      cardSpend: [...cardSpendMap.entries()].map(([accountId, total]) => ({ accountId, name: cardNames.get(accountId), total })),
      suggestedNextMonthAllowance: suggestedAllowance,
      aiExplanation: null
    };

    const setting = await db.query.settings.findFirst({ where: eq(s.settings.userId, userId) });
    if (setting?.aiAssistantEnabled) {
      try {
        const adapter = new GeminiAssistantAdapter(config.geminiApiKey);
        const explanation = await adapter.explainTimeline(
          {
            floorBreached: false,
            lowestBalance: 0,
            lowestDate: '',
            endingBalance: 0,
            events: Object.entries(tagBreakdown).map(([tag, data]) => ({
              date: `${year}-${String(monthNum).padStart(2, '0')}`,
              label: tag,
              amount: -data.total
            }))
          },
          month.safetyFloor
        );
        review.aiExplanation = explanation.summary;
      } catch (e) {
        // Fail silently
      }
    }

    return serialize(review);
  },

  /**
   * Computes irregular income metrics (trailing 12M, smoothed income, runway, quarters, years).
   */
  async getIrregularReports(userId, query = {}) {
    const [accounts, transactions] = await Promise.all([
      db.query.accounts.findMany({
        // As the apps count it: money owed on a card is not part of the balance
        where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false), ne(s.accounts.type, 'credit_card'))
      }),
      settledTotals(userId)
    ]);

    const metrics = calculateIrregularMetrics({
      transactions,
      accounts,
      asOfDate: query.asOfDate
    });

    return serialize(metrics);
  },

  /**
   * The Details window: every month and year next to the one before it, and spending by day.
   * ?accountId= looks at one bank account, wallet or card instead of everything.
   */
  async getBreakdown(userId, query = {}) {
    const accountId = query.accountId && query.accountId !== 'all' ? String(query.accountId) : null;
    const accounts = await db.query.accounts.findMany({ where: eq(s.accounts.userId, userId) });
    const account = accountId ? accounts.find((a) => a.id === accountId) : null;
    if (accountId && !account) throw new NotFoundError('Account not found');

    const today = todayIso();
    const [periods, entries, planned, repeating, funds, debtOn] = await Promise.all([
      db.query.months.findMany({
        columns: { id: true, year: true, month: true, startDate: true, endDate: true },
        where: eq(s.months.userId, userId)
      }),
      settledByCategory(userId, accountId),
      plannedEntries(userId, accountId),
      repeatingBills(userId, accountId),
      accountId ? null : PersonFundService.listFunds(userId),
      accountId ? null : CardService.loadDebtByDate(userId)
    ]);
    const balanceNow = account
      ? account.currentBalance
      : getNetWorth({ accounts, cards: debtOn(today), personFunds: funds.totals }).total;

    const unbilledOn = debtOn ? (date) => debtOn(date).reduce((sum, c) => sum + c.unbilled, 0) : undefined;
    const toBeBilledBy = debtOn
      ? (date) => debtOn(today).reduce((sum, c) => sum + (c.nextStatement <= date ? c.unbilled : 0), 0)
      : undefined;

    return buildBreakdown({ entries, periods, today, balanceNow, unbilledOn, planned, toBeBilledBy, repeating, accountId });
  },

  /** The entries behind one month of the breakdown, or a whole year without `month`, each on the day it is counted. */
  async getBreakdownEntries(userId, year, month, query = {}) {
    const accountId = query.accountId && query.accountId !== 'all' ? String(query.accountId) : null;
    const [periods, linkedRefunds, account] = await Promise.all([
      db.query.months.findMany({
        columns: { id: true, year: true, month: true, startDate: true, endDate: true },
        where: eq(s.months.userId, userId)
      }),
      loadLinkedRefunds(userId),
      accountId ? db.query.accounts.findFirst({ columns: { id: true }, where: and(eq(s.accounts.userId, userId), eq(s.accounts.id, accountId)) }) : null
    ]);
    if (accountId && !account) throw new NotFoundError('Account not found');

    const t = s.transactions;
    const own = periods.filter((p) => p.year === year && (month === null || p.month === month));
    const [first, last] = month === null ? [1, 12] : [month, month];
    // Entries without a month belong by date, to the salary cycle or the calendar month
    const dates = [formatDate(year, first, 1), formatDate(year, last, getDaysInMonth(year, last)), ...own.flatMap((p) => [p.startDate, p.endDate])].filter(Boolean).sort();
    const inDates = and(gte(t.date, dates[0]), lte(t.date, dates[dates.length - 1]));
    const entries = await db.query.transactions.findMany({
      columns: {
        id: true, date: true, monthId: true, name: true, note: true, category: true, amount: true, status: true, origin: true,
        isIncome: true, goalId: true, accountId: true, destinationAccountId: true, refundTargetTransactionId: true, plannedItemId: true, recurrence: true
      },
      where: and(
        eq(t.userId, userId),
        eq(t.status, 'successful'),
        own.length > 0 ? or(inArray(t.monthId, own.map((p) => p.id)), inDates) : inDates,
        accountId ? or(eq(t.accountId, accountId), eq(t.destinationAccountId, accountId)) : undefined
      ),
      orderBy: [asc(t.date), asc(t.createdAt)]
    });
    const settled = attachRefunds(entries, linkedRefunds);
    // Whether each is a need, a want, income or invested, for the Wealth tab
    const partOf = new Map(settled.map((e) => [e.id, getMoneyPart(e)]));
    return listEntries({ entries: settled, periods, today: todayIso(), year, month, accountId }).map((e) => ({ ...e, part: partOf.get(e.id) ?? null }));
  }
};
