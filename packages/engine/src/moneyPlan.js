import { buildBreakdown } from './breakdown.js';
import { isInvestmentEntry } from './balanceSheet.js';
import { isPassThrough } from './simulatorParts.js';
import { isLinkedRefund } from './refunds.js';

/**
 * Where the user's money should go next, worked out from their own income and spending (ADR 0098).
 *
 * Fixed rules, not a trained model: every figure can be traced to the entries behind it.
 * They follow what personal finance writers broadly agree on:
 *   - set money aside before spending it, and buy things that pay or grow before things that don't;
 *   - half of income on needs, up to 30% on wants, at least 20% put away;
 *   - part of every income to an emergency fund until it is full; one month of it first, then
 *     costly debt, then the rest beside investing.
 */

export const PLAN_RULES = {
  /** Whole months looked at, latest first. */
  months: 6,
  needsShare: 50,
  wantsShare: 30,
  savedShare: 20,
  starterMonths: 1,
  reserveMonths: 3,
  /** For income that moves around from month to month. */
  unevenReserveMonths: 6,
  /** Whole months the emergency fund is worked out from, so it follows what changes. */
  recentMonths: 3,
  /** Whole months needed before a trend is read from them. */
  trendMonths: 4,
  /** Change, in percent, that counts as a trend: falling income or rising spending adds a month to the fund. */
  trend: 10,
  /** Percent of income the emergency fund gets every month until it is full, before anything but overdue bills. */
  reserveShare: 10,
  /** Spread of monthly income (standard deviation over mean) that counts as uneven. */
  unevenIncome: 0.2,
  /** Yearly interest, in percent, from which paying a loan off beats investing. */
  costlyRate: 10,
  /** Share of the monthly money that goes to the full reserve, so investing can start beside it. */
  reservePace: 0.5,
  goalPace: 0.3,
  /** The most a spending category is asked to come down by. */
  largestTrim: 0.25,
  /** The most that wants paid by card are asked to come down by. */
  largestCardCut: 0.5
};

const ESSENTIAL = /utilit|health|medic|travel|transport|commut|fuel|petrol|\brent|housing|maintenance|\bemi\b|loan|insurance|educat|school|tuition|college|tax|childcare/i;
/** Eating out, snacks and orders are wants; what is bought to cook at home is a need. */
export const FOOD_CATEGORY = /food|dining|restaurant|snack/i;
const GROCERIES = /grocer|kirana|provisions|\bration\b|vegetable|veggies|\bsabzi\b|\bmilk\b|\bcurd\b(?! rice)|\beggs\b|\bdal\b|\batta\b|\bflour\b|cooking oil|rice bag|basmati|masala powder/i;
/** Names a category all essentials share, so the others are the wants. */
const ESSENTIALS = 'Essentials';
const STEP = 10000; // amounts are suggested in steps of 100 rupees
const SMALLEST = 10000;

const toInt = (v) => Math.round(Number(v) || 0);
const sum = (list) => list.reduce((total, n) => total + n, 0);
const roundDown = (n) => Math.floor(Math.max(0, n) / STEP) * STEP;
const roundUp = (n) => Math.ceil(Math.max(0, n) / STEP) * STEP;
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : null);

