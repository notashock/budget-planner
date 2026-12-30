import { getDaysInMonth, formatDate } from './calendar.js';

/**
 * The next payday, from a model that learns from the salaries the user logged (ADR 0100).
 *
 * A Bayesian hidden state model, one per user. The hidden state is how the employer pays: a day of
 * the month (or its last day), left alone or moved off a weekend. Every logged salary makes the ways
 * that explain it more likely and the others less, and how punctual the employer is gets learned with
 * it. The employer may change its ways, so an old habit is given up once new salaries speak against it.
 * It is worked out from the log each time: nothing is stored, and correcting a salary corrects it too.
 */

const DAY_MS = 86400000;
/** How many past paydays are learned from. */
const HISTORY = 24;
/** Two logs closer than this are one payday (a correction, or the salary in two parts). */
const SAME_PAYDAY_DAYS = 15;

/** What is believed before the first salary. Learning replaces it. */
const PRIOR = {
  /** That the day the user set is the right one. */
  setDay: 0.5,
  /** How much likelier the 1st and the last day are than any other day. */
  monthEdge: 3,
  move: { none: 0.6, before: 0.25, after: 0.15 },
  /** Typical days off the payday, from an employer that is always on time to one that is not. */
  spread: [[0.35, 0.6], [1, 0.3], [3, 0.1]],
  /** Chance that the employer changes how it pays, from one salary to the next. */
  change: 0.02
};

const toMs = (iso) => Date.parse(`${iso}T00:00:00Z`);
const toIso = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysFrom = (a, b) => Math.round((toMs(b) - toMs(a)) / DAY_MS);

/** A date moved off Saturday or Sunday: to the Friday before or the Monday after. */
function offWeekend(iso, move) {
  if (move === 'none') return iso;
  const weekday = new Date(toMs(iso)).getUTCDay();
  if (weekday !== 0 && weekday !== 6) return iso;
  const days = move === 'before' ? (weekday === 6 ? -1 : -2) : (weekday === 6 ? 2 : 1);
  return toIso(toMs(iso) + days * DAY_MS);
}

/** The payday of [way] in the month [offset] months from the one [iso] is in. */
function paydayIn(way, iso, offset) {
  const [y, m] = iso.split('-').map(Number);
  const at = new Date(Date.UTC(y, m - 1 + offset, 1));
  const year = at.getUTCFullYear();
  const month = at.getUTCMonth() + 1;
  return offWeekend(formatDate(year, month, Math.min(way.day, getDaysInMonth(year, month))), way.move);
}

/** The payday of [way] a salary paid on [iso] was for: how many months from it, and how many days off. */
function nearestPayday(way, iso) {
  return [-1, 0, 1]
    .map((offset) => ({ offset, off: daysFrom(paydayIn(way, iso, offset), iso) }))
    .reduce((a, b) => (Math.abs(b.off) < Math.abs(a.off) ? b : a));
}

/** Past paydays, oldest first, one per salary. */
function distinctPaydays(dates) {
  const kept = [];
  for (const d of [...new Set(dates.filter(Boolean))].sort().reverse()) {
    if (kept.length === 0 || daysFrom(d, kept[kept.length - 1]) >= SAME_PAYDAY_DAYS) kept.push(d);
  }
  return kept.slice(0, HISTORY).reverse();
}

