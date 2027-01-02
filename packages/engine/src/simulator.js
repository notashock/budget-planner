import { buildCashAllocation, getGoalMonthlyReserve, isSpendRefundEvent } from './planInsights.js';
import {
  deriveTransactionState, isDiscretionarySpend, summarizeLowPoints, isSameTransaction, dailyLimit,
  classifyPace, buildDayRows, indexAccountSummaries
} from './simulatorParts.js';
import { unbilledPayoff } from './cardPayability.js';
import { createCalendar, cycleFrame } from './simulation/cycleCalendar.js';
import { normalizeId, toOwnPoints } from './simulation/shared.js';
import { readCards, readAccounts } from './simulation/accounts.js';
import { findSalary, addSalaryEvent } from './simulation/salary.js';
import { addPlannedEvents } from './simulation/plannedEvents.js';
import { addActualEvents } from './simulation/actualEvents.js';
import { addTransferEvents, addCardBillEvents } from './simulation/transferEvents.js';
import { runBalances } from './simulation/runningBalances.js';
import { fillDailyBalances } from './simulation/dailyBalances.js';
import { splitCardDebts, outlookCards, sumAmounts } from './simulation/cards.js';
import { describeSavings } from './savings.js';
import { getFundLeft } from './moneyPlan.js';
import { summarizeAccounts } from './simulation/accountSummaries.js';

// Re-exported so existing imports from './simulator.js' keep working
export { deriveTransactionState, isDiscretionarySpend, summarizeLowPoints, cycleFrame };

/**
 * Pure simulation engine.
 * Computes deterministic running balance timeline, safety floor breaches,
 * real-world transactions, today's balance, net transaction refunds,
 * per-account balance trajectories, and Paired Account Transfers.
 * 
 * @param {object} settings
 * @param {number} [settings.openingBalance=0] - Starting balance in minor units
 * @param {number} [settings.incomeAmount=0] - Monthly income in minor units
 * @param {string} [settings.incomeCreditDate] - Specific date salary is credited (YYYY-MM-DD)
 * @param {number} [settings.incomeCreditDay=1] - Day of month income is credited (1 - 31)
 * @param {string} [settings.salaryBankAccountId] - Designated Bank Account ID for salary deposit
 * @param {number} [settings.safetyFloor=0] - Safety floor threshold in minor units
 * @param {number} [settings.unplannedAllowance=0] - Monthly unplanned allowance in minor units
 * @param {boolean} [settings.salaryNeedsLogging] - An expected salary counts as money only once it is logged
 * @param {number} [settings.currentDay] - Current day of month for today's balance (1 - 31)
 * @param {string} [settings.todayDate] - The same day as 'YYYY-MM-DD', for a period longer than a month
 * @param {number} [settings.scale=100] - Scale factor (100 for cents, 1 for whole units)
 * @param {Array<object>} [settings.accountOpeningBalances=[]] - Per-account opening balances breakdown
 * @param {Array<object>} [settings.accounts=[]] - List of bank accounts and wallets
 * @param {Array<object>} [settings.transfers=[]] - Logged Paired Account Transfers
 * 
 * @param {Array<object>} items - List of transactions or planned records for the month
 * @param {object} month - { year, month, startDate?, endDate?, spendUntil?, isWaiting? } (month 1 - 12).
 *   spendUntil is the last day before the next payday; isWaiting, that it passed with no salary. A period
 *   whose dates cross into the next month (a salary cycle, 26 Nov - 25 Dec) is counted
 *   from its start: day 1 is its first day, and day-of-month inputs (currentDay,
 *   dayOfMonth) mean that day's date inside the period.
 * @param {Array<object>} [transactions=[]] - Logged transactions
 * @param {Array<object>} [goals=[]] - Active purchase goals
 * @param {Array<object>} [transfers=[]] - Optional direct transfers parameter
 * @param {Array<object>|object} [accounts=[]] - Optional direct accounts parameter
 * 
 * @returns {object} SimulationResult
 */
