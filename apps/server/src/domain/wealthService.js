import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { HOLDING_KINDS, HOLDING_TYPES, buildBalanceSheet, buildCashAllocation, describeSheet, getEmergencyFund, getGoalMonthlyReserve, getMoneyMonth, getMoneyMonths, getMoneyPattern, getShownMonth, listLoggedInvestments, measureHolding, planMoney } from '@budget/engine';
import { db, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { MAX_AMOUNT, moneyValue } from '../middleware/inputRules.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { todayIso } from '../utils/clock.js';
import { CardService } from './cardService.js';
import { PersonFundService } from './personFundService.js';
import { accountMinimums } from './minimumBalance.js';
import { MonthLifecycle } from './monthLifecycle.js';
import { linkRows } from './holdingLinks.js';
import { listOpenCycles } from './openCycle.js';
import { ReportsExecution, settledByCategory } from './reportsExecution.js';

/**
 * The balance sheet and the money plan (ADR 0098). Nothing here moves money: holdings are figures the
 * user types plus the entries linked to them (ADR 0101), and the plan is worked out again on every read.
 */

const MAX_NAME = 60;
const MAX_HOLDINGS = 100;
/** Goals still to be bought. A scheduled one is a planned payment already. */
const OPEN_GOALS = ['logged', 'active', 'evaluating', 'deferred'];

function amountOf(value, label) {
  const amount = Math.round(moneyValue(value));
  if (!Number.isFinite(amount) || amount < 0) throw new ValidationError(`${label} must be a number, zero or more`);
  if (amount > MAX_AMOUNT) throw new ValidationError(`${label} is too large`);
  return amount;
}

/** The columns a request sets. `kind` never changes once a holding exists. */
export function readHolding(body = {}, existing = null) {
  const kind = existing?.kind ?? body.kind;
  if (!HOLDING_KINDS.includes(kind)) throw new ValidationError(`Kind must be one of: ${HOLDING_KINDS.join(', ')}`);
  const has = (field) => body[field] !== undefined;
  const out = existing ? {} : { kind };

  if (!existing || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > MAX_NAME) throw new ValidationError(`A name has 1 to ${MAX_NAME} characters`);
    out.name = name;
  }
  if (!existing || has('type')) {
    const type = body.type ?? HOLDING_TYPES[kind][0];
    if (!HOLDING_TYPES[kind].includes(type)) throw new ValidationError(`Type must be one of: ${HOLDING_TYPES[kind].join(', ')}`);
    out.type = type;
  }
  if (!existing || has('value')) {
    out.value = amountOf(body.value, kind === 'loan' ? 'The amount owed' : 'The value');
    out.valuedOn = todayIso();
    out.valueSetAt = new Date();
  }
  if (kind !== 'loan' && has('monthlyIncome')) out.monthlyIncome = amountOf(body.monthlyIncome || 0, 'The monthly income');
  if (kind === 'loan' && has('rate')) {
    const isEmpty = body.rate === null || body.rate === '';
    const rate = isEmpty ? null : Number(body.rate);
    if (rate !== null && !(rate >= 0 && rate <= 100)) throw new ValidationError('The interest rate must be between 0 and 100');
    out.rate = rate;
  }
  return out;
}

const ACTION_OF = { buy: 'buy', back: 'sell', gain: 'sell', payout: 'payout' };

/** The linked entries as the user made them, newest first: a sale's rows are one move. */
function movesOf(holding, entries) {
  const byMove = Map.groupBy(entries, (e) => e.holdingMoveId || e.id);
  return [...byMove.values()].map((rows) => {
    const [{ id, holdingRole, date, accountId, note }] = rows;
    return {
      id, ids: rows.map((r) => r.id), action: ACTION_OF[holdingRole], date, accountId, note,
      amount: rows.reduce((total, r) => total + Math.abs(r.amount), 0),
      gain: rows.filter((r) => r.holdingRole === 'gain').reduce((total, r) => total + r.amount, 0),
      closes: Boolean(holding.closedMoveId) && rows[0].holdingMoveId === holding.closedMoveId
    };
  });
}

/** A holding with the figures its entries give it: `value` is what it is worth now. */
function describeHolding(holding, entries = []) {
  const { id, kind, type, name, valuedOn, monthlyIncome, rate, coversEntriesTo } = holding;
  return {
    id, kind, type, name, valuedOn, monthlyIncome, rate,
    includesLogged: Boolean(coversEntriesTo) || entries.some((e) => e.holdingRole === 'buy' && !e.holdingAt),
    ...measureHolding(holding, entries),
    moves: movesOf(holding, entries)
  };
}

const ownHolding = (userId, id) => and(eq(s.holdings.id, id), eq(s.holdings.userId, userId));

async function loadHolding(userId, id) {
  const holding = isValidUuid(id) ? await db.query.holdings.findFirst({ where: ownHolding(userId, id) }) : null;
  if (!holding) throw new NotFoundError('Not found');
  return holding;
}

