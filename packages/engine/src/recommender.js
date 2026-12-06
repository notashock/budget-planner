import { getDaysInMonth, formatDate, clampDayToMonth } from './calendar.js';
import { simulate } from './simulator.js';

/**
 * Goal statuses the engine evaluates for a purchase-date recommendation.
 * `logged` is the open state a goal is created in (ADR 0064); `active` is what
 * Reactivate sets after a deferral; `evaluating` / `ready` are legacy names.
 * A goal with no status is treated as open. `deferred`, `achieved` and
 * `dropped` are parked or closed and are passed through untouched.
 */
const EVALUABLE_GOAL_STATUSES = new Set(['logged', 'active', 'evaluating', 'ready', 'scheduled']);

/** Whole currency units with Indian digit grouping, for user-facing explanations. */
function money(minor, symbol = '₹', scale = 100) {
  const major = Math.round((Number(minor) || 0) / (Number(scale) || 100));
  return `${major < 0 ? '-' : ''}${symbol}${Math.abs(major).toLocaleString('en-IN')}`;
}

/** Day-to-day (unplanned) spends in a period's transactions, in minor units. */
function unplannedAmounts(transactions) {
  return (transactions || [])
    .filter((tx) => {
      if (tx.isIncome) return false;
      if (['held_in', 'held_return', 'lent_out', 'lent_repaid'].includes(tx.origin)) return false;
      if (Number(tx.amount) <= 0) return false;
      // Pending debits are real outflows already committed, so they count toward pace
      if (tx.status && tx.status !== 'successful' && tx.status !== 'pending') return false;
      if (tx.origin === 'spot') return true;
      if (!tx.plannedItemId && tx.origin !== 'planned' && tx.origin !== 'goal') return true;
      return false;
    })
    .map((tx) => Math.round(Number(tx.amount)));
}

/**
 * Daily day-to-day spending rate over `days`. One-off spikes are capped at the
 * 90th percentile so a single big purchase does not set the pace for the month.
 * shortcut: the cap needs 5+ spends to mean anything; below that amounts are used as-is.
 * @param {Array<object>} transactions
 * @param {number} days
 * @returns {number} minor units per day
 */
