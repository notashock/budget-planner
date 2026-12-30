import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { measureHolding, splitSale } from '@budget/engine';
import { db, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { moneyValue } from '../middleware/inputRules.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { todayIso } from '../utils/clock.js';
import { BudgetExecution } from './budgetExecution.js';
import { assertMonthOpen } from './entryGuards.js';
import { linkRows } from './holdingLinks.js';
import { findMonth } from './monthLookup.js';
import { WealthService, readHolding, assertRoomForHolding } from './wealthService.js';

/**
 * Money going into and coming out of an investment or asset (ADR 0100): bought, sold, or paid out by it.
 * Each move is ordinary entries linked to the holding, so balances, Plan and Details follow by themselves.
 */

const ACTIONS = ['buy', 'sell', 'payout'];
const CATEGORY = { investment: 'Investment', asset: 'Asset' };
const t = s.transactions;

const ownEntries = (userId, condition) => db.query.transactions.findMany({ where: and(eq(t.userId, userId), condition) });

async function openHolding(userId, id, exceptMoveId = null) {
  const holding = isValidUuid(id)
    ? await db.query.holdings.findFirst({ where: and(eq(s.holdings.id, id), eq(s.holdings.userId, userId), inArray(s.holdings.kind, Object.keys(CATEGORY))) })
    : null;
  if (!holding) throw new NotFoundError('Choose an investment or asset');
  const entries = (await ownEntries(userId, eq(t.holdingId, holding.id))).filter((e) => e.status === 'successful' && (!exceptMoveId || e.holdingMoveId !== exceptMoveId));
  const measured = measureHolding(holding, entries);
  if (measured.isClosed) throw new ValidationError(`${holding.name} is already sold. Add it as a new one.`);
  return { holding, measured };
}

/** The holding a move names, or a new one that so far is worth and has cost nothing. */
async function holdingFor(userId, body, exceptMoveId) {
  if (body.holdingId) return openHolding(userId, String(body.holdingId), exceptMoveId);
  if (body.action !== 'buy' || !body.holding) throw new ValidationError('Choose an investment or asset');
  const { kind, type, name } = body.holding;
  if (!CATEGORY[kind]) throw new ValidationError('Only an investment or asset can be bought');
  await assertRoomForHolding(userId);
  const [holding] = await db.insert(s.holdings).values({ ...readHolding({ kind, type, name, value: 0 }), valueSetAt: null, cost: 0, userId }).returning();
  return { holding, measured: measureHolding(holding, []) };
}

function readMove(body = {}) {
  if (!ACTIONS.includes(body.action)) throw new ValidationError(`Action must be one of: ${ACTIONS.join(', ')}`);
  const amount = Math.round(moneyValue(body.amount));
  if (!(amount > 0)) throw new ValidationError('Enter an amount above zero');
  if (!body.accountId) throw new ValidationError('Choose an account');
  return { amount, date: body.date ? String(body.date).slice(0, 10) : todayIso(), accountId: body.accountId, note: body.note ? String(body.note).trim() : '' };
}

/** Writes one entry the way any other is written, in the month being looked at when that is open. */
async function writeEntry(userId, body, entry, link) {
  const [year, month] = [Number(body.year), Number(body.month)];
  const viewed = Number.isInteger(year) && month >= 1 && month <= 12 ? await findMonth(userId, year, month) : null;
  const saved = viewed && !viewed.isClosed
    ? await BudgetExecution.recordTransaction(userId, year, month, { ...entry, origin: 'spot' })
    : await BudgetExecution.recordGlobalTransaction(userId, { ...entry, origin: 'spot' });
  await db.update(t).set(link).where(eq(t.id, saved.id));
  return saved.id;
}

async function writeMove(userId, body, move, { holding, measured }, { moveId, holdingAt }) {
  const { amount, ...common } = move;
  const link = (holdingRole) => ({ holdingId: holding.id, holdingMoveId: moveId, holdingAt, holdingRole });
  const entry = { ...common, name: holding.name, category: CATEGORY[holding.kind] };
  if (body.action === 'buy') await writeEntry(userId, body, { ...entry, amount }, link('buy'));
  else if (body.action === 'payout') await writeEntry(userId, body, { ...entry, amount, isIncome: true }, link('payout'));
  else {
    const { back, gain } = splitSale(measured, amount, body.closes === true);
    if (back > 0) await writeEntry(userId, body, { ...entry, amount: -back }, link('back'));
    if (gain > 0) await writeEntry(userId, body, { ...entry, name: `${holding.name} gain`, amount: gain, isIncome: true }, link('gain'));
  }
  const closes = body.action === 'sell' && body.closes === true;
  await db.update(s.holdings)
    .set({ updatedAt: new Date(), ...(closes ? { closedMoveId: moveId } : holding.closedMoveId === moveId && { closedMoveId: null }) })
    .where(eq(s.holdings.id, holding.id));
}

/** Links an entry logged as an ordinary spend: it becomes money put into the holding, with its refunds as money back. */
async function linkEntry(userId, body, move, entry) {
  if (entry.status !== 'successful' || entry.origin === 'transfer' || entry.personFundId || entry.isIncome || !(entry.amount > 0)) {
    throw new ValidationError('Only a paid spend can be put into an investment or asset');
  }
  if (body.action !== 'buy') throw new ValidationError('Money that was spent can only be put in');
  const { holding } = await holdingFor(userId, body);
  const refunds = await ownEntries(userId, eq(t.refundTargetTransactionId, entry.id));
  await BudgetExecution.updateTransaction(userId, entry.id, { ...move, name: entry.name, category: CATEGORY[holding.kind] });
  // Money paid after the value was typed is not in that value yet
  const holdingAt = !holding.valueSetAt || move.date > holding.valuedOn ? new Date() : null;
  await linkRows([entry, ...refunds], holding.id, holdingAt);
}

export const HoldingMoves = {
  /** body: { action, amount, date, accountId, note, closes, year, month } with holdingId, or holding: { kind, type, name } when buying */
  async add(userId, body) {
    const move = readMove(body);
    await writeMove(userId, body, move, await holdingFor(userId, body), { moveId: randomUUID(), holdingAt: new Date() });
    return WealthService.overview(userId);
  },

  /** Changes the move an entry belongs to. An ordinary spend is put into the holding. */
  async update(userId, entryId, body) {
    const move = readMove(body);
    const [entry] = isValidUuid(entryId) ? await ownEntries(userId, eq(t.id, entryId)) : [];
    if (!entry) throw new NotFoundError('Transaction not found');
    if (!entry.holdingId) {
      await linkEntry(userId, body, move, entry);
      return WealthService.overview(userId);
    }
    const isSale = ['back', 'gain'].includes(entry.holdingRole);
    if (body.action !== (isSale ? 'sell' : entry.holdingRole)) throw new ValidationError("What happened can't be changed. Delete the entry and add a new one.");
    if (isSale && !entry.holdingMoveId) throw new ValidationError('Edit this refund from Transactions');
    if (!isSale) {
      const { holding } = await openHolding(userId, String(body.holdingId || entry.holdingId));
      await BudgetExecution.updateTransaction(userId, entry.id, move);
      if (holding.id !== entry.holdingId) await db.update(t).set({ holdingId: holding.id, holdingAt: new Date() }).where(eq(t.id, entry.id));
      return WealthService.overview(userId);
    }
    const rows = await ownEntries(userId, eq(t.holdingMoveId, entry.holdingMoveId));
    for (const row of rows) await assertMonthOpen(userId, row.monthId, 'modify transactions');
    const target = await openHolding(userId, String(body.holdingId || entry.holdingId), entry.holdingMoveId);
    // The split is worked out again as if the sale had not been logged
    await db.delete(t).where(and(eq(t.userId, userId), eq(t.holdingMoveId, entry.holdingMoveId)));
    await writeMove(userId, body, move, target, { moveId: entry.holdingMoveId, holdingAt: entry.holdingAt });
    return WealthService.overview(userId);
  }
};

transactional(HoldingMoves, ['add', 'update']);