export function simulate(
  settings = {},
  items = [],
  month = { year: 2026, month: 1 },
  transactions = [],
  goals = [],
  transfers = [],
  accounts = []
) {
  const cal = createCalendar(month);
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate, frame } = cal;

  const openingBalance = Math.round(settings.openingBalance ?? 0);
  const rawIncomeAmount = Math.round(settings.incomeAmount ?? 0);
  const defaultIncomeAmount = Math.round(settings.defaultIncomeAmount ?? 0);
  const incomeAmount = rawIncomeAmount > 0 ? rawIncomeAmount : defaultIncomeAmount;
  const incomeCreditDay = settings.incomeCreditDay ?? 1;
  const salaryBankAccountId = normalizeId(settings.salaryBankAccountId);
  const rawSafetyFloor = Math.round(settings.safetyFloor ?? 0);
  const unplannedAllowance = Math.round(settings.unplannedAllowance ?? 0);

  // Held & Lent money carried in from before this month (server-derived, minor units)
  const heldOpeningBalance = Math.max(0, Math.round(Number(settings.heldOpeningBalance) || 0));
  const lentOpeningBalance = Math.max(0, Math.round(Number(settings.lentOpeningBalance) || 0));
  const heldOpeningByAccountInput = settings.heldOpeningByAccount && typeof settings.heldOpeningByAccount === 'object'
    ? settings.heldOpeningByAccount
    : {};

  const { creditCards, isCardId } = readCards({ settings });
  const nextIncome = settings.nextIncome && Number(settings.nextIncome.amount) > 0 ? settings.nextIncome : null;

  // Transfers normalization
  const transfersInput = Array.isArray(transfers) && transfers.length > 0
    ? transfers
    : (Array.isArray(settings.transfers) ? settings.transfers : []);

  const {
    normalizedAccounts, safetyFloor, primaryBankId, designatedSalaryBankId, effectiveOpeningBalance,
    unassignedOpening
  } = readAccounts({
    settings, accounts, openingBalance, salaryBankAccountId, rawSafetyFloor, isCardId
  });

  // Determine current day for today's balance calculation (0 = future month opening, null = past month ending, 1-31 = today)
  const currentDay = typeof settings.currentDay === 'number'
    ? (settings.currentDay === 0 ? 0 : (frame ? frame.todayDay(settings.currentDay, settings.todayDate) : Math.max(1, Math.min(daysInMonth, Math.floor(settings.currentDay)))))
    : null;

  /** @type {Array<object>} */
  const rawEvents = [];

  const { isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount } = findSalary({
    settings, month, transactions, incomeAmount
  });

  // 1. Generate Income Event
  addSalaryEvent({
    settings, incomeCreditDay, salaryBankAccountId, designatedSalaryBankId, currentDay, rawEvents,
    isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount, cal
  });

  // 2-3. Planned items, and which of them logged transactions already paid
  const itemRefundMap = addPlannedEvents({
    items, transactions, isCardId, normalizedAccounts, primaryBankId, designatedSalaryBankId, currentDay,
    rawEvents, cal
  });

  // 4. Generate Events from Logged Transactions (Actuals)
  const totalUnplannedSpent = addActualEvents({
    transactions, isCardId, normalizedAccounts, primaryBankId, designatedSalaryBankId, rawEvents, salaryTx,
    cal
  });

  // 5. Generate Events from Paired Account Transfers (Zero-sum on aggregate)
  addTransferEvents({ isCardId, transfersInput, normalizedAccounts, rawEvents, cal });

  // 5b. Confirmed card bills not yet paid: a projected cash outflow on the due date
  addCardBillEvents({
    transactions, creditCards, normalizedAccounts, primaryBankId, designatedSalaryBankId, currentDay,
    rawEvents, cal
  });

  // 6. Stable Sort:
  // Day ascending -> Priority ascending -> Source index ascending
  rawEvents.sort((a, b) => {
    if (a.day !== b.day) return a.day - b.day;
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.sourceIndex - b.sourceIndex;
  });

  // 7. Calculate Running Balances
  const {
    lowestBalance, lowestDate, getCanonicalAccId, accountRunningBalances, accountInitialBalances,
    accountHeldOpening, events, endingBalance
  } = runBalances({
    transactions, heldOpeningBalance, lentOpeningBalance, heldOpeningByAccountInput, creditCards,
    normalizedAccounts, primaryBankId, designatedSalaryBankId, effectiveOpeningBalance, unassignedOpening,
    rawEvents, cal
  });

  const floorBreached = lowestBalance < safetyFloor;

  // 8. Daily balance points (minNegativeDay to daysInMonth)
  const {
    dailyBalances, accountDailyBalances, heldByDay, accountHeldByDay, cardOpeningBalances, cardBalancesByDay
  } = fillDailyBalances({
    heldOpeningBalance, creditCards, normalizedAccounts, primaryBankId, designatedSalaryBankId,
    effectiveOpeningBalance, unassignedOpening, rawEvents, getCanonicalAccId, accountInitialBalances,
    accountHeldOpening, events, cal
  });

  // 9. Calculate Today's Balance
  let todayBalance = endingBalance;
  if (currentDay === 0) {
    todayBalance = (isSalaryMarkedCredited || salaryTx)
      ? (effectiveOpeningBalance + effectiveSalaryAmount)
      : effectiveOpeningBalance;
  } else if (currentDay !== null) {
    const todayPoint = dailyBalances.find((p) => p.day === currentDay);
    todayBalance = todayPoint ? todayPoint.balance : endingBalance;
  }

  // Money held for others as of today: ring-fenced out of Safe-to-Spend
  const heldAtDay = (byDay, opening, ending) => {
    if (currentDay === 0) return opening;
    if (currentDay === null) return ending;
    return byDay[currentDay] !== undefined ? byDay[currentDay] : ending;
  };
  const heldEnding = events.length > 0 ? events[events.length - 1].heldAfter : heldOpeningBalance;
  const lentEnding = events.length > 0 ? events[events.length - 1].lentAfter : lentOpeningBalance;
  const heldReserve = heldAtDay(heldByDay, heldOpeningBalance, heldEnding);

  const { cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled, plannedOnCards } = splitCardDebts({
    creditCards, currentDay, events, cardOpeningBalances, cardBalancesByDay
  });
  const lentToday = (() => {
    if (currentDay === 0) return lentOpeningBalance;
    let lent = lentOpeningBalance;
    events.forEach((e) => {
      if (currentDay === null || e.day <= currentDay) lent = e.lentAfter;
    });
    return lent;
  })();

  const cardPlanned = sumAmounts([...plannedOnCards.values()].flat());

  // 10. Net item summaries for items with refunds
  const itemNetMap = {};
  items.forEach((item) => {
    const idStr = String(item.id || item._id || '');
    const originalAmount = Math.round(item.amount || 0);
    const refundTotal = itemRefundMap[idStr] || 0;
    const netAmount = Math.max(0, originalAmount - refundTotal);

    itemNetMap[idStr] = {
      originalAmount,
      refundTotal,
      netAmount,
      hasRefund: refundTotal > 0
    };
  });

  // 11. Pace-Adaptive Safe Velocity and Dynamic Allowance
  const effectiveDay = currentDay || 1;
  // A salary cycle's money lasts until the day before the next payday, which can be another day than
  // the last one shown. Once that is over with no salary, it is not spread: all of it is what is left
  const lastSpendDay = currentDay >= 1 && month.spendUntil ? getRelativeDay(month.spendUntil, year, monthNum) : daysInMonth;
  const daysLeft = month.isWaiting ? 1 : Math.max(1, lastSpendDay - effectiveDay + 1);
  const daysElapsed = Math.max(1, effectiveDay);

  let committedUpcomingItems = 0;
  events.forEach((evt) => {
    // Upcoming planned expenses are committed bills; strictly future events (day > effectiveDay).
    // One planned on a card takes nothing from the accounts: it goes on that card's next bill (ADR 0083)
    if (evt.day > effectiveDay && !evt.isActual && evt.amount < 0 && !evt.isCardSpend && evt.passThroughKind !== 'held_return' && evt.itemType !== 'card-bill' && !evt.cardPaymentFor) {
      committedUpcomingItems += Math.abs(evt.amount);
    }
  });

  // Goals reserve this month's share (target ÷ months left), not the full target.
  const goalReserveInfo = getGoalMonthlyReserve(goals, { year, month: monthNum });
  const activeGoalsCost = goalReserveInfo.total;

  const { freeSurplus, rate: safeVelocityPerDay } = dailyLimit({
    balance: todayBalance, committed: committedUpcomingItems, floor: safetyFloor, goalReserve: activeGoalsCost, heldReserve, cardReserve, daysLeft
  });

  // Could today's balance clear the unbilled swipes, and what would it cost? Only for the running period.
  const unbilledCards = typeof currentDay === 'number' && currentDay >= 1
    ? unbilledPayoff({
        unbilled: cardUnbilled,
        spare: todayBalance - committedUpcomingItems - heldReserve - cardReserve - safetyFloor,
        goalSavings: activeGoalsCost,
        minimumBalance: safetyFloor,
        dueDate: cardDebt.filter((d) => d.unbilled > 0).map((d) => d.card.cycleDueDate).filter(Boolean).sort()[0] || null,
        currencySymbol: settings.currencySymbol || '₹'
      })
    : null;

  let totalAllSpentToDate = 0;
  (transactions || []).forEach((tx) => {
    if (salaryTx && isSameTransaction(tx, salaryTx)) {
      return;
    }
    if (!isDiscretionarySpend(tx)) {
      return;
    }
    {
      const txAmt = Math.round(Number(tx.amount) || 0);
      const txDay = getRelativeDay(tx.date, year, monthNum);
      if (txDay <= effectiveDay) {
        totalAllSpentToDate += txAmt;
      }
    }
  });

  const burnRatePerDay = totalAllSpentToDate > 0 ? Math.round(totalAllSpentToDate / daysElapsed) : 0;

  const paceStatus = classifyPace(safeVelocityPerDay, burnRatePerDay);

  const dynamicAllowance = unplannedAllowance > 0
    ? unplannedAllowance
    : (freeSurplus + totalUnplannedSpent);

  const allowanceLeft = unplannedAllowance > 0
    ? (unplannedAllowance - totalUnplannedSpent)
    : freeSurplus;

  const safeToSpendPerDay = unplannedAllowance > 0
    ? Math.max(0, Math.round(allowanceLeft / daysLeft))
    : safeVelocityPerDay;

  // The savings today's money covers, and what they are for (ADR 0108)
  const { floorReserve, goalSavings } = buildCashAllocation({
    todayBalance, committedUpcomingItems, safetyFloor, goalReserve: activeGoalsCost, heldReserve, cardReserve
  });
  const savingsFor = describeSavings({
    floorReserve,
    goalSavings,
    goals,
    goalReserve: goalReserveInfo,
    fund: getFundLeft(settings.emergencyFund, {
      todayBalance, committed: committedUpcomingItems, heldReserve, cardReserve, goalSavings, minimumBalance: safetyFloor
    })
  });

  const accountSummaries = summarizeAccounts({
    settings, transactions, salaryBankAccountId, isCardId, normalizedAccounts, primaryBankId,
    designatedSalaryBankId, currentDay, isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount,
    getCanonicalAccId, accountRunningBalances, accountInitialBalances, accountHeldOpening, events,
    accountDailyBalances, accountHeldByDay, heldAtDay, effectiveDay, daysLeft, daysElapsed, goalReserveInfo,
    floorReserve, goalSavings, savingsRows: savingsFor, creditCards, plannedOnCards, cal
  });

  const { accountsMap, accountSimulations } = indexAccountSummaries(accountSummaries, accountDailyBalances);

  normalizedAccounts.forEach((acc) => {
    if (acc.altId && !accountDailyBalances[acc.altId] && accountDailyBalances[acc.id]) {
      accountDailyBalances[acc.altId] = accountDailyBalances[acc.id];
    }
  });

  const totalLoggedIncome = (transactions || [])
    .filter((t) => t.isIncome && t.status !== 'cancelled' && t.status !== 'planned' && (!salaryTx || (t !== salaryTx && String(t._id || t.id) !== String(salaryTx._id || salaryTx.id))))
    .reduce((sum, t) => sum + Math.round(Number(t.amount) || 0), 0);
  const totalSimIncome = effectiveSalaryAmount + totalLoggedIncome;

  const grossSimExpenses = events
    .filter((e) => e.amount < 0 && e.itemType !== 'transfer' && e.itemType !== 'pass-through' && e.itemType !== 'card-bill' && !e.cardPaymentFor)
    .reduce((sum, e) => sum + Math.abs(e.amount), 0);
  // A refund of a spend (saved as a negative spend) gives that spending back
  const totalSimRefunds = events
    .filter((e) => isSpendRefundEvent(e))
    .reduce((sum, e) => sum + e.amount, 0);
  const totalSimExpenses = Math.max(0, grossSimExpenses - totalSimRefunds);

  const ownDailyBalances = toOwnPoints(dailyBalances, heldByDay);
  const aggLowestBalance = ownDailyBalances.length > 0
    ? Math.min(...ownDailyBalances.map((d) => d.balance))
    : lowestBalance;

  const unifiedLows = summarizeLowPoints(ownDailyBalances, {
    currentDay,
    floor: safetyFloor,
    fallbackDate: lowestDate,
    fallbackBalance: aggLowestBalance
  });

  const aggFloorBreached = accountSummaries.length > 0
    ? (aggLowestBalance < safetyFloor)
    : floorBreached;

  // 11b. Credit cards: what you owe, this cycle, and whether the next bill is payable
  const { cardSummaries, cardPayability } = outlookCards({
    settings, creditCards, nextIncome, safetyFloor, currentDay, events, endingBalance, heldEnding,
    cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled, plannedOnCards,
    transactions: transactions || [], goals, ownDailyBalances, cal
  });

  // 12. One row per day for the chart and the timeline
  const days = buildDayRows(dailyBalances, events, effectiveOpeningBalance, safetyFloor, heldByDay);

  return {
    events,
    allEvents: events,
    dailyBalances,
    days,
    endingBalance,
    todayBalance,
    todaysBalance: todayBalance,
    openingBalance: effectiveOpeningBalance,
    lowestBalance: aggLowestBalance,
    // Date of the same low point the balance comes from (was the event-loop date)
    lowestDate: dailyBalances.length > 0 && unifiedLows.lowest.balance === aggLowestBalance ? unifiedLows.lowest.date : lowestDate,
    lowestUpcomingBalance: unifiedLows.upcoming.balance,
    lowestUpcomingDate: unifiedLows.upcoming.date,
    pastBreach: unifiedLows.pastBreach,
    lowestBalanceDay: (() => {
      const match = days.find((d) => d.date === lowestDate || d.closingBalance === aggLowestBalance);
      return match ? match.day : 1;
    })(),
    safetyFloor,
    savings: floorReserve + goalSavings,
    savingsFor,
    floorBreached: aggFloorBreached,
    totalIncome: totalSimIncome,
    incomeAmount: totalSimIncome,
    totalPlannedExpenses: totalSimExpenses,
    // Spending that has actually happened (paid/logged), excluding transfers
    totalActualExpenses: events
      .filter((e) => e.amount < 0 && e.itemType !== 'transfer' && e.itemType !== 'pass-through' && e.itemType !== 'card-bill' && !e.cardPaymentFor && (e.isActual || e.isPaid))
      .reduce((sum, e) => sum + Math.abs(e.amount), 0),
    totalExpenses: totalSimExpenses,
    isSalaryCredited: Boolean(isSalaryMarkedCredited || salaryTx),
    salaryCreditedDate: salaryTx ? salaryTx.date : (settings.salaryCreditedDate || (isSalaryMarkedCredited ? formatDate(year, monthNum, 1) : null)),
    salaryTransactionId: salaryTx ? (salaryTx.id || salaryTx._id || null) : null,
    daysInMonth,
    currentDay,
    itemNetMap,
    unplannedAllowance: dynamicAllowance,
    totalUnplannedSpent,
    allowanceLeft,
    daysLeft,
    daysElapsed,
    // One unified daily limit, from unified figures. Summing per-account limits
    // let an account in deficit vanish (each was floored at 0) and ignored the
    // month's own safety floor, which only applies to the total.
    safeToSpendPerDay: accountSummaries.length > 0
      ? dailyLimit({ balance: todayBalance, committed: committedUpcomingItems, floor: safetyFloor, goalReserve: activeGoalsCost, heldReserve, cardReserve, daysLeft }).rate
      : safeToSpendPerDay,
    safeVelocity: (() => {
      // With accounts, the limit and pace come from unified figures, so an account
      // in deficit lowers the total instead of vanishing at 0.
      const { freeSurplus: free, rate } = accountSummaries.length > 0
        ? dailyLimit({ balance: todayBalance, committed: committedUpcomingItems, floor: safetyFloor, goalReserve: activeGoalsCost, heldReserve, cardReserve, daysLeft })
        : { freeSurplus, rate: safeVelocityPerDay };
      const pace = accountSummaries.length > 0 ? classifyPace(rate, burnRatePerDay) : paceStatus;
      return {
        safeVelocityPerDay: rate,
        rate,
        freeSurplus: free,
        burnRatePerDay,
        burnRate: burnRatePerDay,
        committedUpcomingItems,
        committedBills: committedUpcomingItems,
        activeGoalsCost,
        goalReserve: activeGoalsCost,
        heldReserve,
        cardReserve,
        cardPlanned,
        daysLeft,
        daysElapsed,
        paceStatus: pace,
        status: pace
      };
    })(),
    // Credit cards (ADR 0070)
    cardReserve,
    cardUnbilled,
    // Planned on cards and not owed yet: set aside from nothing (ADR 0111)
    cardPlanned,
    cardLiability: cardReserve + cardUnbilled,
    unbilledCards,
    cards: cardSummaries,
    cardPayability,
    // Held & Lent money (pass-through): never income or expense
    heldReserve,
    heldForOthers: heldReserve,
    lentOutstanding: lentToday,
    heldByDay,
    passThrough: (() => {
      const sums = { heldIn: 0, heldReturned: 0, lentOut: 0, lentRepaid: 0 };
      events.forEach((e) => {
        if (e.itemType !== 'pass-through' || !(e.isActual || e.isPaid)) return;
        const amt = Math.abs(e.amount);
        if (e.passThroughKind === 'held_in') sums.heldIn += amt;
        else if (e.passThroughKind === 'held_return') sums.heldReturned += amt;
        else if (e.passThroughKind === 'lent_out') sums.lentOut += amt;
        else if (e.passThroughKind === 'lent_repaid') sums.lentRepaid += amt;
      });
      return {
        ...sums,
        heldOpening: heldOpeningBalance,
        lentOpening: lentOpeningBalance,
        heldEnding,
        lentEnding
      };
    })(),
    accounts: accountsMap,
    accountSummaries,
    accountDailyBalances,
    accountSimulations
  };
}
