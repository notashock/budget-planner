import { eq, and, or, lt, desc, inArray } from 'drizzle-orm';
import { simulate, unplannedDailyRate } from '@budget/engine';
import { db, savepoint } from '../db/index.js';
import * as schema from '../db/schema.js';
import { serialize } from '../utils/serializer.js';
import { loadAccountTypeMap, attachAccountTypes } from '../utils/accountTypes.js';
import { LedgerService } from './ledgerService.js';
import { attachAccountOpeningsToMonth, resolveCurrentDay } from './monthHelpers.js';
import { withOpenCycle } from './openCycle.js';
import { PersonFundService } from './personFundService.js';
import { CardService } from './cardService.js';
import { safeError } from '../utils/safeError.js';
import { localNow, todayIso } from '../utils/clock.js';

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
    const rows = await savepoint(() => db.select().from(schema.goals).where(eq(schema.goals.userId, userId)));
    return serialize(rows);
  } catch (err) {
    console.warn('[Simulation] Could not load goals; simulating without goal reserves:', safeError(err).message || safeError(err));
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
  cardContext = null,
  emergencyFund = null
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
    salaryNeedsLogging: true,
    safetyFloor: month.safetyFloor,
    unplannedAllowance: month.unplannedAllowance || 0,
    currentDay,
    todayDate: todayIso(),
    scale: 100,
    accounts: { bankAccounts: serialize(bankAccounts), wallets: serialize(wallets) },
    accountOpeningBalances: accountOpenings || [],
    transfers: serialize(transfers),
    heldOpeningBalance: held.heldOpeningBalance || 0,
    heldOpeningByAccount: held.heldOpeningByAccount || {},
    lentOpeningBalance: held.lentOpeningBalance || 0,
    creditCards: cards.creditCards || [],
    nextIncome: cards.nextIncome || null,
    emergencyFund,
    currencySymbol: month.currencySymbol || '₹'
  };
}

/**
 * Archived accounts this month still has to replay: emptied and archived part-way, their
 * opening and the transfer that emptied them belong to the month's total. Without them the
 * money counted twice, once in the opening and once where it was moved to.
 * @returns {Promise<object[]>} accounts, each with its balance at the month's start as openingBalance
 */
export async function loadArchivedAccountsInMonth(userId, month, transactions = []) {
  const archived = (await db.query.accounts.findMany({
    where: and(eq(schema.accounts.userId, userId), eq(schema.accounts.isArchived, true), inArray(schema.accounts.type, ['bank', 'wallet']))
  })).filter((a) => Number(a.currentBalance) === 0);
  if (archived.length === 0) return [];
  const openings = new Map((month.accountOpeningBalances || []).map((o) => [o.accountId, Number(o.amount) || 0]));
  const used = new Set(transactions.flatMap((t) => [t.accountId, t.destinationAccountId]).filter(Boolean));
  const inMonth = archived.filter((a) => openings.get(a.id) || used.has(a.id));
  const unstored = inMonth.filter((a) => !openings.has(a.id)).map((a) => a.id);
  const startDate = month.startDate || `${month.year}-${String(month.month).padStart(2, '0')}-01`;
  const ledger = await LedgerService.balancesAtMonthStart(userId, unstored, startDate, month.id);
  return inMonth.map((a) => ({
    ...a, openingBalance: openings.get(a.id) ?? ledger[a.id] ?? 0, minimumBalance: 0, isPrimary: false
  }));
}

const DAY_MS = 24 * 60 * 60 * 1000;
function periodDays(m) {
  if (m.startDate && m.endDate) {
    return Math.round((Date.parse(`${m.endDate}T00:00:00Z`) - Date.parse(`${m.startDate}T00:00:00Z`)) / DAY_MS) + 1;
  }
  return new Date(Date.UTC(Number(m.year), Number(m.month), 0)).getUTCDate();
}

/**
 * Daily day-to-day spending rates of the user's last `count` periods before
 * `month`, newest first. The recommender blends their median with this
 * period's pace (upgrade plan Phase 2).
 * @returns {Promise<number[]>} minor units per day
 */
export async function loadBurnHistory(userId, month, count = 3) {
  const prior = await db.query.months.findMany({
    where: and(
      eq(schema.months.userId, userId),
      or(
        lt(schema.months.year, month.year),
        and(eq(schema.months.year, month.year), lt(schema.months.month, month.month))
      )
    ),
    orderBy: [desc(schema.months.year), desc(schema.months.month)],
    limit: count
  });
  if (prior.length === 0) return [];
  const txs = await db.query.transactions.findMany({
    where: and(eq(schema.transactions.userId, userId), inArray(schema.transactions.monthId, prior.map((m) => m.id)))
  });
  // A period with nothing logged is missing data, not zero spending
  return prior
    .map((m) => txs.filter((t) => t.monthId === m.id).length > 0 ? unplannedDailyRate(txs.filter((t) => t.monthId === m.id), periodDays(m)) : null)
    .filter((r) => r !== null);
}

