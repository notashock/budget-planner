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
 *   - one month of needs in reserve, then costly debt, then 3 to 6 months of needs, then investing.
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
  /** Spread of monthly income (standard deviation over mean) that counts as uneven. */
  unevenIncome: 0.2,
  /** Yearly interest, in percent, from which paying a loan off beats investing. */
  costlyRate: 10,
  /** Share of the monthly money that goes to the full reserve, so investing can start beside it. */
  reservePace: 0.5,
  goalPace: 0.3,
  /** The most a spending category is asked to come down by. */
  largestTrim: 0.25
};

const ESSENTIAL = /food|grocer|utilit|health|medic|travel|transport|commut|fuel|petrol|\brent|housing|maintenance|\bemi\b|loan|insurance|educat|school|tuition|college|tax|childcare/i;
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

/** The same entry with needs marked as bills in one category, and a goal's purchase as ordinary spending. */
function markNeeds(t) {
  if (t.isIncome || isInvestmentEntry(t)) return t;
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

function monthsOf(entries, periods, today) {
  const marked = entries.map((t) => {
    const own = markNeeds(t);
    return t.refundOf ? { ...own, refundOf: markNeeds(t.refundOf) } : own;
  });
  return buildBreakdown({ entries: marked, periods, today }).months.filter((m) => m.isRunning || m.income > 0 || m.spent > 0);
}

/**
 * How money usually comes in and goes out: the median of the last whole months, so one odd month
 * does not move it. Null until a whole month is recorded.
 */
export function getMoneyPattern({ entries = [], periods = [], today }) {
  const whole = monthsOf(entries, periods, today).filter((m) => !m.isRunning && !m.isPartial).slice(-PLAN_RULES.months);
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

  // The want that usually costs the most
  const names = new Set(whole.flatMap((m) => m.categories.filter((c) => !c.isRest && c.name !== ESSENTIALS).map((c) => c.name)));
  const largestWant = [...names]
    .map((name) => ({ name, amount: median(whole.map((m) => m.categories.find((c) => c.name === name)?.amount || 0)) }))
    .sort((a, b) => b.amount - a.amount)[0];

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
    largestWant: largestWant?.amount > 0 ? largestWant : null
  };
}

const inMonths = (n) => (n === 1 ? '1 month' : `${n} months`);

/** A step's title, the reason for it, and the figures it comes from. */
function explainStep(step, { pattern, sheet, goals, goalReserve }) {
  const { needs } = pattern;
  const line = (label, amount) => ({ label, amount });
  const say = (label, text) => ({ label, text });
  /** Months until `amount` is reached, a month at a time. */
  const doneIn = (amount) => (amount > 0 && step.monthly > 0 ? [say('Done in', inMonths(Math.ceil(amount / step.monthly)))] : []);
  switch (step.kind) {
    case 'trim': return {
      title: `Spend less on ${step.name}`,
      why: `You keep ${pattern.savedShare}% of your income, aim for ${PLAN_RULES.savedShare}%`,
      lines: [line(`${step.name} in a usual month`, step.spends), line('Bring it down to', step.spends - step.monthly), line('More to save each month', step.monthly)]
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
        why: `Covers ${step.monthsHeld ?? 0} months of needs, aim for ${step.monthsWanted}`,
        lines: [line('Needs in a usual month', needs), line(`Goal, ${inMonths(step.monthsWanted)} of needs`, step.target), line('You have', step.have), line('Still to save', left), ...doneIn(left)]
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
  const { needs, wants, income } = pattern;
  const steps = [];
  const add = (step) => {
    const now = roundDown(step.now || 0);
    const monthly = roundDown(step.monthly || 0);
    if (now >= SMALLEST || monthly >= SMALLEST) steps.push({ ...step, now, monthly });
    return { now, monthly };
  };

  // Money in hand that is the user's own: what is held for others or billed on cards is spoken for
  const own = sheet.inAccounts - sheet.overdrawn - sheet.held - sheet.cardsOwed;
  const deposits = sum(holdings.filter((h) => h.kind === 'investment' && h.type === 'deposit').map((h) => Math.max(0, toInt(h.value))));
  // Reserve: the minimum balance set aside, or all that is left after a usual month's spending
  const inAccounts = Math.max(0, Math.min(own - committed, toInt(minimumBalance)), own - sheet.goalSavings - Math.max(needs + wants, committed));
  const reserve = inAccounts + deposits;
  const reserveMonths = pattern.isUneven ? PLAN_RULES.unevenReserveMonths : PLAN_RULES.reserveMonths;
  const starter = needs * PLAN_RULES.starterMonths;
  const target = needs * reserveMonths;
  const summary = { reserve, reserveTarget: target, reserveMonths };

  // 1. A month that leaves less than a fifth of income: bring the largest want down
  const wanted = Math.round(income * (PLAN_RULES.savedShare / 100));
  const gap = wanted - pattern.saved;
  let trim = 0;
  if (gap > 0 && pattern.largestWant) {
    trim = add({
      kind: 'trim',
      name: pattern.largestWant.name,
      spends: pattern.largestWant.amount,
      monthly: Math.min(roundUp(gap), pattern.largestWant.amount * PLAN_RULES.largestTrim)
    }).monthly;
  }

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

  // Goals with a date keep the share Plan holds back for them
  const forDated = Math.min(pool, goalReserve.total);
  pool -= forDated;

  // 3. One month of needs
  const starterGap = Math.max(0, starter - reserve);
  const costly = holdings
    .filter((h) => h.kind === 'loan' && toInt(h.value) > 0 && Number(h.rate) >= PLAN_RULES.costlyRate)
    .sort((a, b) => b.rate - a.rate);
  let toReserve = take(roundUp(starterGap));

  // 4. Costly loans, dearest first, with anything in the accounts past the first month
  let spare = Math.max(0, Math.min(inAccounts, reserve - starter));
  costly.forEach((loan) => {
    const now = roundDown(Math.min(spare, loan.value));
    spare -= now;
    add({ kind: 'loan', id: loan.id, name: loan.name, rate: Number(loan.rate), owed: toInt(loan.value), now, monthly: take(roundUp(loan.value - now)) });
  });

  // 5. The full reserve
  const paidNow = sum(steps.map((s) => (s.kind === 'loan' ? s.now : 0)));
  // What the loans before it leave
  const kept = reserve - paidNow;
  const reserveGap = Math.max(0, target - kept - toReserve);
  toReserve += take(Math.min(roundUp(reserveGap), pool * PLAN_RULES.reservePace));
  const reserveStep = { kind: 'reserve', have: kept, target, monthsHeld: needs > 0 ? Math.floor((kept / needs) * 10) / 10 : null, monthsWanted: reserveMonths, monthly: toReserve };
  if (starterGap > 0) {
    // Before the loans, which it goes ahead of
    const at = steps.findIndex((s) => s.kind === 'loan');
    add(reserveStep);
    if (at >= 0 && steps[steps.length - 1].kind === 'reserve') steps.splice(at, 0, steps.pop());
  } else {
    add(reserveStep);
  }

  // 6. Goals get a share, and investing the rest: what grows comes before what is bought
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
