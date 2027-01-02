import { daysBetween } from '../cardPayability.js';
import { getGoalMonthlyReserve } from '../planInsights.js';
import { blendPace } from '../pace.js';
import { expectFromPast } from '../pastCycles.js';

const toInt = (v) => Math.round(Number(v) || 0);
const isLive = (t) => t.status !== 'cancelled';

/** The day `day` of the month `n` months after `iso`'s, clamped to that month's end. */
function monthsOn(iso, n, day = Number(iso.slice(8, 10))) {
  const [y, m] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
}

/**
 * Plans after this period, up to `until`: the ones already saved (settings.plannedAhead) and the next
 * occurrences of monthly plans, which the app only saves when their period starts.
 * @returns {Array<{ date: string, amount: number, isIncome: boolean, accountId: string|null }>}
 */
export function listPlansAhead({ transactions = [], plannedAhead = [], after, until }) {
  const isPlan = (t) => isLive(t) && t.date && t.origin !== 'salary' && t.origin !== 'transfer'
    && !t.destinationAccountId && !String(t.note || '').startsWith('card_statement:');
  const row = (t, date, amount = t.amount) => ({
    date, amount: Math.abs(toInt(amount)), isIncome: Boolean(t.isIncome), accountId: t.accountId || t.bankAccountId || t.walletId || null
  });
  const saved = plannedAhead.filter((t) => isPlan(t) && t.date > after && t.date <= until);
  const latest = new Map();
  [...transactions, ...plannedAhead].filter((t) => isPlan(t) && t.recurrence).forEach((t) => {
    const key = t.seriesId || `${t.name}|${t.accountId || ''}|${t.recurrenceDay || ''}`;
    if (!latest.has(key) || t.date > latest.get(key).date) latest.set(key, t);
  });
  const repeated = [...latest.values()].flatMap((t) => {
    const rows = [];
    for (let n = 1; ; n += 1) {
      const date = monthsOn(t.date, n, Number(t.recurrenceDay) || undefined);
      if (date > until) return rows;
      if (date > after) rows.push(row(t, date, t.isFixed ? (t.plannedAmount ?? t.amount) : t.amount));
    }
  });
  return [...saved.map((t) => row(t, t.date)), ...repeated];
}

/**
 * The money there will be on a date, before any card bill is paid (ADR 0109): today's own balance, plus
 * income, less expenses and everyday spending at the user's pace until then. After this period both come
 * from past cycles (ADR 0112): what had come in and gone out by the same day of them, and never less spending
 * than the bills already planned. Without a past cycle: the salary set, the plans and the pace. The savings are
 * the period's savings and the goal shares of every period begun by then.
 * @returns {(due: string) => { date, balance, income, expenses, everyday, everydayRate, savings }}
 */
export function createCardMoney({
  settings, creditCards, transactions, goals, nextIncome, safetyFloor, currentDay, events, ownByDay, ownEnding, plansAhead, cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate } = cal;
  const today = formatDate(year, monthNum, currentDay);
  const periodEnd = formatDate(year, monthNum, daysInMonth);
  const ownAt = (day) => ownByDay[day] ?? ownEnding;
  const isBillPayment = (e) => !e.isActual && !e.isPaid && (e.itemType === 'card-bill' || Boolean(e.cardPaymentFor));
  const billsUpTo = (day) => events.filter((e) => isBillPayment(e) && e.day <= day).reduce((sum, e) => sum + Math.abs(e.amount), 0);
  const balance = ownAt(currentDay) + billsUpTo(currentDay);

  // Swipes are paid by the bill, so only spending from accounts counts here
  const cardIds = new Set(creditCards.map((c) => String(c.id)));
  const { rate: everydayRate } = blendPace({
    transactions: transactions.filter((t) => isLive(t) && t.origin !== 'transfer' && !t.destinationAccountId
      && !cardIds.has(String(t.accountId || t.bankAccountId)) && (!t.date || t.date <= today)),
    daysPassed: currentDay, daysInMonth, history: settings.cashPaceHistory, minDays: 7
  });

  const pastCycles = settings.pastCycles || [];
  const nextStart = new Date(Date.parse(`${periodEnd}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const payday = nextIncome?.date > nextStart ? nextIncome.date : nextStart;
  /** Where `due` falls in the cycles that start on `first` and every month after: whole ones, then days of the last. */
  const cycleDayOn = (first, due) => {
    let whole = 0;
    while (monthsOn(first, whole + 1) <= due) whole += 1;
    return { whole, days: daysBetween(monthsOn(first, whole), due) + 1 };
  };
  /** What past cycles say comes in and goes out between the end of this period and `due`. */
  const estimateAfter = (due) => ({
    income: payday > due ? 0 : expectFromPast(pastCycles, 'income', cycleDayOn(payday, due)),
    spent: expectFromPast(pastCycles, 'spent', cycleDayOn(nextStart, due))
  });

  const paydaysBy = (due) => {
    if (!nextIncome) return 0;
    if (!nextIncome.date) return due > periodEnd ? 1 : 0;
    let n = 0;
    while (monthsOn(nextIncome.date, n) <= due) n += 1;
    return n;
  };

  return (dueDate) => {
    const due = dueDate > today ? dueDate : today;
    const lastDay = due > periodEnd ? daysInMonth : Math.max(currentDay, getRelativeDay(due, year, monthNum));
    const paydays = paydaysBy(due);
    const ahead = plansAhead.filter((p) => p.date <= due && !cardIds.has(String(p.accountId)));
    const sumAhead = (isIncome) => ahead.filter((p) => p.isIncome === isIncome).reduce((sum, p) => sum + p.amount, 0);

    const incomeInPeriod = events
      .filter((e) => e.day > currentDay && e.day <= lastDay && e.amount > 0 && e.itemType !== 'transfer' && e.passThroughKind !== 'held_in' && !e.isCardSpend)
      .reduce((sum, e) => sum + e.amount, 0);
    // Whatever else moves the balance until then is an expense, so the figures always add up
    const change = ownAt(lastDay) + billsUpTo(lastDay) - balance;

    let savings = Math.max(0, safetyFloor);
    for (let n = 0; n <= paydays; n += 1) {
      const index = year * 12 + monthNum - 1 + n;
      savings += getGoalMonthlyReserve(goals, { year: Math.floor(index / 12), month: (index % 12) + 1 }).total;
    }
    const plannedAfter = sumAhead(false);
    const estimate = pastCycles.length > 0 && due > periodEnd ? estimateAfter(due) : null;
    const everydayUntil = estimate ? periodEnd : due;
    return {
      date: due,
      balance,
      income: incomeInPeriod + (estimate ? estimate.income : paydays * (nextIncome ? toInt(nextIncome.amount) : 0) + sumAhead(true)),
      expenses: incomeInPeriod - change + (estimate ? Math.max(estimate.spent, plannedAfter) : plannedAfter),
      everyday: everydayRate * Math.max(0, daysBetween(today, everydayUntil)),
      everydayRate,
      savings
    };
  };
}

/** What is free for a bill, and the savings behind it, once `otherCards` (bills due earlier) are paid. */
export function spareFor(money, otherCards = 0) {
  const left = money.balance + money.income - money.expenses - money.everyday - otherCards;
  return { free: left - money.savings, savings: Math.max(0, Math.min(money.savings, left)) };
}