export async function assertRoomForHolding(userId) {
  const own = await db.$count(s.holdings, eq(s.holdings.userId, userId));
  if (own >= MAX_HOLDINGS) throw new ValidationError(`You can add up to ${MAX_HOLDINGS}`);
}

/** Settled entries linked to a holding, newest first, by holding. */
async function linkedEntries(userId) {
  const t = s.transactions;
  const rows = await db.query.transactions.findMany({
    columns: { id: true, amount: true, date: true, note: true, accountId: true, holdingId: true, holdingRole: true, holdingMoveId: true, holdingAt: true },
    where: and(eq(t.userId, userId), eq(t.status, 'successful'), isNotNull(t.holdingId)),
    orderBy: [desc(t.date), desc(t.createdAt)]
  });
  return Map.groupBy(rows, (e) => e.holdingId);
}

/**
 * What a request says about cost and logged entries. `putIn` is all that was paid; the linked entries
 * are part of it. `includesLogged` puts every investment logged so far into this one, its value unchanged.
 */
async function settleCost(userId, holding, body) {
  if (holding.kind === 'loan') return;
  if (holding.kind === 'investment' && body.includesLogged === true) {
    const [entries, holdings] = await Promise.all([settledByCategory(userId, null), db.query.holdings.findMany({ where: eq(s.holdings.userId, userId) })]);
    await linkRows(await loggedInvestments(userId, entries, holdings), holding.id);
    if (body.putIn === undefined && holding.cost === null && !holding.coversEntriesTo) body = { ...body, putIn: 0 };
  }
  if (body.putIn === undefined) return;
  const isUnknown = body.putIn === null || body.putIn === '';
  const { putIn: logged } = measureHolding({ value: 0, cost: 0 }, (await linkedEntries(userId)).get(holding.id));
  await db.update(s.holdings).set({ cost: isUnknown ? null : Math.max(0, amountOf(body.putIn, 'What you paid') - logged) }).where(ownHolding(userId, holding.id));
}

/** The month in force: the newest one that has started. */
const currentMonth = (periods) => periods
  .filter((p) => (p.startDate || `${p.year}-${String(p.month).padStart(2, '0')}-01`) <= todayIso())
  .sort((a, b) => b.year - a.year || b.month - a.month)[0];

/**
 * What Plan holds back today, from Plan's own simulation, so the two screens can't disagree:
 * the minimum balance, this month's share of dated goals and the bills still to be paid.
 */
async function heldBackOnPlan(userId, periods, goals, accounts) {
  const month = currentMonth(periods);
  if (!month) {
    // Variable income (ADR 0082): Plan has no month, so goals set nothing aside
    const [settings, minimums, planned] = await Promise.all([
      db.query.settings.findFirst({ where: eq(s.settings.userId, userId), columns: { defaultSafetyFloor: true } }),
      accountMinimums(userId),
      db.query.transactions.findMany({
        columns: { amount: true, plannedAmount: true },
        where: and(eq(s.transactions.userId, userId), inArray(s.transactions.status, ['planned', 'scheduled']), eq(s.transactions.isIncome, false))
      })
    ]);
    const minimumBalance = settings?.defaultSafetyFloor || minimums;
    const committed = planned.reduce((total, t) => total + (t.plannedAmount ?? t.amount), 0);
    return { minimumBalance, committed, setAside: { minimum: minimumBalance }, goalReserve: { total: 0, items: [] } };
  }
  const { simulation } = await MonthLifecycle.getMonthDetails(userId, month.year, month.month);
  const { committedUpcomingItems: committed, goalReserve, heldReserve, cardReserve } = simulation.safeVelocity;
  const kept = buildCashAllocation({
    todayBalance: simulation.todayBalance, committedUpcomingItems: committed, safetyFloor: simulation.safetyFloor,
    goalReserve, heldReserve, cardReserve
  });
  // Plan's balance is the one after today's unpaid bills
  const balance = accounts.filter((a) => a.type !== 'credit_card').reduce((total, a) => total + a.currentBalance, 0);
  return {
    minimumBalance: simulation.safetyFloor,
    committed: committed + Math.max(0, balance - simulation.todayBalance),
    setAside: { minimum: kept.floorReserve, goals: kept.goalSavings },
    goalReserve: getGoalMonthlyReserve(goals, month)
  };
}

/** The entries behind the investments no holding includes yet, by name. */
async function loggedInvestments(userId, entries, holdings) {
  const open = listLoggedInvestments(entries, holdings);
  if (open.length === 0) return [];
  const t = s.transactions;
  const categories = [...new Set(open.map((e) => e.refundOf?.category ?? e.category))];
  const settled = and(eq(t.userId, userId), eq(t.status, 'successful'));
  const columns = { id: true, name: true, note: true, amount: true, date: true, category: true, origin: true, isIncome: true, goalId: true, holdingId: true, destinationAccountId: true, refundTargetTransactionId: true };
  const spends = await db.query.transactions.findMany({ columns, where: and(settled, inArray(t.category, categories)) });
  const byId = new Map(spends.map((e) => [e.id, e]));
  const refunds = byId.size > 0
    ? await db.query.transactions.findMany({ columns, where: and(settled, inArray(t.refundTargetTransactionId, [...byId.keys()])) })
    : [];
  const all = new Map([...spends, ...refunds].map((e) => [e.id, e]));
  const isRefund = (e) => !e.isIncome && e.amount < 0 && byId.has(e.refundTargetTransactionId);
  return listLoggedInvestments([...all.values()].map((e) => (isRefund(e) ? { ...e, refundOf: byId.get(e.refundTargetTransactionId) } : e)), holdings)
    .map((e) => ({ ...e, name: e.name || e.note }));
}