/** Every way an employer may pay, with how likely it is before any salary. */
function waysToPay(setDay) {
  const weights = Array.from({ length: 31 }, (_, i) => (i === 0 || i === 30 ? PRIOR.monthEdge : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.flatMap((weight, i) => {
    const day = i + 1;
    const p = setDay ? (weight / total) * (1 - PRIOR.setDay) + (day === setDay ? PRIOR.setDay : 0) : weight / total;
    return Object.entries(PRIOR.move).map(([move, q]) => ({ day, move, prior: p * q }));
  });
}

/** Chance of a salary landing [off] days from the payday, for an employer that is [spread] days off. */
function chanceOf(off, spread) {
  const r = Math.exp(-1 / spread);
  return ((1 - r) / (1 + r)) * r ** Math.abs(off);
}

function learn(past, setDay) {
  const ways = waysToPay(setDay);
  const spreads = PRIOR.spread.map(([spread, prior]) => ({ spread, chance: prior, ways: ways.map((w) => w.prior) }));
  for (const paid of past) {
    const off = ways.map((w) => nearestPayday(w, paid).off);
    for (const s of spreads) {
      const next = s.ways.map((p, i) => (p * (1 - PRIOR.change) + ways[i].prior * PRIOR.change) * chanceOf(off[i], s.spread));
      const seen = next.reduce((a, b) => a + b, 0);
      s.ways = next.map((p) => p / seen);
      s.chance *= seen;
    }
    // Kept from running down to zero over many salaries
    const total = spreads.reduce((sum, s) => sum + s.chance, 0);
    spreads.forEach((s) => { s.chance /= total; });
  }

  const last = past[past.length - 1];
  const chances = new Map();
  ways.forEach((way, i) => {
    const payday = paydayIn(way, last, nearestPayday(way, last).offset + 1);
    for (const s of spreads) {
      const chance = s.chance * s.ways[i];
      if (chance < 1e-7) continue;
      for (let off = -10; off <= 10; off += 1) {
        const date = toIso(toMs(payday) + off * DAY_MS);
        if (daysFrom(last, date) >= SAME_PAYDAY_DAYS) chances.set(date, (chances.get(date) || 0) + chance * chanceOf(off, s.spread));
      }
    }
  });
  const total = [...chances.values()].reduce((a, b) => a + b, 0);
  const [date, chance] = [...chances].reduce((a, b) => (b[1] > a[1] ? b : a));
  return { date, chance: chance / total };
}

/** The same log is asked about several times in one request. */
const learned = new Map();
const MAX_LEARNED = 100;

/**
 * @param {string[]} paidOn - 'YYYY-MM-DD' of every salary logged, in any order
 * @param {number|null} [setDay] - the salary day the user set (1-31), if any
 * @returns {{ date: string, chance: number }|null} the likeliest next payday, and how likely (0 to 1) it
 *   is to be that very day; null with no salary logged
 */
export function forecastPayday(paidOn = [], setDay = null) {
  const past = distinctPaydays(paidOn);
  if (past.length === 0) return null;
  const day = Number(setDay) || null;
  const key = `${day}|${past.join()}`;
  if (!learned.has(key)) {
    if (learned.size >= MAX_LEARNED) learned.delete(learned.keys().next().value);
    learned.set(key, learn(past, day));
  }
  return learned.get(key);
}

/** The likeliest next payday, or null with no salary logged. */
export const predictPayday = (paidOn, setDay) => forecastPayday(paidOn, setDay)?.date ?? null;

/** The reminder starts this many days before the payday, and stays until the salary is logged. */
export const SALARY_REMINDER_DAYS = 3;

/**
 * What the salary reminder says, or null when it is too early.
 * @param {{ expectedDate: string }|null} nextSalary
 * @param {string} today - 'YYYY-MM-DD'
 * @returns {{ title: string, isLate: boolean }|null}
 */
export function getSalaryReminder(nextSalary, today) {
  if (!nextSalary?.expectedDate) return null;
  const days = Math.round((toMs(nextSalary.expectedDate) - toMs(today)) / DAY_MS);
  if (days > SALARY_REMINDER_DAYS) return null;
  if (days < 0) return { title: 'Salary not logged yet', isLate: true };
  const when = days === 0 ? 'today' : (days === 1 ? 'tomorrow' : `in ${days} days`);
  return { title: `Salary expected ${when}`, isLate: false };
}

/**
 * What the amount at the top of Plan is: a day's part of the money that has to last until the next
 * payday, or, while a salary is awaited, all that is left.
 * @param {{ isWaiting?: boolean, nextSalary?: { expectedDate: string }|null }|null} month
 * @param {string} today - 'YYYY-MM-DD'
 * @param {number} daysLeft - with today
 * @returns {{ label: string, note: string|null }}
 */
export function getSpendCaption(month, today, daysLeft) {
  if (!month?.isWaiting) return { label: 'safe to spend today', note: `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left` };
  const expected = month.nextSalary?.expectedDate;
  const late = expected ? Math.round((toMs(today) - toMs(expected)) / DAY_MS) : null;
  let note = null;
  if (late === 0) note = 'salary due today';
  else if (late > 0) note = `salary ${late} ${late === 1 ? 'day' : 'days'} late`;
  return { label: 'left to spend', note };
}
