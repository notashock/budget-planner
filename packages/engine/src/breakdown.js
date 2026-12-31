import { isInvestment } from './planInsights.js';
import { getDaysInMonth, formatDate } from './calendar.js';
import { isPassThrough, passThroughCashSign } from './simulatorParts.js';
import { isLinkedRefund, linkRefunds } from './refunds.js';

/**
 * The Details window: what really happened, month by month, year by year and day by day,
 * each period next to the one before it. Only settled entries count. All money in minor units.
 */

const DAY_MS = 86400000;
const toUtc = (iso) => {
  const [y, m, d] = String(iso).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const daysFrom = (a, b) => Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
const addDays = (iso, n) => new Date(toUtc(iso) + n * DAY_MS).toISOString().slice(0, 10);
const sum = (list) => list.reduce((s, n) => s + n, 0);

/** Fewer recorded days than this share of a period, and comparing with it would mislead. */
const ENOUGH_RECORDED = 0.8;
const MAX_MONTHS = 24;
const MAX_CATEGORIES = 8;

/** How a figure moved. pct is null when a percentage would say nothing (from zero or below). */
export function getChange(current, previous) {
  const diff = current - previous;
  return { previous, diff, pct: previous > 0 ? Math.round((diff / previous) * 100) : null };
}

/**
 * A refund linked to a spend is two things: money back on its own day, and less spent where its spend
 * is counted (the same day, category and account). `refundOf` holds what places the spend.
 */
function splitRefund(t) {
  if (!t.refundOf) return [t];
  return [{ ...t, part: 'money' }, { ...t, ...t.refundOf, count: 0, part: 'spending' }];
}

/** What one settled entry did, for the whole user or for one account. */
function readEntry(t, accountId) {
  const amount = Number(t.amount) || 0;
  const none = { income: 0, spent: 0, invested: 0, bill: 0, moneyIn: 0, moneyOut: 0, transferIn: 0, transferOut: 0, effect: 0 };
  if (t.part) {
    if (accountId && t.accountId !== accountId) return none;
    const { moneyOut, effect, spent, invested, bill } = readEntry({ ...t, part: null }, accountId);
    return t.part === 'money' ? { ...none, moneyOut, effect } : { ...none, spent, invested, bill };
  }
  if (isPassThrough(t)) {
    const effect = accountId ? passThroughCashSign(t.origin) * Math.abs(amount) : 0;
    return { ...none, effect, moneyIn: Math.max(0, effect), moneyOut: Math.max(0, -effect) };
  }
  if (t.origin === 'transfer' || t.destinationAccountId) {
    if (!accountId || t.accountId === t.destinationAccountId) return none;
    return t.destinationAccountId === accountId
      ? { ...none, effect: amount, moneyIn: amount, transferIn: amount }
      : { ...none, effect: -amount, moneyOut: amount, transferOut: amount };
  }
  // An entry without an account is income or spending, but no balance holds it
  const effect = t.accountId ? (t.isIncome ? amount : -amount) : 0;
  if (t.isIncome) return { ...none, income: amount, moneyIn: amount, effect };
  if (isInvestment(t)) return { ...none, invested: amount, moneyOut: amount, effect };
  const isBill = Boolean(t.isBill) || t.origin === 'planned' || Boolean(t.plannedItemId) || Boolean(t.recurrence);
  return { ...none, spent: amount, bill: isBill ? amount : 0, moneyOut: amount, effect };
}

/** Which of a period's days an entry counts on: one dated just outside the period goes to its nearest day. */
const dayIn = (period, date) => Math.min(period.elapsedDays - 1, Math.max(0, daysFrom(period.start, date)));

function measure(p, today) {
  p.lengthDays = Math.max(1, daysFrom(p.start, p.end) + 1);
  p.isRunning = p.start <= today && today <= p.end;
  p.elapsedDays = p.isRunning ? daysFrom(p.start, today) + 1 : p.lengthDays;
}

const isSettled = (t) => Boolean(t && t.date) && (t.status === undefined || t.status === 'successful');

const calendarPeriod = (year, month) => ({
  year,
  month,
  start: formatDate(year, month, 1),
  end: formatDate(year, month, getDaysInMonth(year, month))
});

/** Every period up to today, oldest first, with calendar months filling any gap. */
function layOutPeriods(periods, entries, today) {
  const byKey = new Map();
  const byId = new Map();
  const add = (p) => {
    const row = { ...p, key: `${p.year}-${String(p.month).padStart(2, '0')}`, entries: [] };
    byKey.set(row.key, row);
    return row;
  };
  periods.forEach((p) => {
    const cal = calendarPeriod(p.year, p.month);
    const start = p.startDate || cal.start;
    if (start > today) return;
    // Up to the next payday; waiting for a late salary, it ends today as far as anyone knows
    const end = p.isWaiting ? today : p.spendUntil || p.endDate || cal.end;
    const row = add({ ...cal, id: p.id, start, end, isWaiting: Boolean(p.isWaiting) });
    if (p.id) byId.set(p.id, row);
  });
  const own = [...byKey.values()];
  entries.forEach((t) => {
    const [y, m] = t.date.split('-').map(Number);
    const row = byId.get(t.monthId)
      || own.find((p) => t.date >= p.start && t.date <= p.end)
      || byKey.get(t.date.slice(0, 7))
      || add(calendarPeriod(y, m));
    row.entries.push(t);
  });
  const keys = [...byKey.keys()].sort();
  if (keys.length > 0) {
    let [y, m] = keys[0].split('-').map(Number);
    const last = keys[keys.length - 1];
    for (let key = keys[0]; key < last; key = `${y}-${String(m).padStart(2, '0')}`) {
      if (!byKey.has(key)) add(calendarPeriod(y, m));
      m += 1;
      if (m > 12) { m = 1; y += 1; }
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Adds up a period's entries, from its first recorded day and for its first `dayCount` days. */
function addUp(period, dayCount) {
  const days = Array.from({ length: dayCount }, () => ({ everyday: 0, bills: 0 }));
  const out = { income: 0, spent: 0, invested: 0, bills: 0, moneyIn: 0, moneyOut: 0, transferIn: 0, transferOut: 0, categories: new Map(), counts: new Map() };
  period.entries.forEach(({ t, r, day }) => {
    if (day >= dayCount) return;
    out.income += r.income;
    out.spent += r.spent;
    out.invested += r.invested;
    out.bills += r.bill;
    out.moneyIn += r.moneyIn;
    out.moneyOut += r.moneyOut;
    out.transferIn += r.transferIn;
    out.transferOut += r.transferOut;
    if (r.spent !== 0) {
      const name = t.category || 'Other';
      out.categories.set(name, (out.categories.get(name) || 0) + r.spent);
      out.counts.set(name, (out.counts.get(name) || 0) + (t.count ?? 1));
      days[day].bills += r.bill;
      days[day].everyday += r.spent - r.bill;
    }
  });
  const recorded = days.slice(Math.min(period.firstDay, dayCount));
  const everyday = out.spent - out.bills;
  return {
    ...out,
    everyday,
    days,
    recordedDays: recorded.length,
    perDay: recorded.length > 0 ? Math.round(everyday / recorded.length) : 0,
    noSpendDays: recorded.filter((d) => d.everyday <= 0).length
  };
}

const COMPARED = ['income', 'spent', 'invested', 'bills', 'everyday', 'moneyIn', 'moneyOut', 'perDay', 'noSpendDays'];

function changesFrom(now, before) {
  return Object.fromEntries(COMPARED.filter((k) => now[k] !== undefined).map((k) => [k, getChange(now[k], before[k])]));
}

/** Largest first, each with what it was before (null when there is nothing to compare with). */
function listCategories(now, before, counts) {
  const names = new Set([...now.keys(), ...(before ? before.keys() : [])]);
  const rows = [...names]
    .map((name) => ({ name, amount: now.get(name) || 0, count: counts.get(name) || 0, previous: before ? before.get(name) || 0 : null }))
    .filter((c) => c.amount > 0 || c.previous > 0)
    .sort((a, b) => b.amount - a.amount || (b.previous || 0) - (a.previous || 0));
  if (rows.length <= MAX_CATEGORIES) return rows;
  const rest = rows.slice(MAX_CATEGORIES - 1);
  return [...rows.slice(0, MAX_CATEGORIES - 1), {
    name: 'Everything else',
    isRest: true,
    amount: sum(rest.map((c) => c.amount)),
    count: sum(rest.map((c) => c.count)),
    previous: before ? sum(rest.map((c) => c.previous)) : null
  }];
}

const isPartial = (p) => p.firstDay > 0 && p.lengthDays - p.firstDay < p.lengthDays * ENOUGH_RECORDED;

/** Everyday spending to plan for after a month like this one: a tenth more, in steps of 50 rupees. */
const suggestEveryday = (everyday) => (everyday > 0 ? Math.ceil((everyday * 11) / 50000) * 5000 : null);

/** A period's monthly bills in date order. */
const listRepeating = (bills, p) => bills
  .filter((b) => (b.monthId ? b.monthId === p.id : b.date >= p.start && b.date <= p.end))
  .map(({ name, date, amount, isFixed }) => ({ name, date, amount, isFixed: Boolean(isFixed) }))
  .sort((a, b) => a.date.localeCompare(b.date));

const rateOf = (saved, income) => (income > 0 ? Math.round((saved / income) * 100) : null);
/** Days of everyday spending the projection takes its daily average from. */
const PACE_DAYS = 30;
/** What a period really saved: how far its balance moved from the close before it. */
const asSavings = (p, income) => ({ saved: p.saved, savingsRate: rateOf(p.saved, income), savedFrom: p.savedFrom });
const savedChange = (p) => getChange(p.savedFrom.balance + p.saved, p.savedFrom.balance);
const leftOver = (t) => t.income - t.spent;
const figures = (t) => ({
  income: t.income,
  spent: t.spent,
  invested: t.invested,
  bills: t.bills,
  everyday: t.everyday,
  moneyIn: t.moneyIn,
  moneyOut: t.moneyOut,
  transferIn: t.transferIn,
  transferOut: t.transferOut
});

/** Average everyday spending on each weekday, Monday first; null for a weekday not reached yet. */
function weekdayAverages(period, totals) {
  const buckets = Array.from({ length: 7 }, () => []);
  totals.days.forEach((d, i) => {
    if (i < period.firstDay) return;
    const weekday = (new Date(toUtc(period.start) + i * DAY_MS).getUTCDay() + 6) % 7;
    buckets[weekday].push(d.everyday);
  });
  return buckets.map((b) => (b.length > 0 ? Math.round(sum(b) / b.length) : null));
}

function mergeMaps(list) {
  const out = new Map();
  list.forEach((m) => m.forEach((v, k) => out.set(k, (out.get(k) || 0) + v)));
  return out;
}

function addTotals(list) {
  const total = (k) => sum(list.map((t) => t[k]));
  const out = Object.fromEntries(['income', 'spent', 'invested', 'bills', 'everyday', 'moneyIn', 'moneyOut', 'transferIn', 'transferOut'].map((k) => [k, total(k)]));
  return { ...out, categories: mergeMaps(list.map((t) => t.categories)), counts: mergeMaps(list.map((t) => t.counts)) };
}

/**
 * @param {object} params
 * @param {Array} params.entries - settled entries (rows may be pre-added by day): date, monthId, amount,
 *   isIncome, origin, category, goalId, isBill, accountId, destinationAccountId, count (entries in the row),
 *   and for a refund linked to a spend, refundOf: the spend's date, monthId, category, origin, goalId, isBill, accountId
 * @param {Array} params.periods - the user's months: id, year, month, startDate, endDate, and for the one in
 *   force spendUntil (the day before the next payday) or isWaiting (that day passed with no salary logged)
 * @param {string} params.today - 'YYYY-MM-DD'
 * @param {number} params.balanceNow - net worth now, or the account's balance when accountId is set
 * @param {(date: string) => number} [params.unbilledOn] - card spending not billed yet on a date; net worth
 *   leaves it out until its bill comes
 * @param {Array} [params.planned] - entries still to be paid or received, as `entries` but not settled
 * @param {(date: string) => number} [params.toBeBilledBy] - today's unbilled card spending that a bill
 *   takes out of net worth by a date
 * @param {Array} [params.repeating] - monthly bills, paid or not: date, monthId, name, amount, isFixed
 * @param {string|null} [params.accountId] - one account: transfers and held money then move its cash
 *
 * A period still running is compared with the same number of days of the one before.
 * `endBalance` walks back from balanceNow, so it always ends on today's real figure.
 * `saved` is endBalance less the close before it (`savedFrom`), so far for a period still running.
 * `projectedSaved` (null while the salary is awaited: the end is not known) takes a running month to its end: what is planned, and everyday spending at its usual pace.
 * A year's averageSaved and bestMonth are always what months left over: income less spending.
 */
export function buildBreakdown({ entries = [], periods = [], today, balanceNow = 0, unbilledOn = () => 0, planned = [], toBeBilledBy = () => 0, repeating = [], accountId = null }) {
  const settled = entries.filter(isSettled).flatMap(splitRefund);
  const laidOut = layOutPeriods(periods, settled, today);
  const firstDate = settled.reduce((min, t) => (!min || t.date < min ? t.date : min), null);
  if (!firstDate) return { scope: accountId ? 'account' : 'all', today, trackedSince: null, months: [], years: [], recent: null };

  // Months before the first entry hold nothing to show
  const list = laidOut.filter((p) => p.entries.length > 0 || p.end >= firstDate);
  list.forEach((p) => {
    measure(p, today);
    p.firstDay = Math.min(p.lengthDays - 1, Math.max(0, daysFrom(p.start, firstDate)));
    p.entries = p.entries.map((t) => ({
      t,
      r: readEntry(t, accountId),
      day: dayIn(p, t.date)
    }));
    p.totals = addUp(p, p.elapsedDays);
  });

  let balance = balanceNow;
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const isLast = i === list.length - 1;
    list[i].endBalance = isLast ? balance : balance + unbilledOn(list[i].end) - unbilledOn(today);
    balance -= sum(list[i].entries.map((e) => e.r.effect));
  }
  const opening = balance - unbilledOn(today);
  list.forEach((p, i) => {
    p.savedFrom = i > 0 ? { key: list[i - 1].key, balance: list[i - 1].endBalance } : { key: null, balance: opening };
    p.saved = p.endBalance - p.savedFrom.balance;
  });

  // Today and the last days run across month boundaries, so they go by date
  const everydayOn = new Map();
  list.forEach((p) => p.entries.forEach(({ t, r }) => {
    everydayOn.set(t.date, (everydayOn.get(t.date) || 0) + r.spent - r.bill);
  }));
  const lastDays = (from, count) => sum(Array.from({ length: count }, (_, i) => everydayOn.get(addDays(today, -(from + i))) || 0));
  const paceDays = Math.max(1, Math.min(PACE_DAYS, daysFrom(firstDate, today) + 1));
  const pace = Math.max(0, lastDays(0, paceDays) / paceDays);
  const projectSaved = (p) => {
    const toCome = planned.filter((t) => (t.monthId ? t.monthId === p.id : t.date >= p.start && t.date <= p.end));
    return Math.round(p.saved
      + sum(toCome.map((t) => readEntry(t, accountId).effect))
      - toBeBilledBy(p.end)
      - pace * (p.lengthDays - p.elapsedDays));
  };

  const months = list.map((p, i) => {
    const prev = list[i - 1];
    const comparable = prev && prev.lengthDays - prev.firstDay >= prev.lengthDays * ENOUGH_RECORDED;
    const span = prev ? (p.isRunning ? Math.min(p.elapsedDays, prev.lengthDays) : prev.lengthDays) : 0;
    const before = comparable ? addUp(prev, span) : null;
    const biggest = p.totals.days.reduce((best, d, day) => (d.everyday > (best?.amount || 0) ? { day, amount: d.everyday } : best), null);
    return {
      key: p.key,
      year: p.year,
      month: p.month,
      start: p.start,
      end: p.end,
      isRunning: p.isRunning,
      isWaiting: Boolean(p.isWaiting),
      isPartial: isPartial(p),
      lengthDays: p.lengthDays,
      elapsedDays: p.elapsedDays,
      ...figures(p.totals),
      ...asSavings(p, p.totals.income),
      projectedSaved: p.isRunning && !p.isWaiting ? projectSaved(p) : null,
      perDay: p.totals.perDay,
      noSpendDays: p.totals.noSpendDays,
      suggestedEveryday: p.isRunning || isPartial(p) ? null : suggestEveryday(p.totals.everyday),
      repeating: listRepeating(repeating, p),
      biggestDay: biggest && { date: addDays(p.start, biggest.day), amount: biggest.amount },
      endBalance: p.endBalance,
      categories: listCategories(p.totals.categories, before?.categories, p.totals.counts),
      weekdays: weekdayAverages(p, p.totals),
      everydayByDay: p.totals.days.map((d) => d.everyday),
      billsByDay: p.totals.days.map((d) => d.bills),
      comparison: before && {
        key: prev.key,
        start: prev.start,
        end: addDays(prev.start, span - 1),
        isSameDays: span < prev.lengthDays,
        ...changesFrom(p.totals, before),
        endBalance: getChange(p.endBalance, prev.endBalance),
        saved: savedChange(p),
        spentByDay: addUp(prev, prev.lengthDays).days.map((d) => d.everyday + d.bills)
      }
    };
  });

  const years = [...new Set(list.map((p) => p.year))].map((year) => {
    const own = list.filter((p) => p.year === year);
    const totals = addTotals(own.map((p) => p.totals));
    const last = own[own.length - 1];
    const savings = { saved: sum(own.map((p) => p.saved)), savedFrom: own[0].savedFrom };
    const before = list.filter((p) => p.year === year - 1);
    // A running year is compared with last year up to the same day of the same month
    const cut = before
      .filter((p) => !last.isRunning || p.month <= last.month)
      .map((p) => ({ p, days: last.isRunning && p.month === last.month ? Math.min(last.elapsedDays, p.lengthDays) : p.lengthDays }));
    const recorded = sum(cut.map(({ p, days }) => Math.max(0, days - p.firstDay)));
    const needed = last.isRunning ? sum(own.map((p) => p.elapsedDays)) : 365;
    const past = recorded >= needed * ENOUGH_RECORDED ? addTotals(cut.map(({ p, days }) => addUp(p, days))) : null;
    const whole = months.filter((m) => m.year === year && !m.isRunning && !m.isPartial);
    const pick = (better) => (whole.length >= 2 ? whole.reduce((a, b) => (better(b, a) ? b : a)).key : null);
    return {
      key: String(year),
      year,
      isRunning: last.isRunning,
      ...figures(totals),
      ...asSavings(savings, totals.income),
      endBalance: last.endBalance,
      averageSpent: whole.length > 0 ? Math.round(sum(whole.map((m) => m.spent)) / whole.length) : null,
      averageSaved: whole.length > 0 ? Math.round(sum(whole.map(leftOver)) / whole.length) : null,
      wholeMonths: whole.length,
      bestMonth: pick((a, b) => leftOver(a) > leftOver(b)),
      costliestMonth: pick((a, b) => a.spent > b.spent),
      categories: listCategories(totals.categories, past?.categories, totals.counts),
      months: own.map((p) => ({
        key: p.key,
        year: p.year,
        month: p.month,
        income: p.totals.income,
        spent: p.totals.spent,
        saved: p.saved,
        moneyIn: p.totals.moneyIn,
        moneyOut: p.totals.moneyOut,
        endBalance: p.endBalance
      })),
      comparison: past && {
        key: String(year - 1),
        isSameDays: last.isRunning,
        ...changesFrom(totals, past),
        endBalance: getChange(last.endBalance, before[before.length - 1].endBalance),
        saved: savedChange(savings)
      }
    };
  });

  const last7 = lastDays(0, 7);
  const recent = {
    today: lastDays(0, 1),
    last7,
    last7Change: daysFrom(firstDate, today) >= 13 ? getChange(last7, lastDays(7, 7)) : null
  };

  return { scope: accountId ? 'account' : 'all', today, trackedSince: firstDate, months: months.slice(-MAX_MONTHS), years, recent };
}

/**
 * The settled entries of one month, or of a whole year without `month`, each on the day buildBreakdown
 * counts it, oldest first. `amount` is what it did to your money: above zero came in, below zero went out.
 * `isMove` marks money that only changed places (then `amount` is just its size).
 * `isSpend` marks what the categories add up.
 * A spend's amount is net of its refunds, which it carries as `refunds`. A refund is listed by itself
 * only where its spend is not, and is then no spending: it is taken off its spend.
 */
export function listEntries({ entries = [], periods = [], today, year, month = null, accountId = null }) {
  const settled = entries.filter(isSettled);
  const { refundsOf } = linkRefunds(settled);
  const listed = layOutPeriods(periods, settled, today)
    .filter((p) => p.year === year && (month === null || p.month === month))
    .flatMap((period) => {
      measure(period, today);
      return period.entries.map((t) => ({ t, date: addDays(period.start, dayIn(period, t.date)) }));
    });
  const ids = new Set(listed.map(({ t }) => t.id));
  const nameOf = (t) => t.name || t.note || t.category || 'Entry';
  return listed
    .filter(({ t }) => !(isLinkedRefund(t) && ids.has(t.refundTargetTransactionId)))
    .map(({ t, date }) => {
      const r = readEntry(t, accountId);
      const amount = r.moneyIn - r.moneyOut;
      const refunds = refundsOf(t).map((back) => ({ id: back.id, date: back.date, name: nameOf(back), amount: Math.abs(back.amount) }));
      return {
        id: t.id,
        date,
        name: nameOf(t),
        category: t.category || 'Other',
        amount: (amount || Math.abs(Number(t.amount) || 0)) + sum(refunds.map((back) => back.amount)),
        isMove: amount === 0,
        isSpend: r.spent !== 0 && !isLinkedRefund(t),
        ...(refunds.length > 0 && { refunds })
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
