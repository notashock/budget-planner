import { getDaysInMonth, formatDate, clampDayToMonth } from './calendar.js';
import { simulate, cycleFrame } from './simulator.js';
import { scoreCardPayability, daysBetween } from './cardPayability.js';
import { getGoalMonthlyReserve } from './planInsights.js';

/**
 * Goal statuses the engine evaluates for a purchase-date recommendation.
 * `logged` is the open state a goal is created in (ADR 0064); `active` is what
 * Reactivate sets after a deferral; `evaluating` / `ready` are legacy names.
 * A goal with no status is treated as open. `deferred`, `achieved` and
 * `dropped` are parked or closed and are passed through untouched, and so is
 * `scheduled`: its payment is already in the planned transactions, so reserving
 * it here as well would take the money twice.
 */
const EVALUABLE_GOAL_STATUSES = new Set(['logged', 'active', 'evaluating', 'ready']);

/** Whole currency units with Indian digit grouping, for user-facing explanations. */
function money(minor, symbol = '₹', scale = 100) {
  const major = Math.round((Number(minor) || 0) / (Number(scale) || 100));
  // Lakh/crore grouping for rupees, thousands grouping otherwise
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  return `${major < 0 ? '−' : ''}${symbol}${Math.abs(major).toLocaleString(locale)}`;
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

/** ISO date `days` after `iso`. */
function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** ISO date one month after `iso`, clamped to that month's last day. */
function addMonthIso(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** The period after `month`: the next calendar month, or for a salary cycle the same span one month on. */
function nextPeriodOf(month, frame) {
  const year = month.month === 12 ? month.year + 1 : month.year;
  const monthNum = month.month === 12 ? 1 : month.month + 1;
  if (!frame) return { year, month: monthNum };
  return { year, month: monthNum, startDate: addDaysIso(month.endDate, 1), endDate: addMonthIso(month.endDate) };
}

/**
 * The best card to put this purchase on, if any: enough credit left and the next
 * bill still comfortably payable (band comfortable / on-track) with the purchase
 * added. Paying by card moves the cash out to the bill's due date.
 * @returns {object|null}
 */
function bestCardOption(cards, cost, swipeDate, burnRatePerDay = 0) {
  const options = (cards || [])
    .filter((c) => c.payability && c.nextDueDate && c.availableCredit !== null && c.availableCredit >= cost)
    .map((c) => {
      const p = c.payability;
      const days = Math.max(0, daysBetween(swipeDate, c.nextDueDate));
      const after = scoreCardPayability({
        billedUnpaid: c.billedUnpaid,
        unbilledSoFar: c.unbilledSoFar + cost,
        projectedCycleSpend: Math.max(0, p.projectedBill - c.billedUnpaid) + cost,
        // Day-to-day spending until the due date comes out of the same cash (prudence)
        capacity: p.capacity - burnRatePerDay * days,
        daysRemaining: p.daysRemaining,
        creditLimit: c.creditLimit,
        outstanding: c.outstanding + cost,
        history: c.history || [],
        dueDate: c.nextDueDate
      });
      // Swiping the day after the statement date puts the purchase on the next bill, a month later.
      // shortcut: that later bill is not scored (it falls in a cycle not simulated yet).
      const afterStatement = c.nextStatementDate && c.nextStatementDate >= swipeDate ? addDaysIso(c.nextStatementDate, 1) : null;
      return {
        cardId: c.id,
        cardName: c.name,
        swipeDate,
        billDueDate: c.nextDueDate,
        interestFreeDays: days,
        payabilityBand: after.band,
        payabilityScore: after.score,
        laterSwipeDate: afterStatement,
        laterBillDueDate: afterStatement ? addMonthIso(c.nextDueDate) : null
      };
    })
    .filter((o) => o.payabilityBand === 'comfortable' || o.payabilityBand === 'on-track')
    .sort((a, b) => b.payabilityScore - a.payabilityScore || b.interestFreeDays - a.interestFreeDays);
  return options[0] || null;
}

/** Consecutive days with the same reason, as { from, to, reason } ranges. */
function toRanges(days) {
  const ranges = [];
  for (const { date, reason } of days) {
    const last = ranges[ranges.length - 1];
    if (last && last.reason === reason) last.to = date;
    else ranges.push({ from: date, to: date, reason });
  }
  return ranges;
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
  // A salary cycle (26 Nov - 25 Dec) is scanned on its own days, the same frame the simulator uses
  const frame = cycleFrame(month);
  const daysInMonth = frame ? frame.length : getDaysInMonth(year, monthNum);
  const dateOfDay = (d) => (frame ? frame.dateOf(d) : formatDate(year, monthNum, d));
  const dayOfDate = (iso) => clampDayToMonth(frame ? frame.dayOf(iso) : parseInt(iso.split('-')[2], 10), daysInMonth);
  const dayOfMonthDay = (dom) => (frame ? frame.domDay(dom) : clampDayToMonth(dom, daysInMonth));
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
    // currentDay is a day of the month; inside a cycle it means that date's day in the cycle
    if (frame && currentDay >= 1) currentDay = frame.todayDay(currentDay, settings.todayDate);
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

  // Sinking funds: other open goals with a target date set aside this period's
  // share (target / periods left) before this purchase can use the money.
  const goalProvision = settings.isNextCycleProjection
    ? 0
    : getGoalMonthlyReserve(settings.provisionGoals || [], { year, month: monthNum }).total;

  // This period's recurring bills: repeated in the next-cycle projection and the
  // base for the suggested safety floor
  const recurringItems = items.filter((i) => i.type === 'recurring' && !i.isIncome);
  // A legacy item and its planned transaction are one plan; count it once
  const recurringItemIds = new Set(recurringItems.map((i) => String(i.id || i._id)));
  const recurringBills = [
    ...recurringItems,
    ...(transactions || []).filter((t) => t.status === 'planned' && (t.recurrence || t.recurrenceDay) && !t.isIncome
      && !recurringItemIds.has(String(t.legacyItemId)) && !recurringItemIds.has(String(t.plannedItemId)))
  ].map((r, i) => ({
    id: `next_${r.id || r._id || i}`,
    type: 'recurring',
    name: r.name,
    amount: Math.abs(Math.round(Number(r.plannedAmount ?? r.amount) || 0)),
    dayOfMonth: Number(r.recurrenceDay || r.dayOfMonth) || Number(String(r.plannedDate || r.date || '').slice(8, 10)) || 1,
    isFixed: true
  }));

  // Emergency reserve guidance: N months (default 3) of fixed bills. Reported, not enforced.
  const floorMonths = Number(settings.floorMonths) > 0 ? Number(settings.floorMonths) : 3;
  const monthlyFixedOutflow = recurringBills.reduce((sum, b) => sum + b.amount, 0);
  const suggestedFloor = floorMonths * monthlyFixedOutflow;
  const floorAdvice = !settings.isNextCycleProjection && suggestedFloor > safetyFloor
    ? { suggestedFloor, months: floorMonths, monthlyFixedOutflow, currentFloor: safetyFloor }
    : null;
  const floorNote = floorAdvice
    ? ` Your safety floor is below ${floorMonths} months of fixed bills (${money(suggestedFloor, currencySymbol, scale)}); consider raising it.`
    : '';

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
      const iso = item.plannedDate || item.date;
      if (iso.split('-').length === 3) {
        d = dayOfDate(iso);
      }
    } else if (item.type === 'recurring' || item.isFixed || item.dayOfMonth) {
      d = dayOfMonthDay(item.dayOfMonth ?? 1);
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

  /** The floor test for buying on day `d`, against a simulated timeline. */
  const evaluateDay = (sim, d) => {
    // Gather all running balances from day d through month-end
    const candidatePoints = [
      ...sim.dailyBalances.filter((p) => p.day >= d).map((p) => ({ balance: p.balance, date: p.date, day: p.day })),
      ...sim.events.filter((e) => e.day >= d).map((e) => ({ balance: e.balanceAfter, date: e.date, day: e.day }))
    ];

    let minRawBalance = sim.endingBalance;
    let minBalanceFromDToEnd = sim.endingBalance - burnUntil(daysInMonth);
    let minPointDate = dateOfDay(daysInMonth);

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
    const buffer = minBalanceFromDToEnd - cost - safetyFloor - goalProvision;
    // Same test without future day-to-day spend: tells "tight" apart from "unaffordable"
    const rawBuffer = minRawBalance - cost - safetyFloor - goalProvision;

    // Check if aggregate balance on day d itself (after spending until then) can absorb the cost
    const dayBalancePoint = sim.dailyBalances.find((p) => p.day === d);
    const balanceOnDay = dayBalancePoint ? dayBalancePoint.balance - burnUntil(d) : minBalanceFromDToEnd;
    const canAffordOnDay = (balanceOnDay - cost - goalProvision) >= safetyFloor;

    // Check designated funding source solvency if configured
    let fundingSourceSafe = true;
    if (resolvedFundingSource && resolvedFundingSource.id) {
      const accDaily = sim.accountDailyBalances?.[String(resolvedFundingSource.id)] || [];
      const accRemaining = accDaily.filter((p) => p.day >= d);
      const minAccBal = accRemaining.length > 0
        ? Math.min(...accRemaining.map((p) => p.balance))
        : 0; // an account the simulation does not know (archived, deleted) cannot fund the purchase
      const minRequired = Math.round(Number(resolvedFundingSource.minimumBalance) || 0);
      fundingSourceSafe = (minAccBal - cost) >= minRequired;
    }

    return {
      day: d,
      date: dateOfDay(d),
      minBalanceFromDToEnd,
      projectedLowestBalance: minBalanceFromDToEnd - cost,
      savingsBuffer: buffer,
      rawBuffer,
      lowestDate: minPointDate,
      fundingSourceSafe,
      safe: buffer >= 0 && canAffordOnDay && fundingSourceSafe,
      // Why the day fails, first cause first: the floor on scheduled money alone, then
      // expected day-to-day spending, then other goals' set-asides, then the day itself, then the account
      reason: rawBuffer + goalProvision < 0 ? 'floor'
        : buffer + goalProvision < 0 ? 'pace'
          : buffer < 0 ? 'goal_reserve'
            : !canAffordOnDay ? 'day_balance'
              : !fundingSourceSafe ? 'account_min'
                : null
    };
  };

  const safeCandidates = [];
  let highestBuffer = -Infinity;
  let highestRawBuffer = -Infinity;
  let bestLowestBalance = -Infinity;
  let bestLowestDate = null;
  let accountDeficitFound = false;

  const allDays = [];
  for (let d = candidateStartDay; d <= daysInMonth; d++) {
    const day = evaluateDay(baselineSim, d);
    allDays.push(day);
    if (day.rawBuffer > highestRawBuffer) highestRawBuffer = day.rawBuffer;
    if (day.savingsBuffer > highestBuffer) {
      highestBuffer = day.savingsBuffer;
      bestLowestBalance = day.projectedLowestBalance;
      bestLowestDate = day.lowestDate;
    }
    if (!day.fundingSourceSafe) accountDeficitFound = true;
    if (day.safe) safeCandidates.push(day);
  }

  /**
   * Projects the next period from this one's closing position and re-runs the
   * recommender on it: paced closing cash, next salary (settings.nextIncome),
   * this period's recurring bills again, and card balances still owed.
   * shortcut: aggregate cash only, no per-account or funding-source check and no
   * one-off plans already made for next period; upgrade once next periods are
   * created ahead of time.
   */
  function projectNextCycle() {
    const nextPeriod = nextPeriodOf(month, frame);
    const nextStart = frame ? nextPeriod.startDate : formatDate(nextPeriod.year, nextPeriod.month, 1);
    const nextEnd = frame ? nextPeriod.endDate : formatDate(nextPeriod.year, nextPeriod.month, getDaysInMonth(nextPeriod.year, nextPeriod.month));
    const thisEnd = dateOfDay(daysInMonth);

    const cardDues = (baselineSim.cards || [])
      .filter((c) => c.endingOutstanding > 0)
      .map((c) => {
        let due = c.nextDueDate && c.nextDueDate > thisEnd ? c.nextDueDate : nextStart;
        if (due > nextEnd) due = nextEnd; // still owed; provide for it within the period
        return { id: `next_card_${c.id}`, type: 'one-time', name: `${c.name} bill`, amount: c.endingOutstanding, date: due };
      });

    const nextIncome = settings.nextIncome && Number(settings.nextIncome.amount) > 0 ? settings.nextIncome : null;
    const next = recommendPurchaseDate(
      {
        openingBalance: Math.round(baselineSim.endingBalance - burnUntil(daysInMonth)),
        incomeAmount: nextIncome ? Math.round(Number(nextIncome.amount)) : 0,
        incomeCreditDate: nextIncome?.date || undefined,
        incomeCreditDay: nextIncome?.date ? Number(nextIncome.date.slice(8, 10)) : 1,
        safetyFloor,
        unplannedAllowance: settings.unplannedAllowance || 0,
        burnHistory: [effectiveBurnRate],
        currentDay: 0,
        currencySymbol,
        scale,
        isNextCycleProjection: true
      },
      [...recurringBills, ...cardDues],
      nextPeriod,
      cost
    );
    return {
      recommendedDate: next.recommendedDate,
      status: next.status,
      savingsBuffer: next.savingsBuffer,
      dependsOnSalary: Boolean(next.dependsOnSalary),
      projectedOpeningBalance: Math.round(baselineSim.endingBalance - burnUntil(daysInMonth))
    };
  }

  // Pipeline Step 5: Decision & Selection with Daily Outflow Smoothing
  if (safeCandidates.length > 0) {
    // Every safe candidate already provides for spending pace (no unsafe fallback).
    // Take the earliest day that keeps at least 90% of the best achievable buffer:
    // as soon as it is safe, without giving up most of the headroom waiting for it.
    const bestBuffer = Math.max(...safeCandidates.map((c) => c.savingsBuffer));
    const chosen = safeCandidates.find((c) => c.savingsBuffer >= 0.9 * bestBuffer);

    // Prudence: income not yet received is not cash in hand. If the date is safe only
    // with the expected salary, say so.
    const pendingSalary = settings.isSalaryCredited
      ? null
      : baselineSim.events.find((e) => e.isSalary && !e.isActual && e.amount > 0);
    let dependsOnSalary = false;
    if (pendingSalary) {
      const withoutSalary = simulate({ ...settings, incomeAmount: 0, defaultIncomeAmount: 0 }, items, month, transactions, goals, transfers);
      dependsOnSalary = !evaluateDay(withoutSalary, chosen.day).safe;
    }
    // Days before the chosen one, and why each was passed over ('headroom': safe, but waiting keeps far more buffer)
    const skippedDays = toRanges(allDays.filter((x) => x.day < chosen.day).map((x) => ({ date: x.date, reason: x.reason || 'headroom' })));
    // How much to trust the date: past cycles to judge pace by, and whether it rests on unreceived salary
    const confidence = dependsOnSalary || (burnHistory.length === 0 && daysPassed < 7) ? 'low'
      : burnHistory.length >= 2 ? 'high'
        : 'medium';
    const salaryNote = dependsOnSalary ? ` Safe only once your salary (expected ${pendingSalary.date}) is credited.` : '';

    const cardOption = settings.isNextCycleProjection ? null : bestCardOption(baselineSim.cards, cost, dateOfDay(candidateStartDay), effectiveBurnRate);
    const cardNote = cardOption
      ? ` Or put it on ${cardOption.cardName} on ${cardOption.swipeDate}: cash leaves on ${cardOption.billDueDate} and the bill stays payable.`
      : '';

    return {
      recommendedDate: chosen.date,
      recommendedDay: chosen.day,
      cardOption,
      floorAdvice,
      skippedDays,
      confidence,
      feasible: true,
      status: 'safe',
      dependsOnSalary,
      salaryExpectedDate: dependsOnSalary ? pendingSalary.date : null,
      projectedLowestBalance: chosen.projectedLowestBalance,
      savingsBuffer: chosen.savingsBuffer,
      lowestDate: chosen.lowestDate,
      explanation: `Purchasing on ${chosen.date} preserves a safety buffer of ${money(chosen.savingsBuffer, currencySymbol, scale)} after clearing scheduled monthly obligations and accounting for spending pace.${salaryNote}${cardNote}${floorNote}`,
      pipelineDetails: {
        currentDay,
        burnRatePerDay: effectiveBurnRate,
        goalProvision,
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

  // Not affordable in cash this period: a card whose bill stays payable can still carry it
  const cardOption = settings.isNextCycleProjection ? null : bestCardOption(baselineSim.cards, cost, dateOfDay(candidateStartDay), effectiveBurnRate);
  if (cardOption) {
    explanation += ` Paying by ${cardOption.cardName} works: swipe on ${cardOption.swipeDate}, bill due ${cardOption.billDueDate}, still payable.`;
  }

  // Look one period ahead so "not this month" comes with a date (upgrade plan Phase 3)
  let nextCycle = null;
  if (!settings.isNextCycleProjection) {
    nextCycle = projectNextCycle();
    if (nextCycle && nextCycle.recommendedDate) {
      explanation += ` Earliest safe date next cycle: ${nextCycle.recommendedDate}${nextCycle.dependsOnSalary ? ', once salary is credited' : ''}.`;
    }
  }

  explanation += floorNote;

  return {
    recommendedDate: null,
    recommendedDay: null,
    feasible: false,
    status,
    nextCycle,
    cardOption,
    floorAdvice,
    skippedDays: toRanges(allDays.map((x) => ({ date: x.date, reason: x.reason }))),
    confidence: null,
    projectedLowestBalance: bestLowestBalance,
    savingsBuffer: highestBuffer,
    projectedFloorDeficit: deficit,
    lowestDate: bestLowestDate,
    explanation,
    pipelineDetails: {
      currentDay,
      burnRatePerDay: effectiveBurnRate,
      goalProvision,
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
  const goalId = (g) => String(g._id || g.id || '');
  const listedIds = new Set(goals.map(goalId));
  // Goals outside this list (other periods) keep their sinking-fund share
  const outsideGoals = (settings.provisionGoals || []).filter((g) => !listedIds.has(goalId(g)));
  const reservedIds = new Set();

  for (const [position, item] of indexedGoals.entries()) {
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

    // Sinking funds of goals ahead of this one (by priority) that are still saving up;
    // goals already booked in full are in committedItems instead
    const aheadSaving = indexedGoals.slice(0, position)
      .map((x) => x.goal)
      .filter((x) => !reservedIds.has(goalId(x)));
    const recommendation = recommendPurchaseDate(
      { ...simSettings, provisionGoals: [...outsideGoals, ...aheadSaving] },
      committedItems,
      month,
      g.targetAmount,
      transactions,
      [],
      transfers,
      resolvedFunding
    );

    // A dated goal that does not fit yet: what to set aside each period to buy it on time
    const share = getGoalMonthlyReserve([{ ...goalObj, status: 'active' }], month).items[0];
    recommendation.sinkingFund = share ? { perPeriod: share.reserve, periodsLeft: share.monthsRemaining, targetDate: goalObj.targetDate } : null;
    if (!recommendation.feasible && share) {
      recommendation.explanation += ` Set aside ${money(share.reserve, settings.currencySymbol || '₹', settings.scale || 100)} a month to buy it by ${goalObj.targetDate}.`;
    }

    if (recommendation.feasible && recommendation.recommendedDay) {
      reservedIds.add(goalId(g));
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