/**
 * Loads everything the purchase-date recommender needs for a period, built the
 * same way as the Plan screen simulation.
 * @param {string} userId
 * @param {object} rawMonth - months row
 * @param {{ currentDay?: number|null }} [opts] - override for today's day (defaults to the server clock)
 */
export async function loadRecommenderInputs(userId, rawMonth, opts = {}) {
  const month = await attachAccountOpeningsToMonth(rawMonth.nextSalary === undefined ? await withOpenCycle(userId, rawMonth) : rawMonth);
  const byMonth = (table) => and(eq(table.userId, userId), eq(table.monthId, month.id));
  const [rawItems, rawTransactions, rawTransfers, allAccounts, accountTypes, heldContext, cardContext, burnHistory, goals] = await Promise.all([
    db.query.items.findMany({ where: byMonth(schema.items) }),
    db.query.transactions.findMany({ where: byMonth(schema.transactions) }),
    db.query.transfers.findMany({ where: byMonth(schema.transfers) }),
    db.query.accounts.findMany({ where: and(eq(schema.accounts.userId, userId), eq(schema.accounts.isArchived, false)) }),
    loadAccountTypeMap(userId),
    PersonFundService.getSimulationContext(userId, month),
    CardService.getSimulationContext(userId, month),
    loadBurnHistory(userId, month),
    loadGoalsForUser(userId)
  ]);

  const bankAccounts = allAccounts.filter((a) => a.type === 'bank');
  const wallets = allAccounts.filter((a) => a.type === 'wallet');
  if (!month.salaryAccountId) {
    const cash = [...bankAccounts, ...wallets];
    if (cash.length > 0) month.salaryAccountId = (cash.find((a) => a.isPrimary) || cash[0]).id;
  }
  const archived = await loadArchivedAccountsInMonth(userId, month, rawTransactions);
  const currentDay = opts.currentDay !== undefined ? opts.currentDay : resolveCurrentDay(month, localNow());
  const transfers = serialize(attachAccountTypes(rawTransfers, accountTypes));

  return {
    month,
    settings: {
      ...buildSimulationSettings({
        month,
        bankAccounts: [...bankAccounts, ...archived.filter((a) => a.type === 'bank')],
        wallets: [...wallets, ...archived.filter((a) => a.type === 'wallet')],
        accountOpenings: month.accountOpeningBalances || [],
        transfers,
        currentDay,
        heldContext,
        cardContext
      }),
      burnHistory,
      // Open dated goals set aside their monthly share before a new purchase (sinking funds)
      provisionGoals: goals
    },
    items: serialize(attachAccountTypes(rawItems, accountTypes)),
    transactions: serialize(attachAccountTypes(rawTransactions, accountTypes)),
    transfers,
    accounts: serialize([...bankAccounts, ...wallets]),
    // Cycle dates let the recommender scan a salary cycle (26 Nov - 25 Dec) on its own days
    period: { year: month.year, month: month.month, startDate: month.startDate, endDate: month.endDate, spendUntil: month.spendUntil, isWaiting: month.isWaiting }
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
    archivedAccounts = [],
    accountOpenings = [],
    items = [],
    transactions = [],
    transfers = [],
    goals = [],
    currentDay = null,
    heldContext = null,
    cardContext = null,
    emergencyFund = null
  }) {
    const held = heldContext || {};
    const personNames = held.personNames || {};
    // Label held/lent rows with the person's name
    const txsForSim = serialize(transactions).map((t) => (
      t && t.personFundId && personNames[t.personFundId] ? { ...t, personName: personNames[t.personFundId] } : t
    ));
    const allAccounts = [
      ...bankAccounts.map((b) => ({ ...b, type: 'bank' })),
      ...wallets.map((w) => ({ ...w, type: 'wallet' })),
      ...archivedAccounts
    ];

    const simulation = simulate(
      buildSimulationSettings({ month, bankAccounts, wallets, accountOpenings, transfers, currentDay, heldContext, cardContext, emergencyFund }),
      serialize(items),
      { year: month.year, month: month.month, startDate: month.startDate, endDate: month.endDate, spendUntil: month.spendUntil, isWaiting: month.isWaiting },
      txsForSim,
      goals || [],
      serialize(transfers),
      allAccounts
    );

    // Archived accounts only make the totals right; they aren't shown
    if (archivedAccounts.length > 0) {
      const hidden = new Set(archivedAccounts.map((a) => String(a.id)));
      simulation.accountSummaries = (simulation.accountSummaries || []).filter((a) => !hidden.has(String(a.id)));
      simulation.accountSimulations = Object.fromEntries(
        Object.entries(simulation.accountSimulations || {}).filter(([id]) => !hidden.has(id))
      );
    }

    return {
      simulation,
      accountSimulations: simulation.accountSimulations || {}
    };
  }
};
