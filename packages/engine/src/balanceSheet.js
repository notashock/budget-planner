import { isInvestment } from './planInsights.js';
import { getNetWorth } from './netWorth.js';

/**
 * The balance sheet: what the user owns and owes today, in minor units (ADR 0098).
 *
 * Accounts, cards and Held & Lent come from the ledger. Holdings are what the ledger can't
 * know: investments, other assets and loans, each at the value the user last typed.
 */

export const HOLDING_KINDS = ['investment', 'asset', 'loan'];

/** What each kind can be. The first is the default. */
export const HOLDING_TYPES = {
  investment: ['mutual_fund', 'stocks', 'deposit', 'retirement', 'gold', 'crypto', 'business', 'other'],
  asset: ['property', 'vehicle', 'jewellery', 'other'],
  loan: ['home', 'vehicle', 'education', 'personal', 'other']
};

const toInt = (v) => Math.round(Number(v) || 0);
const sum = (list) => list.reduce((total, n) => total + n, 0);

/**
 * Whether an entry put money into an investment. Unlike isInvestment, a goal's purchase is
 * not one: buying a phone leaves nothing to sell.
 */
export function isInvestmentEntry(t) {
  if (!t || t.isIncome || t.destinationAccountId) return false;
  return isInvestment({ ...t, origin: t.origin === 'goal' ? 'spot' : t.origin, goalId: null });
}

/**
 * Money logged as invested that no holding includes yet, at what was paid. An investment holding
 * saved with `coversEntriesTo` already has the entries up to that day in its value.
 */
export function getLoggedInvestments(entries = [], holdings = []) {
  return Math.max(0, sum(listLoggedInvestments(entries, holdings).map((t) => toInt(t.amount))));
}

/** The entries getLoggedInvestments adds up. A refund linked to an investment is one: it takes it back. */
export function listLoggedInvestments(entries = [], holdings = []) {
  const covered = holdings
    .filter((h) => h.kind === 'investment' && h.coversEntriesTo)
    .reduce((last, h) => (h.coversEntriesTo > last ? h.coversEntriesTo : last), '');
  return entries.filter((t) => t.date > covered && isInvestmentEntry(t.refundOf ? { ...t.refundOf, isIncome: false } : t));
}

/**
 * What the rows of the balance sheet are made of, as { label, amount, note?, date?, on? }; each list adds up to its row.
 * `date` is still to come, `on` is the day it was logged.
 *
 * @param {object} params
 * @param {object} params.sheet - buildBalanceSheet's answer
 * @param {number} params.committed - bills still to be paid this month
 * @param {{ items: Array }} params.goalReserve - getGoalMonthlyReserve's answer
 * @param {{ accounts: Array }|null} params.savingsSplit - splitSavings' answer for the minimum balance
 * @param {Array} params.logged - the entries behind sheet.loggedInvestments, with name and date
 * @param {Array} params.funds - open Held & Lent records with personName, direction, outstanding
 */
export function describeSheet({ sheet, committed = 0, goalReserve = { items: [] }, savingsSplit = null, funds = [], logged = [] }) {
  // Takes its amount out of what is left, in the order Plan pays: bills, held, cards
  const share = (total, parts) => {
    let left = total;
    const lines = parts.map(({ amount, ...line }) => {
      const taken = Math.min(left, Math.max(0, toInt(amount)));
      left -= taken;
      return { ...line, amount: taken };
    }).filter((line) => line.amount > 0);
    return { lines, left };
  };
  const goals = share(sheet.goalSavings, goalReserve.items.map(({ goal, reserve }) => ({ label: goal.name || 'Goal', date: goal.targetDate, amount: reserve })));
  // By account, each up to its own minimum balance; what no account keeps can be in any of them
  const kept = share(sheet.minimumBalance, (savingsSplit?.accounts || []).map(({ name, amount }) => ({ label: name, amount })));
  const minimum = kept.lines.length === 0
    ? [{ label: 'Minimum balance', amount: sheet.minimumBalance }]
    : [...kept.lines, ...(kept.left > 0 ? [{ label: 'Any account', amount: kept.left }] : [])];
  const spending = share(sheet.everyday, [
    { label: 'Bills to pay', amount: committed },
    { label: 'Held for people', amount: sheet.held },
    { label: 'Card bills', amount: sheet.cardsOwed },
    { label: 'Overdrawn accounts', amount: sheet.overdrawn }
  ]);
  const people = (direction) => funds
    .filter((f) => f.direction === direction && f.outstanding > 0)
    .sort((a, b) => b.outstanding - a.outstanding)
    .map((f) => ({ label: f.personName, amount: f.outstanding, ...(f.note && { note: f.note }), ...(f.expectedSettleDate && { date: f.expectedSettleDate }) }));
  return {
    savings: [...minimum, ...goals.lines],
    everyday: [...spending.lines, { label: 'Free to spend', amount: spending.left }],
    held: people('held'),
    lent: people('lent'),
    logged: [...logged].sort((a, b) => b.date.localeCompare(a.date)).map((t) => ({ label: t.name || t.category, amount: toInt(t.amount), on: t.date }))
  };
}

/**
 * @param {object} params
 * @param {Array} params.accounts - rows with currentBalance; cards and archived ones are skipped
 * @param {Array} params.cards - `billed`, the unpaid part of each card's latest bill
 * @param {{ held?: number, lent?: number }} params.personFunds - Held & Lent totals
 * @param {Array} params.holdings - kind, value, monthlyIncome, coversEntriesTo
 * @param {Array} params.entries - settled entries, for investments no holding includes
 * @param {{ minimum?: number, goals?: number }} params.setAside - what Plan keeps back today: the
 *   minimum balance (the month's savings, ADR 0084) and this month's share of dated goals
 */
export function buildBalanceSheet({ accounts = [], cards = [], personFunds = {}, holdings = [], entries = [], setAside = {} } = {}) {
  const { total: accountsNet, cash, lent, cardsOwed, held } = getNetWorth({ accounts, cards, personFunds });
  const valueOf = (kind) => sum(holdings.filter((h) => h.kind === kind).map((h) => Math.max(0, toInt(h.value))));
  const logged = getLoggedInvestments(entries, holdings);
  const investments = valueOf('investment') + logged;
  const assets = valueOf('asset');
  const loans = valueOf('loan');
  // An overdrawn account is money owed, not less money owned
  const balances = accounts.filter((a) => a && !a.isArchived && a.type !== 'credit_card').map((a) => toInt(a.currentBalance));
  const overdrawn = sum(balances.filter((b) => b < 0).map((b) => -b));
  const inAccounts = cash + overdrawn;
  const minimumBalance = Math.min(inAccounts, Math.max(0, toInt(setAside.minimum)));
  const goalSavings = Math.min(inAccounts - minimumBalance, Math.max(0, toInt(setAside.goals)));
  return {
    inAccounts,
    // The same savings as on Plan; the rest of the accounts is for bills and everyday spending
    savings: minimumBalance + goalSavings,
    minimumBalance,
    goalSavings,
    everyday: inAccounts - minimumBalance - goalSavings,
    investments,
    loggedInvestments: logged,
    assets,
    lent,
    owned: inAccounts + investments + assets + lent,
    overdrawn,
    cardsOwed,
    loans,
    held,
    owed: overdrawn + cardsOwed + loans + held,
    netWorth: accountsNet + investments + assets - loans,
    // What owned things pay each month
    monthlyIncome: sum(holdings.filter((h) => h.kind !== 'loan').map((h) => Math.max(0, toInt(h.monthlyIncome))))
  };
}
