import { getReservingGoals } from './planInsights.js';

const RUPEE = 100;
const toInt = (v) => Math.round(Number(v) || 0);
const pos = (v) => Math.max(0, toInt(v));

/**
 * How the savings are divided between the accounts (ADR 0108): every account saves the same percentage
 * of what its bills leave over, and the rest of it stays free to spend. The percentage is the savings
 * over all that is left. Nothing is moved: it only says what not to spend from where.
 * @param {object} p
 * @param {number} p.total - the savings to divide
 * @param {Array<{ id: string, spare: number }>} p.accounts - `spare` is what is left after bills
 * @returns {Map<string, number>} never more than `total` together, and less only when the accounts have less left
 */
export function splitSavings({ total = 0, accounts = [] }) {
  const rows = accounts.map(({ id, spare }) => ({ id, room: pos(spare) }));
  const room = rows.reduce((sum, r) => sum + r.room, 0);
  const wanted = Math.min(pos(total), room);
  if (wanted === room) return new Map(rows.map((r) => [r.id, r.room]));
  const shares = rows.map((r) => ({ ...r, amount: Math.floor((r.room * wanted) / room / RUPEE) * RUPEE }));
  let rest = wanted - shares.reduce((sum, r) => sum + r.amount, 0);
  // Rupees lost to rounding go to the first accounts with room
  return new Map(shares.map((r) => {
    const extra = Math.min(rest, r.room - r.amount);
    rest -= extra;
    return [r.id, r.amount + extra];
  }));
}

/**
 * What the savings are for, in order: the emergency fund until it is full, then the goals by priority
 * (0 is the highest), soonest first.
 * `remaining` is what each still needs. Null until the fund can be sized.
 * @param {object} p
 * @param {number} p.floorReserve - the month's savings covered by today's money
 * @param {number} p.goalSavings - this month's goal shares covered by it
 * @param {{ need: number, left: number }|null} p.fund - how much of the fund the accounts have to hold, and what is missing
 * @param {Array} p.goals
 * @param {{ items: Array }} p.goalReserve - getGoalMonthlyReserve's answer
 * @returns {Array<{ key: string, label: string, amount: number, remaining: number }>|null}
 */
export function describeSavings({ floorReserve = 0, goalSavings = 0, fund = null, goals = [], goalReserve = { items: [] } }) {
  if (!fund) return null;
  let forGoals = pos(goalSavings);
  const reserved = new Map(goalReserve.items.map(({ goal, reserve }) => {
    const amount = Math.min(forGoals, reserve);
    forGoals -= amount;
    return [goal, amount];
  }));
  const inFund = Math.min(pos(floorReserve), pos(fund.need));
  let rest = pos(floorReserve) - inFund;
  const rows = [{ key: 'emergency', label: 'Emergency fund', amount: inFund, remaining: pos(fund.left) }];
  getReservingGoals(goals)
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0) || String(a.targetDate || '9999').localeCompare(String(b.targetDate || '9999')))
    .forEach((goal) => {
      const target = pos(goal.targetAmount);
      const own = reserved.get(goal) || 0;
      const extra = Math.min(rest, target - own);
      rest -= extra;
      rows.push({ key: `goal-${goal.id || goal._id}`, label: goal.name || 'Goal', amount: own + extra, remaining: target - own - extra });
    });
  if (rest > 0) rows.push({ key: 'other', label: 'Other savings', amount: rest, remaining: 0 });
  return rows.filter((r) => r.amount > 0 || r.remaining > 0);
}

/**
 * The one thing the savings are for now: the first row that still needs money, or null when nothing does
 * (ADR 0115). Less than a rupee missing counts as reached.
 * @param {Array|null} rows - describeSavings' answer
 * @returns {{ label: string, remaining: number }|null}
 */
export function getSavingsReason(rows) {
  const next = (rows || []).find((r) => r.remaining >= RUPEE);
  return next ? { label: next.label, remaining: next.remaining } : null;
}

/**
 * The same rows for each account: a goal's own account keeps that goal's share, and the rest is filled
 * in the same order, account by account, so an amount is never counted in two of them.
 * @param {Array|null} rows - describeSavings' answer
 * @param {Array<{ id: string, savings: number, ownGoals: Array<{ key: string, amount: number }> }>} accounts
 * @returns {Map<string, Array|null>}
 */
export function describeAccountSavings(rows, accounts) {
  if (!rows) return new Map(accounts.map((a) => [a.id, null]));
  const left = new Map(rows.map((r) => [r.key, r.amount]));
  const taken = accounts.map((a) => ({ id: a.id, open: a.savings, parts: new Map() }));
  const take = (account, key, most) => {
    const amount = Math.min(account.open, most, left.get(key) || 0);
    if (amount <= 0) return;
    account.open -= amount;
    left.set(key, left.get(key) - amount);
    account.parts.set(key, (account.parts.get(key) || 0) + amount);
  };
  accounts.forEach((a, i) => a.ownGoals.forEach(({ key, amount }) => take(taken[i], key, amount)));
  taken.forEach((account) => rows.forEach((r) => take(account, r.key, Infinity)));
  return new Map(taken.map(({ id, parts }) => [
    id, rows.filter((r) => parts.has(r.key)).map((r) => ({ ...r, amount: parts.get(r.key) }))
  ]));
}