export function unplannedDailyRate(transactions, days) {
  const amounts = unplannedAmounts(transactions);
  let cap = Infinity;
  if (amounts.length >= 5) {
    const sorted = [...amounts].sort((a, b) => a - b);
    cap = sorted[Math.ceil(0.9 * sorted.length) - 1];
  }
  const total = amounts.reduce((sum, a) => sum + Math.min(a, cap), 0);
  return Math.round(total / Math.max(1, days));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Goal Date Estimation Pipeline
 * 
 * Dynamically estimates the optimal future date to execute a purchase goal within
 * the current month by:
 * 1. Restricting candidate dates strictly to future/current days (currentDay..daysInMonth).
 * 2. Analysing user spending pattern (actual daily burn rate vs planned allowance).
 * 3. Clearing heavy upcoming bills first (e.g. rent, fixed recurring items) to avoid cash squeezes.
 * 4. Finding the safe date that maximizes cash reserve while preserving safety floor.
 * 5. Optionally verifying designated Funding Source (Bank Account / Wallet) solvency.
 * 6. If no day in the month safely maintains the floor or account balance, returns feasible: false with
 *    recommendedDate: null (never returns a misleading date).
 * 
 * @param {object} settings - Simulation settings including openingBalance, incomeAmount, safetyFloor, unplannedAllowance, currentDay
 * @param {Array<object>} items - Planned budget items
 * @param {object} month - { year, month }
 * @param {number} purchaseAmount - Goal target price in minor units
 * @param {Array<object>} [transactions=[]] - Logged transactions for spending velocity analysis
 * @param {Array<object>} [goals=[]] - Active purchase goals
 * @param {Array<object>} [transfers=[]] - Paired Account Transfers
 * @param {object|null} [fundingSource=null] - Optional funding account constraints { id, type, name, minimumBalance }
 * 
 * @returns {{
 *   recommendedDate: string | null,
 *   recommendedDay: number | null,
 *   feasible: boolean,
 *   projectedLowestBalance: number,
 *   savingsBuffer: number,
 *   projectedFloorDeficit?: number,
 *   explanation: string,
 *   pipelineDetails?: {
 *     currentDay: number,
 *     burnRatePerDay: number,
 *     heavyBillDays: number[],
 *     safeDaysCount: number
 *   }
 * }}
 */
export function recommendPurchaseDate(
  settings = {},
  items = [],
  month = { year: 2026, month: 1 },
  purchaseAmount = 0,
  transactions = [],
  goals = [],
  transfers = [],
  fundingSource = null
) {
  const { year, month: monthNum } = month;
  const daysInMonth = getDaysInMonth(year, monthNum);
  const safetyFloor = Math.round(settings.safetyFloor ?? 0);
  const cost = Math.abs(Math.round(purchaseAmount || 0));

  const resolvedFundingSource = fundingSource || settings.fundingSource || null;
  const currencySymbol = settings.currencySymbol || '₹';
  const scale = settings.scale || 100;

  // Pipeline Step 1: Candidate date window restricted strictly to future dates relative to present
  let currentDay = 1;
  let candidateStartDay = 1;

  if (typeof settings.currentDay === 'number') {
    currentDay = Math.floor(settings.currentDay);
    // Active month: today onward (ADR 0006: d >= currentDay). Future month (currentDay 0): Day 1 onward.
    candidateStartDay = currentDay >= 1 ? currentDay : 1;
  } else if (settings.currentDay === null) {
    // Explicitly a completed past month
    return {
      recommendedDate: null,
      recommendedDay: null,
      feasible: false,
      status: 'infeasible',
      projectedLowestBalance: 0,
      savingsBuffer: 0,
      projectedFloorDeficit: cost,
      explanation: 'Month has concluded. Defer goal to the following month.'
    };
  } else {
    // currentDay not specified; default to starting from Day 1
    currentDay = 1;
    candidateStartDay = 1;
  }

  if (candidateStartDay > daysInMonth) {
    return {
      recommendedDate: null,
      recommendedDay: null,
      feasible: false,
      status: 'infeasible',
      projectedLowestBalance: 0,
      savingsBuffer: 0,
      projectedFloorDeficit: cost,
      explanation: 'No remaining future dates exist in this month. Defer to the following month.'
    };
  }

  // Pipeline Step 2: Spending pace. This cycle's rate is blended with the median
  // of past cycles (settings.burnHistory, minor units/day), leaning on history
  // early in the cycle when a few days of data say little.
  const daysPassed = Math.max(1, currentDay);
  const actualDailyBurnRate = unplannedDailyRate(transactions, daysPassed);
  const burnHistory = (Array.isArray(settings.burnHistory) ? settings.burnHistory : [])
    .map(Number)
    .filter((r) => Number.isFinite(r) && r >= 0);
  const historyWeight = burnHistory.length > 0 ? 1 - Math.min(1, daysPassed / daysInMonth) : 0;
  const pacedRate = Math.round(
    (1 - historyWeight) * actualDailyBurnRate + historyWeight * (burnHistory.length > 0 ? median(burnHistory) : 0)
  );
  const plannedDailyRate = settings.unplannedAllowance
    ? Math.round(settings.unplannedAllowance / daysInMonth)
    : 0;
  const effectiveBurnRate = Math.max(pacedRate, plannedDailyRate);

  // Pipeline Step 3: Heavy scheduled bills, reported for the UI only. Timing around
  // them is already covered: every candidate must keep the floor through month end.
  const heavyBillThreshold = settings.incomeAmount > 0
    ? Math.round(settings.incomeAmount * 0.15)
    : Math.max(cost, 10000);

  const heavyBillDays = new Set();
  items.forEach((item) => {
    if (item.status && item.status !== 'planned') return;
    let d = 1;
    if (item.date || item.plannedDate) {
      const parts = (item.plannedDate || item.date).split('-');
      if (parts.length === 3) {
        d = clampDayToMonth(parseInt(parts[2], 10), daysInMonth);
      }
    } else if (item.type === 'recurring' || item.isFixed || item.dayOfMonth) {
      d = clampDayToMonth(item.dayOfMonth ?? 1, daysInMonth);
    } else {
      d = clampDayToMonth(item.day ?? 1, daysInMonth);
    }
    const amt = Math.round(item.plannedAmount ?? item.amount ?? 0);
    if (d >= currentDay && amt >= heavyBillThreshold) {
      heavyBillDays.add(d);
    }
  });

  // Pipeline Step 4: Compute baseline simulation timeline (same as Plan screen)
  const baselineSim = simulate(settings, items, month, transactions, goals, transfers);

  // The simulated timeline holds only scheduled and logged money; day-to-day spending
  // still to come is not in it. Provide for it (prudence): every point is reduced by
  // the burn expected between today and that point.
  const burnUntil = (day) => effectiveBurnRate * Math.max(0, day - currentDay);

  const safeCandidates = [];
  let highestBuffer = -Infinity;
  let highestRawBuffer = -Infinity;
  let bestLowestBalance = -Infinity;
  let bestLowestDate = null;
  let accountDeficitFound = false;

  for (let d = candidateStartDay; d <= daysInMonth; d++) {
    // Gather all running balances from day d through month-end
    const candidatePoints = [
      ...baselineSim.dailyBalances.filter((p) => p.day >= d).map((p) => ({ balance: p.balance, date: p.date, day: p.day })),
      ...baselineSim.events.filter((e) => e.day >= d).map((e) => ({ balance: e.balanceAfter, date: e.date, day: e.day }))
    ];

    let minRawBalance = baselineSim.endingBalance;
    let minBalanceFromDToEnd = baselineSim.endingBalance - burnUntil(daysInMonth);
    let minPointDate = formatDate(year, monthNum, daysInMonth);

    if (candidatePoints.length > 0) {
      minRawBalance = Infinity;
      minBalanceFromDToEnd = Infinity;
      for (const pt of candidatePoints) {
        if (pt.balance < minRawBalance) minRawBalance = pt.balance;
        const paced = pt.balance - burnUntil(pt.day);
        if (paced < minBalanceFromDToEnd) {
          minBalanceFromDToEnd = paced;
          minPointDate = pt.date;
        }
      }
    }

    // Safety buffer: lowest pace-adjusted balance from the purchase date to month-end, minus price, minus floor
    const buffer = minBalanceFromDToEnd - cost - safetyFloor;
    const projectedLowest = minBalanceFromDToEnd - cost;
    // Same test without future day-to-day spend: tells "tight" apart from "unaffordable"
    const rawBuffer = minRawBalance - cost - safetyFloor;
    if (rawBuffer > highestRawBuffer) highestRawBuffer = rawBuffer;

    if (buffer > highestBuffer) {
      highestBuffer = buffer;
      bestLowestBalance = projectedLowest;
      bestLowestDate = minPointDate;
    }

    // Check if aggregate balance on day d itself (after spending until then) can absorb the cost
    const dayBalancePoint = baselineSim.dailyBalances.find((p) => p.day === d);
    const balanceOnDay = dayBalancePoint ? dayBalancePoint.balance - burnUntil(d) : minBalanceFromDToEnd;
    const canAffordOnDay = (balanceOnDay - cost) >= safetyFloor;

    // Check designated funding source solvency if configured
    let fundingSourceSafe = true;
    if (resolvedFundingSource && resolvedFundingSource.id) {
      const accDaily = baselineSim.accountDailyBalances?.[String(resolvedFundingSource.id)] || [];
      const accRemaining = accDaily.filter((p) => p.day >= d);
      const minAccBal = accRemaining.length > 0
        ? Math.min(...accRemaining.map((p) => p.balance))
        : 0;
      const minRequired = Math.round(Number(resolvedFundingSource.minimumBalance) || 0);

      if ((minAccBal - cost) < minRequired) {
        fundingSourceSafe = false;
        accountDeficitFound = true;
      }
    }

    if (buffer >= 0 && canAffordOnDay && fundingSourceSafe) {
      safeCandidates.push({
        day: d,
        date: formatDate(year, monthNum, d),
        minBalanceFromDToEnd,
        projectedLowestBalance: projectedLowest,
        savingsBuffer: buffer,
        lowestDate: minPointDate
      });
    }
  }

  // Pipeline Step 5: Decision & Selection with Daily Outflow Smoothing
  if (safeCandidates.length > 0) {
    // Every safe candidate already provides for spending pace (no unsafe fallback).
    // Take the earliest day that keeps at least 90% of the best achievable buffer:
    // as soon as it is safe, without giving up most of the headroom waiting for it.
    const bestBuffer = Math.max(...safeCandidates.map((c) => c.savingsBuffer));
    const chosen = safeCandidates.find((c) => c.savingsBuffer >= 0.9 * bestBuffer);

    return {
      recommendedDate: chosen.date,
      recommendedDay: chosen.day,
      feasible: true,
      status: 'safe',
      projectedLowestBalance: chosen.projectedLowestBalance,
      savingsBuffer: chosen.savingsBuffer,
      lowestDate: chosen.lowestDate,
      explanation: `Purchasing on ${chosen.date} preserves a safety buffer of ${money(chosen.savingsBuffer, currencySymbol, scale)} after clearing scheduled monthly obligations and accounting for spending pace.`,
      pipelineDetails: {
        currentDay,
        burnRatePerDay: effectiveBurnRate,
        heavyBillDays: Array.from(heavyBillDays),
        safeDaysCount: safeCandidates.length,
        paceSafeDaysCount: safeCandidates.length
      }
    };
  }

  // Pipeline Step 6: Infeasible
  const deficit = Math.abs(highestBuffer);
  // Affordable on scheduled money alone, but not once expected day-to-day spending is provided for
  const isTight = highestBuffer < 0 && highestRawBuffer >= 0;
  let status = isTight ? 'tight' : 'infeasible';
  let explanation = `Price is too high for this month. Purchasing would breach your safety floor by ${money(deficit, currencySymbol, scale)}. Wait for next month.`;
  if (isTight) {
    explanation = `Tight this month: at your spending pace of ${money(effectiveBurnRate, currencySymbol, scale)}/day, buying would breach your safety floor by ${money(deficit, currencySymbol, scale)}. Cut day-to-day spending or wait for next month.`;
  }
  if (accountDeficitFound && highestBuffer >= 0 && resolvedFundingSource) {
    status = 'account';
    explanation = `Selected funding account (${resolvedFundingSource.name || 'account'}) does not have sufficient balance to cover this purchase while respecting its minimum required balance. Transfer funds into this account or select a different funding source.`;
  }

  return {
    recommendedDate: null,
    recommendedDay: null,
    feasible: false,
    status,
    projectedLowestBalance: bestLowestBalance,
    savingsBuffer: highestBuffer,
    projectedFloorDeficit: deficit,
    lowestDate: bestLowestDate,
    explanation,
    pipelineDetails: {
      currentDay,
      burnRatePerDay: effectiveBurnRate,
      heavyBillDays: Array.from(heavyBillDays),
      safeDaysCount: 0
    }
  };
}

/**
 * Evaluates multiple purchase goals in sequential priority order, reserving funds from both the
 * unified cashflow and the designated funding accounts' daily balances.
 *
 * @param {object} params
 * @param {object} params.settings - Simulation settings (openingBalance, incomeAmount, accounts, etc.)
 * @param {Array<object>} params.items - Planned budget items
 * @param {object} params.month - { year, month }
 * @param {Array<object>} params.goals - Goals to evaluate
 * @param {Array<object>} [params.transactions=[]] - Real-world transactions
 * @param {Array<object>} [params.transfers=[]] - Inter-account transfers
 * @param {Array<object>} [params.accounts=[]] - Bank accounts and wallets
 * @returns {Array<object>} Evaluated goals with attached recommendation
 */
export function evaluateGoalsWithReservation({
  settings = {},
  items = [],
  month = { year: 2026, month: 1 },
  goals = [],
  transactions = [],
  transfers = [],
  accounts = []
}) {
  const normId = (val) => {
    if (!val) return null;
    if (typeof val === 'string') return val.trim();
    if (val._id) return String(val._id).trim();
    if (val.id) return String(val.id).trim();
    return String(val).trim();
  };

  // Build account lookup
  let allAccounts = [];
  if (Array.isArray(accounts) && accounts.length > 0) {
    allAccounts = accounts;
  } else if (Array.isArray(settings.accounts)) {
    allAccounts = settings.accounts;
  } else if (settings.accounts && (Array.isArray(settings.accounts.bankAccounts) || Array.isArray(settings.accounts.wallets))) {
    allAccounts = [
      ...(settings.accounts.bankAccounts || []),
      ...(settings.accounts.wallets || [])
    ];
  }

  const accountMap = new Map();
  allAccounts.forEach((acc) => {
    const id = normId(acc._id) || normId(acc.id);
    if (id) accountMap.set(id, acc);
  });

  const simSettings = {
    ...settings,
    accounts: allAccounts.length > 0 ? allAccounts : settings.accounts,
    transfers: Array.isArray(transfers) && transfers.length > 0 ? transfers : settings.transfers
  };

  // Clone items to accumulate synthetic reservations for feasible goals
  const committedItems = [...items];

  // Map goals with original indices for stable output order
  const indexedGoals = goals.map((g, idx) => ({
    originalIndex: idx,
    goal: g,
    priority: Number(g.priority ?? 0)
  }));

  // Sort by priority ascending (0 = High, 1 = Med, 2 = Low), then by original order / creation
  indexedGoals.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.originalIndex - b.originalIndex;
  });

  const evaluated = [];

  for (const item of indexedGoals) {
    const g = item.goal;
    const goalObj = typeof g.toObject === 'function' ? g.toObject() : (g._doc ? { ...g._doc } : { ...g });
    const isEvaluable = !goalObj.status || EVALUABLE_GOAL_STATUSES.has(String(goalObj.status).toLowerCase());

    if (!isEvaluable) {
      evaluated.push({
        originalIndex: item.originalIndex,
        goal: { ...goalObj }
      });
      continue;
    }

    // Resolve designated funding source
    let resolvedFunding = null;
    const targetAccountId = normId(g.fundingBankAccountId) || normId(g.fundingWalletId) || normId(g.fundingAccountId);
    if (targetAccountId && accountMap.has(targetAccountId)) {
      const acc = accountMap.get(targetAccountId);
      resolvedFunding = {
        id: normId(acc._id) || normId(acc.id),
        type: g.fundingSourceType || acc.type || 'bank',
        name: acc.name || 'Account',
        minimumBalance: Math.round(Number(acc.minimumBalance) || 0)
      };
    }

    const recommendation = recommendPurchaseDate(
      simSettings,
      committedItems,
      month,
      g.targetAmount,
      transactions,
      [],
      transfers,
      resolvedFunding
    );

    if (recommendation.feasible && recommendation.recommendedDay) {
      // Reserve this goal's funds on and after its recommendedDay
      committedItems.push({
        _id: `goal_res_${g._id || g.id || item.originalIndex}`,
        type: 'one-time',
        name: `[Goal Reserved] ${g.name}`,
        amount: Math.round(Number(g.targetAmount) || 0),
        day: recommendation.recommendedDay,
        date: recommendation.recommendedDate,
        accountType: resolvedFunding ? resolvedFunding.type : (g.fundingSourceType || null),
        bankAccountId: (resolvedFunding && resolvedFunding.type === 'bank') ? resolvedFunding.id : (g.fundingBankAccountId || null),
        walletId: (resolvedFunding && resolvedFunding.type === 'wallet') ? resolvedFunding.id : (g.fundingWalletId || null),
        isPaid: false
      });
    }

    if (goalObj.status === 'evaluating') goalObj.status = 'active';
    if (goalObj.status === 'ready') goalObj.status = 'scheduled';

    evaluated.push({
      originalIndex: item.originalIndex,
      goal: {
        ...goalObj,
        recommendation
      }
    });
  }

  // Restore original ordering
  evaluated.sort((a, b) => a.originalIndex - b.originalIndex);
  return evaluated.map((e) => e.goal);
}