export const WealthService = {
  async overview(userId) {
    const today = todayIso();
    const [allAccounts, savedHoldings, linked, periods, entries, funds, debtOn, goals, everyCard] = await Promise.all([
      db.query.accounts.findMany({ where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)), orderBy: [asc(s.accounts.createdAt)] }),
      db.query.holdings.findMany({ where: eq(s.holdings.userId, userId), orderBy: [asc(s.holdings.createdAt)] }),
      linkedEntries(userId),
      listOpenCycles(userId),
      settledByCategory(userId, null),
      PersonFundService.listFunds(userId),
      CardService.loadDebtByDate(userId),
      db.query.goals.findMany({
        columns: { id: true, name: true, targetAmount: true, targetDate: true, status: true },
        where: and(eq(s.goals.userId, userId), inArray(s.goals.status, OPEN_GOALS))
      }),
      // Archived ones too: what they paid for was still spent
      db.query.accounts.findMany({ columns: { id: true }, where: and(eq(s.accounts.userId, userId), eq(s.accounts.type, 'credit_card')) })
    ]);

    const described = savedHoldings.map((h) => describeHolding(h, linked.get(h.id)));
    // The figures use what is still owned; `coversEntriesTo` is only on the saved rows
    const holdings = savedHoldings.map((h, i) => ({ ...h, ...described[i] })).filter((h) => !h.isClosed);
    const cards = debtOn(today);
    const { setAside, ...heldBack } = await heldBackOnPlan(userId, periods, goals, allAccounts);
    const sheet = buildBalanceSheet({ accounts: allAccounts, cards, personFunds: funds.totals, holdings, entries, setAside });
    const pattern = getMoneyPattern({ entries, periods, today, cardIds: everyCard.map((c) => c.id) });
    const plan = planMoney({ pattern, sheet, holdings, goals, ...heldBack });
    const months = getMoneyMonths({ entries, periods, today });
    const logged = await loggedInvestments(userId, entries, savedHoldings);
    const nameOf = new Map(allAccounts.map((a) => [a.id, a.name]));
    return {
      sheet,
      pattern,
      months,
      shownMonth: getShownMonth(months),
      plan,
      emergencyFund: getEmergencyFund({ pattern, plan, sheet, holdings, ...heldBack, expectedIncome: currentMonth(periods)?.incomeAmount ?? 0 }),
      details: describeSheet({ sheet, committed: heldBack.committed, goalReserve: heldBack.goalReserve, funds: funds.funds, logged }),
      accounts: allAccounts
        .filter((a) => a.type !== 'credit_card')
        .map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.currentBalance })),
      cards: cards.filter((c) => c.billed > 0).map((c) => ({ id: c.id, name: nameOf.get(c.id) || 'Card', owed: c.billed })),
      holdings: described.filter((h) => !h.isClosed),
      pastHoldings: described.filter((h) => h.isClosed)
    };
  },

  /**
   * A past month's part in the user's wealth (ADR 0099): the net cash it began and ended with, and its
   * needs, wants and savings. Holdings keep no history, so they are not in it. Null figures without entries.
   */
  async month(userId, year, month) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    const [breakdown, periods, entries] = await Promise.all([
      ReportsExecution.getBreakdown(userId),
      listOpenCycles(userId),
      settledByCategory(userId, null)
    ]);
    const own = breakdown.months.find((m) => m.key === key);
    return {
      key,
      month: getMoneyMonth({ entries, periods, today: todayIso(), key }),
      close: own ? { on: own.end, netCash: own.endBalance, opening: own.savedFrom.balance, saved: own.saved, income: own.income, spent: own.spent, invested: own.invested } : null
    };
  },

  async addHolding(userId, body) {
    const values = readHolding(body);
    await assertRoomForHolding(userId);
    const [holding] = await db.insert(s.holdings).values({ ...values, userId }).returning();
    await settleCost(userId, holding, body);
    return this.overview(userId);
  },

  async updateHolding(userId, id, body) {
    const existing = await loadHolding(userId, id);
    await db.update(s.holdings).set({ ...readHolding(body, existing), updatedAt: new Date() }).where(ownHolding(userId, id));
    await settleCost(userId, existing, body);
    return this.overview(userId);
  },

  /** Its entries stay in Transactions, still linked, so they don't come back as investments to add. */
  async removeHolding(userId, id) {
    await loadHolding(userId, id);
    await db.delete(s.holdings).where(ownHolding(userId, id));
    return this.overview(userId);
  }
};

transactional(WealthService, ['addHolding', 'updateHolding']);
