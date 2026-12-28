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
  const covered = holdings
    .filter((h) => h.kind === 'investment' && h.coversEntriesTo)
    .reduce((last, h) => (h.coversEntriesTo > last ? h.coversEntriesTo : last), '');
  // A refund linked to an investment takes it back
  const open = entries.filter((t) => t.date > covered && isInvestmentEntry(t.refundOf ? { ...t.refundOf, isIncome: false } : t));
  return Math.max(0, sum(open.map((t) => toInt(t.amount))));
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
