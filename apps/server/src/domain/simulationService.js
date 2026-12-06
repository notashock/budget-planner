import { eq, and } from 'drizzle-orm';
import { simulate } from '@budget/engine';
import { db } from '../db/index.js';
import * as schema from '../db/schema.js';
import { serialize } from '../utils/serializer.js';
import { loadAccountTypeMap, attachAccountTypes } from '../utils/accountTypes.js';
import { attachAccountOpeningsToMonth, resolveCurrentDay } from './monthHelpers.js';
import { localNow } from '../utils/clock.js';
import { PersonFundService } from './personFundService.js';
import { CardService } from './cardService.js';

/**
 * Loads a user's goals for simulation. The engine only reserves money for open,
 * dated goals (this month's share), so passing every goal is safe; achieved,
 * dropped, scheduled and undated goals reserve nothing.
 * @param {string} userId
 * @returns {Promise<object[]>}
 */
export async function loadGoalsForUser(userId) {
  if (!userId) return [];
  try {
    const rows = await db.select().from(schema.goals).where(eq(schema.goals.userId, userId));
    return serialize(rows);
  } catch (err) {
    console.warn('[Simulation] Could not load goals; simulating without goal reserves:', err.message || err);
    return [];
  }
}

/**
 * The engine settings for one planning period: the one place the Plan screen and
 * the purchase-date recommender both get their inputs from, so they agree
 * (cards, salary status, accounts, held money).
 */
export function buildSimulationSettings({
  month,
  bankAccounts = [],
  wallets = [],
  accountOpenings = [],
  transfers = [],
  currentDay = null,
  heldContext = null,
  cardContext = null
}) {
  const cards = cardContext || {};
  const held = heldContext || {};
  return {
    openingBalance: month.openingBalance,
    incomeAmount: month.incomeAmount,
    incomeCreditDate: month.incomeCreditDate,
    incomeCreditDay: month.incomeCreditDate ? parseInt(month.incomeCreditDate.split('-')[2], 10) : 1,
    salaryBankAccountId: month.salaryAccountId,
    isSalaryCredited: Boolean(month.isSalaryCredited),
    salaryCreditedDate: month.salaryCreditedDate,
    safetyFloor: month.safetyFloor,
    unplannedAllowance: month.unplannedAllowance || 0,
    currentDay,
    scale: 100,
    accounts: { bankAccounts: serialize(bankAccounts), wallets: serialize(wallets) },
    accountOpeningBalances: accountOpenings || [],
    transfers: serialize(transfers),
    heldOpeningBalance: held.heldOpeningBalance || 0,
    heldOpeningByAccount: held.heldOpeningByAccount || {},
    lentOpeningBalance: held.lentOpeningBalance || 0,
    creditCards: cards.creditCards || [],
    nextIncome: cards.nextIncome || null,
    currencySymbol: month.currencySymbol || '₹'
  };
}

/**
 * Loads everything the purchase-date recommender needs for a period, built the
 * same way as the Plan screen simulation.
 * @param {string} userId
 * @param {object} rawMonth - months row
 * @param {{ currentDay?: number|null }} [opts] - override for today's day (defaults to the server clock)
 */
export async function loadRecommenderInputs(userId, rawMonth, opts = {}) {
  const month = await attachAccountOpeningsToMonth(rawMonth);
  const byMonth = (table) => and(eq(table.userId, userId), eq(table.monthId, month.id));
  const [rawItems, rawTransactions, rawTransfers, allAccounts, accountTypes, heldContext, cardContext] = await Promise.all([
    db.query.items.findMany({ where: byMonth(schema.items) }),
    db.query.transactions.findMany({ where: byMonth(schema.transactions) }),
    db.query.transfers.findMany({ where: byMonth(schema.transfers) }),
    db.query.accounts.findMany({ where: and(eq(schema.accounts.userId, userId), eq(schema.accounts.isArchived, false)) }),
    loadAccountTypeMap(userId),
    PersonFundService.getSimulationContext(userId, month),
    CardService.getSimulationContext(userId, month)
  ]);

  const bankAccounts = allAccounts.filter((a) => a.type === 'bank');
  const wallets = allAccounts.filter((a) => a.type === 'wallet');
  if (!month.salaryAccountId) {
    const cash = [...bankAccounts, ...wallets];
    if (cash.length > 0) month.salaryAccountId = (cash.find((a) => a.isPrimary) || cash[0]).id;
  }
  const currentDay = opts.currentDay !== undefined ? opts.currentDay : resolveCurrentDay(month, localNow());
  const transfers = serialize(attachAccountTypes(rawTransfers, accountTypes));

  return {
    month,
    settings: buildSimulationSettings({
      month,
      bankAccounts,
      wallets,
      accountOpenings: month.accountOpeningBalances || [],
      transfers,
      currentDay,
      heldContext,
      cardContext
    }),
    items: serialize(attachAccountTypes(rawItems, accountTypes)),
    transactions: serialize(attachAccountTypes(rawTransactions, accountTypes)),
    transfers,
    accounts: serialize([...bankAccounts, ...wallets]),
    period: { year: month.year, month: month.month }
  };
}

/**
 * SimulationService: Server-side calculation adapter.
 * Executes single-pass multi-account cashflow simulations using @budget/engine.
 */
export const SimulationService = {
  /**
   * Computes authoritative single-pass simulation for a planning period.
   * Returns both the portfolio-level simulation and per-account simulation maps.
   */
  computeSimulation({
    month,
    bankAccounts = [],
    wallets = [],
    accountOpenings = [],
    items = [],
    transactions = [],
    transfers = [],
    goals = [],
    currentDay = null,
    heldContext = null,
    cardContext = null
  }) {
    const held = heldContext || {};
    const personNames = held.personNames || {};
    // Label held/lent rows with the person's name
    const txsForSim = serialize(transactions).map((t) => (
      t && t.personFundId && personNames[t.personFundId] ? { ...t, personName: personNames[t.personFundId] } : t
    ));
    const allAccounts = [
      ...bankAccounts.map((b) => ({ ...b, type: 'bank' })),
      ...wallets.map((w) => ({ ...w, type: 'wallet' }))
    ];

    const simulation = simulate(
      buildSimulationSettings({ month, bankAccounts, wallets, accountOpenings, transfers, currentDay, heldContext, cardContext }),
      serialize(items),
      { year: month.year, month: month.month, startDate: month.startDate, endDate: month.endDate },
      txsForSim,
      goals || [],
      serialize(transfers),
      allAccounts
    );

    return {
      simulation,
      accountSimulations: simulation.accountSimulations || {}
    };
  }
};
