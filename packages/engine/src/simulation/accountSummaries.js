import { isSpendRefundEvent } from '../planInsights.js';
import {
  isDiscretionarySpend, summarizeLowPoints, isSameTransaction, dailyLimit, classifyPace
} from '../simulatorParts.js';
import { normalizeId, toOwnPoints } from './shared.js';

/**
 * Each account on its own: balance today, low points, room to spend and pace.
 */
export function summarizeAccounts({
  settings, transactions, salaryBankAccountId, isCardId, normalizedAccounts, primaryBankId,
  designatedSalaryBankId, currentDay, isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount,
  getCanonicalAccId, accountRunningBalances, accountInitialBalances, accountHeldOpening, events,
  accountDailyBalances, accountHeldByDay, heldAtDay, effectiveDay, daysLeft, daysElapsed, goalReserveInfo,
  cal
}) {
  const { year, monthNum, getRelativeDay, formatDate } = cal;
  // Build rich per-account summaries with isolated velocity and metrics
  const accountSummaries = normalizedAccounts.map((acc) => {
    const accId = acc.id;
    const matchesThisAcc = (id) => id === accId || (acc.altId && id === acc.altId);
    const isDesignatedSalaryBank = matchesThisAcc(getCanonicalAccId(salaryBankAccountId)) ||
                                   matchesThisAcc(getCanonicalAccId(designatedSalaryBankId)) ||
                                   matchesThisAcc(getCanonicalAccId(primaryBankId));

    let accToday = accountRunningBalances[accId];
    if (currentDay === 0) {
      const isThisAccSalaryTarget = isDesignatedSalaryBank;
      const initBal = accountInitialBalances[accId];
      accToday = (isThisAccSalaryTarget && (isSalaryMarkedCredited || salaryTx))
        ? (initBal + effectiveSalaryAmount)
        : initBal;
    } else if (currentDay !== null) {
      const point = (accountDailyBalances[accId] || []).find((p) => p.day === currentDay);
      if (point) accToday = point.balance;
    }

    const minBal = acc.minimumBalance || 0;

    // Per-account income and expenses
    let accIncome = 0;
    let accExpenses = 0;
    let accCommitted = 0;
    let accCardReserve = 0; // card bills this account will pay
    events.forEach((evt) => {
      const evtBank = getCanonicalAccId(evt.bankAccountId);
      const evtWall = getCanonicalAccId(evt.walletId);
      const sBank = getCanonicalAccId(evt.sourceBankAccountId);
      const sWall = getCanonicalAccId(evt.sourceWalletId);
      const dBank = getCanonicalAccId(evt.destinationBankAccountId);
      const dWall = getCanonicalAccId(evt.destinationWalletId);

      const isDirectMatch = matchesThisAcc(evtBank) || matchesThisAcc(evtWall);
      const isTransferSrc = matchesThisAcc(sBank) || matchesThisAcc(sWall);
      const isTransferDst = matchesThisAcc(dBank) || matchesThisAcc(dWall);

      const isSalaryTarget = (evt.isSalary || evt.itemType === 'income' || evt.itemType === 'salary') && isDesignatedSalaryBank;
      const isUnassignedExpense = (!evtBank || accountRunningBalances[evtBank] === undefined) &&
                                  (!evtWall || accountRunningBalances[evtWall] === undefined) &&
                                  !sBank && !sWall && isDesignatedSalaryBank;

      const isSrc = isDirectMatch || isTransferSrc || isUnassignedExpense;
      const isDst = isTransferDst || isSalaryTarget || (evt.amount > 0 && isDirectMatch);

      if (evt.isCardSpend) return;
      const isPt = evt.itemType === 'pass-through';
      const isCardMove = evt.itemType === 'card-bill' || Boolean(evt.cardPaymentFor) || evt.sourceIsCard || evt.destinationIsCard;
      if (isSpendRefundEvent(evt) && isDirectMatch) {
        // A refund gives spending back; it isn't income
        accExpenses -= evt.amount;
      } else if (evt.amount > 0 && isDst && !isPt && !isCardMove) {
        accIncome += evt.amount;
      }
      if (evt.amount < 0 && isSrc) {
        if (!isPt && !isCardMove) accExpenses += Math.abs(evt.amount);
        // Consider all upcoming planned expenses as committed bills; strictly future events (day > effectiveDay)
        if (evt.day > effectiveDay && !evt.isActual && evt.passThroughKind !== 'held_return') {
          if (evt.cardPaymentFor) accCardReserve += Math.abs(evt.amount);
          else accCommitted += Math.abs(evt.amount);
        }
      }
    });

    let accSpentToDate = 0;
    (transactions || []).forEach((tx) => {
      // Exclude main salary transaction from expense burn pace
      if (salaryTx && isSameTransaction(tx, salaryTx)) {
        return;
      }
      // Only discretionary spending counts toward the pace (no bills, goals, transfers)
      if (!isDiscretionarySpend(tx)) {
        return;
      }
      // Card swipes belong to the card, not to a cash account
      if (isCardId(normalizeId(tx.accountId || tx.bankAccountId))) {
        return;
      }

      const txBank = getCanonicalAccId(tx.bankAccountId);
      const txWall = getCanonicalAccId(tx.walletId);

      // Strict account attribution:
      // If tx.accountType is explicitly 'wallet', it only matches this wallet
      // If tx.accountType is explicitly 'bank', it only matches this bank
      // If tx.accountType is unassigned, fallback to designated salary bank if no account matches
      // Server rows carry the account only as accountId (bridged to bankAccountId),
      // whatever its type, so a wallet spend may have no walletId. Any other row
      // with an account id (bank, cash, or a type the server could not resolve)
      // matches that account strictly, as it did when every row said 'bank'.
      let isTxAcct = false;
      if (tx.accountType === 'wallet') {
        isTxAcct = matchesThisAcc(txWall || txBank);
      } else if (tx.accountType === 'bank' || (tx.accountId && (!tx.accountType || tx.accountType === 'cash' || tx.accountType === 'credit_card'))) {
        isTxAcct = matchesThisAcc(txBank);
      } else {
        const isWalletMatch = matchesThisAcc(txWall);
        const isBankMatch = matchesThisAcc(txBank);
        const isFallback = (!txBank || accountRunningBalances[txBank] === undefined) &&
                           (!txWall || accountRunningBalances[txWall] === undefined) &&
                           isDesignatedSalaryBank;
        isTxAcct = isWalletMatch || isBankMatch || isFallback;
      }

      if (isTxAcct && !tx.isIncome) {
        const txAmt = Math.round(Number(tx.amount) || 0);
        const txDay = getRelativeDay(tx.date, year, monthNum);
        if (txDay <= effectiveDay) {
          accSpentToDate += txAmt;
        }
      }
    });

    // This account's share of goal reserves (goals funded from this account)
    const accGoals = goalReserveInfo.items
      .filter((it) => it.fundingIds.some((fid) => matchesThisAcc(fid)))
      .reduce((sum, it) => sum + it.reserve, 0);

    const accHeldEnding = events.length > 0
      ? ((events[events.length - 1].accountHeld || {})[accId] || 0)
      : (accountHeldOpening[accId] || 0);
    const accHeld = heldAtDay(accountHeldByDay[accId] || {}, accountHeldOpening[accId] || 0, accHeldEnding);

    const { freeSurplus: accFreeSurplus, rate: accSafeVelocity } = dailyLimit({
      balance: accToday, committed: accCommitted, floor: minBal, goalReserve: accGoals, heldReserve: accHeld, cardReserve: accCardReserve, daysLeft
    });
    const accBurnRate = accSpentToDate > 0 ? Math.round(accSpentToDate / daysElapsed) : 0;
    const accPaceStatus = classifyPace(accSafeVelocity, accBurnRate);

    const accLows = summarizeLowPoints(toOwnPoints(accountDailyBalances[accId] || [], accountHeldByDay[accId]), {
      currentDay,
      floor: minBal,
      fallbackDate: formatDate(year, monthNum, 1),
      fallbackBalance: (accountInitialBalances[accId] || 0) - (accountHeldOpening[accId] || 0)
    });
    const lowestBal = accLows.lowest.balance;
    const lowestDt = accLows.lowest.date;

    const floorBreached = lowestBal < minBal;

    return {
      id: accId,
      altId: acc.altId || null,
      type: acc.type,
      name: acc.name,
      institution: acc.institution || '',
      accountType: acc.accountType || '',
      accountNumberMasked: acc.accountNumberMasked || '',
      openingBalance: accountInitialBalances[accId],
      endingBalance: accountRunningBalances[accId],
      todayBalance: accToday,
      lowestBalance: lowestBal,
      lowestDate: lowestDt,
      lowestUpcomingBalance: accLows.upcoming.balance,
      lowestUpcomingDate: accLows.upcoming.date,
      pastBreach: accLows.pastBreach,
      minimumBalance: minBal,
      floorBreached,
      heldForOthers: accHeld,
      incomeAmount: accIncome,
      totalExpenses: Math.max(0, accExpenses),
      isPrimary: Boolean(acc.isPrimary),
      isArchived: Boolean(acc.isArchived),
      isSalaryCredited: Boolean(isSalaryMarkedCredited || salaryTx),
      salaryCreditedDate: salaryTx ? salaryTx.date : (settings.salaryCreditedDate || (isSalaryMarkedCredited ? formatDate(year, monthNum, 1) : null)),
      safeVelocity: {
        rate: accSafeVelocity,
        safeVelocityPerDay: accSafeVelocity,
        status: accPaceStatus,
        paceStatus: accPaceStatus,
        freeSurplus: accFreeSurplus,
        burnRate: accBurnRate,
        burnRatePerDay: accBurnRate,
        committedBills: accCommitted,
        committedUpcomingItems: accCommitted,
        totalAllowance: accFreeSurplus + accSpentToDate,
        allowanceLeft: accFreeSurplus,
        activeGoalsCost: accGoals,
        heldReserve: accHeld,
        cardReserve: accCardReserve,
        daysLeft,
        daysElapsed
      }
    };
  });

  return accountSummaries;
}