function median(list) {
  if (list.length === 0) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

/** The same entry with needs marked as bills in one category, and a goal's purchase or food as ordinary spending. */
function markNeeds(t) {
  if (t.isIncome || isInvestmentEntry(t)) return t;
  const category = t.category || '';
  const isGrocery = GROCERIES.test(category) || (FOOD_CATEGORY.test(category) && GROCERIES.test(t.name || ''));
  if (isGrocery) return { ...t, goalId: null, isBill: true, category: ESSENTIALS };
  // Food planned ahead is still a want
  if (FOOD_CATEGORY.test(category)) return { ...t, origin: 'spot', goalId: null, isBill: false, plannedItemId: null, recurrence: null };
  const plain = t.origin === 'goal' || t.goalId ? { ...t, origin: 'spot', goalId: null } : t;
  const isBill = Boolean(plain.isBill) || plain.origin === 'planned' || Boolean(plain.plannedItemId) || Boolean(plain.recurrence);
  return isBill || ESSENTIAL.test(plain.category || '') ? { ...plain, isBill: true, category: ESSENTIALS } : plain;
}

/**
 * Which part of a month an entry is: 'income', 'need', 'want' or 'invested'. Null for money that only
 * changed places, and for a refund already taken off its spend.
 */
export function getMoneyPart(t) {
  if (!t || isPassThrough(t) || t.origin === 'transfer' || t.destinationAccountId || isLinkedRefund(t)) return null;
  if (t.isIncome) return 'income';
  if (isInvestmentEntry(t)) return 'invested';
  return markNeeds(t).isBill ? 'need' : 'want';
}

/** A month's needs, wants and what was left, next to the month before. */
function describeMonth(m) {
  const { key, year, month, start, end, isRunning, income, invested, comparison } = m;
  const split = (income, needs, wants) => ({ income, needs, wants, saved: income - needs - wants });
  const own = split(income, m.bills, m.everyday);
  return {
    key, year, month, start, end, isRunning, ...own, invested,
    needsShare: share(own.needs, income),
    wantsShare: share(own.wants, income),
    savedShare: share(own.saved, income),
    // A running month is measured against the same days of the one before
    before: comparison && {
      key: comparison.key, end: comparison.end, isSameDays: comparison.isSameDays,
      ...split(comparison.income.previous, comparison.bills.previous, comparison.everyday.previous)
    }
  };
}

/** The whole months getMoneyPattern looks at, and the one still running, oldest first. */
export function getMoneyMonths({ entries = [], periods = [], today }) {
  const months = monthsOf(entries, periods, today);
  return [...months.filter((m) => !m.isRunning && !m.isPartial).slice(-PLAN_RULES.months), ...months.filter((m) => m.isRunning)].map(describeMonth);
}

/** One month the same way, however old; null when nothing came in or went out. */
export function getMoneyMonth({ entries = [], periods = [], today, key }) {
  const month = monthsOf(entries, periods, today).find((m) => m.key === key);
  return month ? describeMonth(month) : null;
}

function monthsOf(entries, periods, today) {
  const marked = entries.map((t) => {
    const own = markNeeds(t);
    return t.refundOf ? { ...own, refundOf: markNeeds(t.refundOf) } : own;
  });
  return buildBreakdown({ entries: marked, periods, today }).months.filter((m) => m.isRunning || m.income > 0 || m.spent > 0);
}

/** The month to show: the running one, or the last whole one until this month's income is in. Null without either. */
export function getShownMonth(months = []) {
  const running = months.find((m) => m.isRunning);
  const last = months.filter((m) => !m.isRunning).pop();
  return (running?.income > 0 ? running : last || running)?.key ?? null;
}

/** Salaries of past months known only from the month itself, as entries: early months were set up without logging it. */
function unloggedSalaries(entries, periods, today) {
  const logged = new Set(entries.filter((t) => t.isIncome && (t.origin === 'salary' || t.category === 'Salary')).map((t) => t.monthId));
  return periods
    .filter((p) => p.incomeAmount > 0 && p.startDate && p.endDate && p.endDate < today && !logged.has(p.id))
    .map((p) => ({ date: p.startDate, monthId: p.id, amount: p.incomeAmount, category: 'Salary', origin: 'salary', isIncome: true }));
}

/** Percent the later half of the months is above the earlier half; null with too few months to tell. */
function trendOf(list) {
  if (list.length < PLAN_RULES.trendMonths) return null;
  const half = Math.floor(list.length / 2);
  const earlier = median(list.slice(0, half));
  return earlier > 0 ? Math.round(((median(list.slice(-half)) - earlier) / earlier) * 100) : null;
}

/** The want that usually costs the most. */
function largestOf(months) {
  const names = new Set(months.flatMap((m) => m.categories.filter((c) => !c.isRest && c.name !== ESSENTIALS).map((c) => c.name)));
  const [largest] = [...names]
    .map((name) => ({ name, amount: median(months.map((m) => m.categories.find((c) => c.name === name)?.amount || 0)) }))
    .sort((a, b) => b.amount - a.amount);
  return largest?.amount > 0 ? largest : null;
}

/** What a usual month puts on credit cards, counted from the first month a card was used. Null when none was. */
function getCardPattern(whole, entries, periods, today, cardIds) {
  // A refund belongs to the way its spend was paid
  const isOnCard = (t) => cardIds.has(t.refundOf?.accountId ?? t.accountId);
  const monthsBy = (list) => {
    const byKey = new Map(monthsOf(list, periods, today).map((m) => [m.key, m]));
    return whole.map((m) => byKey.get(m.key) || { spent: 0, everyday: 0, categories: [] });
  };
  const all = monthsBy(entries.filter(isOnCard));
  const used = all.slice(all.findIndex((m) => m.spent > 0));
  if (!all.some((m) => m.spent > 0)) return null;
  return {
    spent: Math.max(0, median(used.map((m) => m.spent))),
    wants: Math.max(0, median(used.map((m) => m.everyday))),
    // The largest want paid any other way, so that a cut on it and one on cards are never the same money
    otherWant: largestOf(monthsBy(entries.filter((t) => !isOnCard(t))))
  };
}

/**
 * How money usually comes in and goes out: the median of the last whole months, so one odd month
 * does not move it. `recent` looks at the latest few, for what has to follow changes. Null until a
 * whole month is recorded.
 *
 * @param {object} params
 * @param {Array} params.entries - settled entries; a food entry's name tells groceries from eating out
 * @param {Array} params.periods - the user's months, with incomeAmount
 * @param {string} params.today - 'YYYY-MM-DD'
 * @param {Array} [params.cardIds] - credit card accounts, archived ones too
 */
export function getMoneyPattern({ entries: logged = [], periods = [], today, cardIds = [] }) {
  const entries = [...logged, ...unloggedSalaries(logged, periods, today)];
  // A month with no spending logged is missing data, not a free month
  const whole = monthsOf(entries, periods, today).filter((m) => !m.isRunning && !m.isPartial && m.spent > 0).slice(-PLAN_RULES.months);
  if (whole.length === 0) return null;

  const incomes = whole.map((m) => m.income);
  const mean = sum(incomes) / incomes.length;
  const spread = mean > 0 ? Math.sqrt(sum(incomes.map((n) => (n - mean) ** 2)) / incomes.length) / mean : 0;
  const isUneven = whole.length >= 3 && spread > PLAN_RULES.unevenIncome;
  // Uneven income is planned on its leaner half
  const sorted = [...incomes].sort((a, b) => a - b);
  const income = isUneven ? median(sorted.slice(0, Math.ceil(sorted.length / 2))) : median(incomes);
  const needs = Math.max(0, median(whole.map((m) => m.bills)));
  const wants = Math.max(0, median(whole.map((m) => m.everyday)));

  const recent = whole.slice(-PLAN_RULES.recentMonths);

  return {
    months: whole.length,
    income,
    isUneven,
    needs,
    wants,
    saved: income - needs - wants,
    invested: Math.max(0, median(whole.map((m) => m.invested))),
    needsShare: share(needs, income),
    wantsShare: share(wants, income),
    savedShare: share(income - needs - wants, income),
    largestWant: largestOf(whole),
    cards: getCardPattern(whole, entries, periods, today, new Set(cardIds)),
    recent: {
      income: isUneven ? income : median(recent.map((m) => m.income)),
      spent: Math.max(0, median(recent.map((m) => m.spent)))
    },
    incomeTrend: trendOf(incomes),
    spentTrend: trendOf(whole.map((m) => m.spent))
  };
}

const inMonths = (n) => (n === 1 ? '1 month' : `${n} months`);

const line = (label, amount) => ({ label, amount });
const say = (label, text) => ({ label, text });
const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;

/**
 * How big the emergency fund has to be. One month of it is what a recent month costs, never more than
 * a month brings in. Months kept: 3, or 6 when income is uneven, and one more each for income that
 * falls and spending that rises. Before the first whole month it goes by the salary alone.
 */
function sizeEmergencyFund(pattern, expectedIncome) {
  if (!pattern) {
    return { month: Math.max(0, toInt(expectedIncome)), months: PLAN_RULES.reserveMonths, reasons: [] };
  }
  const { recent, isUneven, incomeTrend, spentTrend } = pattern;
  const reasons = [
    isUneven && 'uneven income',
    !isUneven && incomeTrend !== null && incomeTrend <= -PLAN_RULES.trend && 'income is falling',
    !isUneven && spentTrend !== null && spentTrend >= PLAN_RULES.trend && 'spending is rising'
  ].filter(Boolean);
  return {
    month: recent.income > 0 ? Math.min(recent.income, recent.spent) : recent.spent,
    months: isUneven ? PLAN_RULES.unevenReserveMonths : PLAN_RULES.reserveMonths + reasons.length,
    reasons
  };
}

/** Money in hand that is the user's own: what is held for others or billed on cards is spoken for. */
const ownMoney = (sheet) => sheet.inAccounts - sheet.overdrawn - sheet.held - sheet.cardsOwed;

/** What is already in reserve: the minimum balance set aside, or all that is left after a usual month's spending, and deposits. */
function getReserve({ pattern, sheet, minimumBalance, holdings, committed }) {
  const own = ownMoney(sheet);
  const inAccounts = reserveInAccounts({ own, goalSavings: sheet.goalSavings, usualMonth: usualMonth(pattern), committed, minimumBalance });
  return { inAccounts, reserve: inAccounts + depositsIn(holdings) };
}

const usualMonth = (pattern) => (pattern ? pattern.needs + pattern.wants : null);
const depositsIn = (holdings) => sum(holdings.filter((h) => h.kind === 'investment' && h.type === 'deposit').map((h) => Math.max(0, toInt(h.value))));

function reserveInAccounts({ own, goalSavings = 0, usualMonth: month = null, committed = 0, minimumBalance = 0 }) {
  const pastTheMonth = month === null ? 0 : own - goalSavings - Math.max(month, committed);
  return Math.max(0, Math.min(own - committed, toInt(minimumBalance)), pastTheMonth);
}

/**
 * What simulate() needs to say how full the emergency fund is, so that Plan and Wealth give one answer.
 * Null when there is neither income nor spending to size it by.
 * @param {object} params
 * @param {object|null} params.pattern - getMoneyPattern's answer
 * @param {number} params.expectedIncome - the current month's salary
 * @param {Array} params.holdings - kind, type, value
 * @param {number|null} params.balance - the money in all accounts now; null takes Plan's own
 */
export function getFundInputs({ pattern, expectedIncome = 0, holdings = [], balance = null }) {
  const { month, months } = sizeEmergencyFund(pattern, expectedIncome);
  if (month <= 0) return null;
  return { target: month * months, deposits: depositsIn(holdings), usualMonth: usualMonth(pattern), balance };
}

/**
 * How much of the fund the accounts have to hold, and how much of it is still missing.
 * @param {object|null} inputs - getFundInputs' answer
 * @param {object} plan - Plan's own figures for today
 */
export function getFundLeft(inputs, { todayBalance, committed, heldReserve, cardReserve, goalSavings, minimumBalance }) {
  if (!inputs) return null;
  const { target, deposits, usualMonth: month } = inputs;
  const balance = inputs.balance ?? todayBalance;
  const have = deposits + reserveInAccounts({
    own: balance - heldReserve - cardReserve,
    goalSavings,
    usualMonth: month,
    // Plan's balance is the one after today's unpaid bills
    committed: committed + Math.max(0, balance - todayBalance),
    minimumBalance
  });
  return { need: Math.max(0, target - deposits), left: Math.max(0, target - have) };
}

/**
 * The emergency fund, shown at all times: how much it has to hold, what is there, and what goes in
 * each month. Null when there is neither income nor spending to size it by.
 *
 * @param {object} params - planMoney's, and `expectedIncome`, the current month's salary, and `plan`, its answer
 */
export function getEmergencyFund({ pattern, plan = null, sheet, minimumBalance = 0, holdings = [], committed = 0, expectedIncome = 0 }) {
  const { month, months, reasons } = sizeEmergencyFund(pattern, expectedIncome);
  if (month <= 0) return null;
  const target = month * months;
  const { reserve: have } = getReserve({ pattern, sheet, minimumBalance, holdings, committed });
  const left = Math.max(0, target - have);
  const income = pattern ? pattern.recent.income : toInt(expectedIncome);
  const needed = roundUp(Math.min(left, (income * PLAN_RULES.reserveShare) / 100));
  const monthly = pattern ? plan?.steps.find((s) => s.kind === 'reserve')?.monthly ?? 0 : needed;
  const trend = (label, n) => (n === null || n === undefined ? [] : [say(label, signed(n))]);
  return {
    have, target, left, months, monthly,
    /** The least to put in each month; more than `monthly` when a month does not leave it. */
    needed,
    monthsHeld: Math.floor((have / month) * 10) / 10,
    lines: [
      line(pattern ? 'Recent monthly income' : 'Monthly salary', income),
      ...(pattern ? [line('Recent monthly spending', pattern.recent.spent)] : []),
      ...trend('Income trend', pattern?.incomeTrend),
      ...trend('Spending trend', pattern?.spentTrend),
      line('A month to cover', month),
      { ...say('Months to keep', inMonths(months)), ...(reasons.length > 0 && { note: reasons.join(', ').replace(/^./, (c) => c.toUpperCase()) }) },
      line('Total', target),
      line('You have', have),
      line('Still to save', left),
      ...(left > 0 && monthly > 0 ? [say('Done in', inMonths(Math.ceil(left / monthly)))] : [])
    ]
  };
}

/** A step's title, the reason for it, and the figures it comes from. */
function explainStep(step, { pattern, sheet, goals, goalReserve }) {
  /** Months until `amount` is reached, a month at a time. */
  const doneIn = (amount) => (amount > 0 && step.monthly > 0 ? [say('Done in', inMonths(Math.ceil(amount / step.monthly)))] : []);
  switch (step.kind) {
    case 'cards': return {
      title: 'Spend less on cards',
      why: pattern.income > 0
        ? `Cards take ${share(step.spends, pattern.income)}% of your income, you keep ${Math.max(0, pattern.savedShare)}%`
        : 'Cards are used with no income to pay them',
      lines: [
        line('On cards in a usual month', step.spends),
        line('Wants on cards', step.wants),
        line('Bring wants down to', step.wants - step.monthly),
        line('Saved in a usual month', pattern.saved),
        line('Saved after the cut', pattern.saved + step.monthly)
      ]
    };
    case 'trim': return {
      title: `Spend less on ${step.name}`,
      why: `You keep ${Math.max(0, pattern.savedShare ?? 0)}% of your income, aim for ${PLAN_RULES.savedShare}%`,
      lines: [line(`${step.name} ${step.isOffCard ? 'not on cards' : 'in a usual month'}`, step.spends), line('Bring it down to', step.spends - step.monthly), line('More to save each month', step.monthly)]
    };
    case 'overdue': return {
      title: 'Cover what you owe',
      why: 'Your accounts hold less than what is due',
      lines: [
        line('In accounts', sheet.inAccounts),
        ...[['Overdrawn', sheet.overdrawn], ['Card bills', sheet.cardsOwed], ['Held for people', sheet.held]].filter(([, n]) => n > 0).map(([label, n]) => line(label, n)),
        line('Short by', step.owed),
        ...doneIn(step.owed)
      ]
    };
    case 'reserve': {
      const left = Math.max(0, step.target - step.have);
      return {
        title: 'Build an emergency fund',
        why: `Covers ${step.monthsHeld ?? 0} of ${inMonths(step.monthsWanted)}`,
        lines: [line('A month to cover', step.month), line(`Total, ${inMonths(step.monthsWanted)}`, step.target), line('You have', step.have), line('Still to save', left), ...doneIn(left)]
      };
    }
    case 'loan': return {
      title: `Pay off ${step.name}`,
      why: `${step.rate}% interest a year`,
      lines: [
        line('Still owed', step.owed),
        line('Interest in a year', Math.round((step.owed * step.rate) / 100)),
        ...(step.now > 0 ? [line('Pay from your accounts now', step.now)] : []),
        ...(step.monthly > 0 ? [line('Then each month', step.monthly)] : []),
        ...doneIn(step.owed - step.now)
      ]
    };
    case 'invest': return {
      title: 'Invest',
      why: step.already > 0 ? 'On top of what you already invest' : 'You don’t invest in a usual month yet',
      lines: [
        line('Your investments', step.has),
        line('You invest in a usual month', step.already),
        ...(step.now > 0 ? [line('Not needed in your accounts', step.now)] : []),
        ...(step.monthly > 0 ? [line('Set aside each month', step.monthly)] : [])
      ]
    };
    default: {
      const reserveOf = new Map(goalReserve.items.map((i) => [i.goal.id, i.reserve]));
      return {
        title: 'Save for your goals',
        why: step.needed > step.monthly ? 'Your dates need more than a month leaves' : `${step.count} to buy`,
        lines: [
          ...goals.map((g) => ({ label: g.name || 'Goal', amount: toInt(g.targetAmount), ...(reserveOf.has(g.id) && { date: g.targetDate }) })),
          line('Total', step.target),
          ...(step.needed > 0 ? [line('Needed a month for your dates', step.needed)] : [])
        ]
      };
    }
  }
}

/**
 * The next steps, most pressing first. Each has `now` (money already there to move once) and
 * `monthly` (out of each month's income); the monthly amounts add up to what a month leaves over,
 * trimming included. `title`, `why` and `lines` say it in words and figures, the same on every screen.
 *
 * @param {object} params
 * @param {object|null} params.pattern - getMoneyPattern's answer
 * @param {object} params.sheet - buildBalanceSheet's answer
 * @param {number} params.minimumBalance - the month's savings (ADR 0084)
 * @param {Array} params.holdings - loans with value and rate; deposits count as reserve
 * @param {Array} params.goals - open goals: id, name, targetAmount
 * @param {number} params.committed - bills still to be paid this month, as Plan holds them back
 * @param {{ total: number, items: Array }} params.goalReserve - getGoalMonthlyReserve's answer: what
 *   goals with a date need each month. Plan keeps it back already, so it comes before the other steps.
 */
export function planMoney({ pattern, sheet, minimumBalance = 0, holdings = [], goals = [], committed = 0, goalReserve = { total: 0, items: [] } }) {
  if (!pattern) return null;
  const { income } = pattern;
  const steps = [];
  const add = (step) => {
    const now = roundDown(step.now || 0);
    const monthly = roundDown(step.monthly || 0);
    if (now >= SMALLEST || monthly >= SMALLEST) steps.push({ ...step, now, monthly });
    return { now, monthly };
  };

  const own = ownMoney(sheet);
  const { inAccounts, reserve } = getReserve({ pattern, sheet, minimumBalance, holdings, committed });
  const { month, months: reserveMonths } = sizeEmergencyFund(pattern);
  const starter = month * PLAN_RULES.starterMonths;
  const target = month * reserveMonths;
  const summary = { reserve, reserveTarget: target, reserveMonths };

  // 1. A month that leaves less than a fifth of income: wants on cards come down first, then the largest other want
  let gap = Math.round(income * (PLAN_RULES.savedShare / 100)) - pattern.saved;
  let trim = 0;
  const cut = (step, most) => {
    const { monthly } = gap > 0 ? add({ ...step, monthly: Math.min(roundUp(gap), most) }) : { monthly: 0 };
    gap -= monthly;
    trim += monthly;
    return monthly > 0;
  };
  const { cards } = pattern;
  const isOffCard = Boolean(cards) && cut({ kind: 'cards', spends: cards.spent, wants: cards.wants }, cards.wants * PLAN_RULES.largestCardCut);
  const want = isOffCard ? cards.otherWant : pattern.largestWant;
  if (want) cut({ kind: 'trim', name: want.name, spends: want.amount, isOffCard }, want.amount * PLAN_RULES.largestTrim);

  const freeMonthly = Math.max(0, pattern.saved + trim);

  // 2. Bills and other people's money the accounts can't cover
  let pool = freeMonthly;
  const take = (most) => {
    const taken = roundDown(Math.min(pool, most));
    pool -= taken;
    return taken;
  };
  const short = Math.max(0, -own);
  if (short > 0) add({ kind: 'overdue', owed: short, monthly: take(roundUp(short)) });

  // 3. The emergency fund's part of every income, until it is full
  let toReserve = take(roundUp(Math.min(Math.max(0, target - reserve), (pattern.recent.income * PLAN_RULES.reserveShare) / 100)));

  // Goals with a date keep the share Plan holds back for them
  const forDated = Math.min(pool, goalReserve.total);
  pool -= forDated;

  // 4. The first month of the fund
  const starterGap = Math.max(0, starter - reserve);
  const costly = holdings
    .filter((h) => h.kind === 'loan' && toInt(h.value) > 0 && Number(h.rate) >= PLAN_RULES.costlyRate)
    .sort((a, b) => b.rate - a.rate);
  toReserve += take(roundUp(Math.max(0, starterGap - toReserve)));

  // 5. Costly loans, dearest first, with anything in the accounts past the first month
  let spare = Math.max(0, Math.min(inAccounts, reserve - starter));
  costly.forEach((loan) => {
    const now = roundDown(Math.min(spare, loan.value));
    spare -= now;
    add({ kind: 'loan', id: loan.id, name: loan.name, rate: Number(loan.rate), owed: toInt(loan.value), now, monthly: take(roundUp(loan.value - now)) });
  });

  // 6. The full fund
  const paidNow = sum(steps.map((s) => (s.kind === 'loan' ? s.now : 0)));
  // What the loans before it leave
  const kept = reserve - paidNow;
  const reserveGap = Math.max(0, target - kept - toReserve);
  toReserve += take(Math.min(roundUp(reserveGap), pool * PLAN_RULES.reservePace));
  const reserveStep = { kind: 'reserve', have: kept, target, month, monthsHeld: month > 0 ? Math.floor((kept / month) * 10) / 10 : null, monthsWanted: reserveMonths, monthly: toReserve };
  if (starterGap > 0) {
    // Before the loans, which it goes ahead of
    const at = steps.findIndex((s) => s.kind === 'loan');
    add(reserveStep);
    if (at >= 0 && steps[steps.length - 1].kind === 'reserve') steps.splice(at, 0, steps.pop());
  } else {
    add(reserveStep);
  }

  // 7. Goals get a share, and investing the rest: what grows comes before what is bought
  const idle = Math.max(0, Math.min(inAccounts - paidNow, reserve - paidNow - target));
  const priceOf = (list) => sum(list.map((g) => Math.max(0, toInt(g.targetAmount))));
  const dated = new Set(goalReserve.items.map((i) => i.goal.id));
  const wish = priceOf(goals);
  const undated = priceOf(goals.filter((g) => !dated.has(g.id)));
  const forGoals = take(Math.min(roundUp(undated), pool * PLAN_RULES.goalPace));
  const canInvest = starterGap === 0 && short === 0;
  add({ kind: 'invest', has: sheet.investments, already: pattern.invested, now: canInvest ? Math.max(0, idle - wish) : 0, monthly: pool });
  // To the rupee, so a dated goal's share reads the same as on Plan
  const goalMonthly = forDated + forGoals;
  if (goalMonthly > 0) steps.push({ kind: 'goals', count: goals.length, target: wish, needed: goalReserve.total, now: 0, monthly: goalMonthly });

  return { ...summary, monthly: freeMonthly, steps: steps.map((s) => ({ ...s, ...explainStep(s, { pattern, sheet, goals, goalReserve }) })) };
}
