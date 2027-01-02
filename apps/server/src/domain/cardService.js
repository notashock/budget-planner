import { eq, and, or, desc, asc, gt, inArray } from 'drizzle-orm';
import { listPastCycles, splitCardDebt } from '@budget/engine';
import { db, transactional, savepoint } from '../db/index.js';
import * as s from '../db/schema.js';
import { serialize } from '../utils/serializer.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { isValidUuid } from '../middleware/auth.js';
import { TransferService } from './transferService.js';
import { resolveCoveringMonth } from './personFundService.js';
import { safeError } from '../utils/safeError.js';
import { pad, dateIso, localTime, todayIso } from '../utils/clock.js';
import { findMonth } from './monthLookup.js';
import { withOpenCycle } from './openCycle.js';
import { burnRates } from './burnHistory.js';

/**
 * Credit cards (ADR 0070).
 *
 * A card is an account of type 'credit_card' whose balance is negative: what you owe.
 * Swipes are ordinary expenses on the card; paying the bill is a transfer from a
 * bank account or wallet into the card. On the user's bill generation day a draft
 * statement is created from the card's own ledger. Until the user generates (confirms)
 * it, it stays open: everything on the card is unbilled, new entries included, and an
 * earlier bill keeps being the one owed (ADR 0104). The user can edit the amount to
 * match the bank (fees, interest, cashback).
 * Payments against a statement are derived from transfers into the card, so a
 * payment made from any screen counts.
 */

const MAX_CYCLES_PER_RUN = 24;

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** A day of the month, clamped to the month's length (31 -> 28 in February). */
export function dateOn(y, m, day) {
  return `${y}-${pad(m)}-${pad(Math.min(day, daysInMonth(y, m)))}`;
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function shiftMonth(y, m, by) {
  const idx = y * 12 + (m - 1) + by;
  return [Math.floor(idx / 12), (idx % 12) + 1];
}

/** The first bill generation date on or after `iso`. */
export function nextStatementOnOrAfter(iso, statementDay) {
  const [y, m] = iso.split('-').map(Number);
  const here = dateOn(y, m, statementDay);
  if (here >= iso) return here;
  const [ny, nm] = shiftMonth(y, m, 1);
  return dateOn(ny, nm, statementDay);
}

/**
 * The due date for a bill generated on `statementDate`: the next `dueDay` after
 * it (same month when the due day falls later in the month, else the next month).
 */
export function dueDateFor(statementDate, dueDay) {
  const [y, m] = statementDate.split('-').map(Number);
  const same = dateOn(y, m, dueDay);
  if (same > statementDate) return same;
  const [ny, nm] = shiftMonth(y, m, 1);
  return dateOn(ny, nm, dueDay);
}

function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

/**
 * Effect of a settled transaction on the card's balance (negative = owed).
 * Same rules as the ledger: spend and cash taken out add to what you owe,
 * refunds and payments into the card reduce it.
 */
function cardEffect(tx, cardId) {
  const amt = Number(tx.amount) || 0;
  if (tx.origin === 'transfer') {
    if (tx.destinationAccountId === cardId) return Math.abs(amt);
    if (tx.accountId === cardId) return -Math.abs(amt);
    return 0;
  }
  if (tx.accountId !== cardId) return 0;
  if (tx.origin === 'held_in' || tx.origin === 'lent_repaid') return Math.abs(amt);
  if (tx.origin === 'held_return' || tx.origin === 'lent_out') return -Math.abs(amt);
  return tx.isIncome ? amt : -amt;
}

const isPayment = (tx, cardId) => tx.origin === 'transfer' && tx.destinationAccountId === cardId;
const isSpend = (tx, cardId) => tx.origin !== 'transfer' && tx.accountId === cardId;

function cardStartDate(card) {
  if (card.openingBalanceDate) return card.openingBalanceDate;
  const c = new Date(card.createdAt || Date.now());
  return dateIso(c);
}

/** What is owed on the card at the end of `iso` (positive). */
function owedAsOf(card, txs, iso) {
  let bal = Number(card.openingBalance) || 0;
  txs.forEach((t) => {
    if (t.date <= iso) bal += cardEffect(t, card.id);
  });
  return -bal;
}

/** Net spend on the card between two dates, inclusive (refunds reduce it). */
function spendBetween(card, txs, from, to) {
  return txs
    .filter((t) => isSpend(t, card.id) && t.date >= from && t.date <= to)
    .reduce((sum, t) => sum - cardEffect(t, card.id), 0);
}

function paymentsBetween(card, txs, afterExclusive, toInclusive) {
  return txs
    .filter((t) => isPayment(t, card.id) && t.date > afterExclusive && t.date <= toInclusive)
    .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);
}

const billAmount = (stmt) => stmt.statementAmount ?? stmt.computedAmount;

/** Whether the user generated this bill; drafts and cycles filed on their own never were. */
const isGenerated = (stmt) => stmt.status !== 'draft' && Boolean(stmt.confirmedAt || stmt.status === 'open');

/** What a bill dated `stmt.cycleEnd` holds if generated on `iso`: all that is owed, and what was paid since its date. */
function billableAsOf(card, txs, stmt, iso) {
  return Math.max(0, owedAsOf(card, txs, iso) + paymentsBetween(card, txs, stmt.cycleEnd, iso));
}

/** A draft the user still has to generate. One with nothing to bill on its date, or paid off since, is not. */
function isPending(card, txs, stmt, iso) {
  return stmt?.status === 'draft' && owedAsOf(card, txs, stmt.cycleEnd) > 0 && owedAsOf(card, txs, iso) > 0;
}

/** Net spend since `stmt`, without the entries a bill generated after its date already holds. */
function spendSince(card, txs, stmt, iso) {
  return isGenerated(stmt)
    ? Math.max(0, billableAsOf(card, txs, stmt, iso) - Math.min(billAmount(stmt), stmt.computedAmount))
    : Math.max(0, spendBetween(card, txs, addDays(stmt.cycleEnd, 1), iso));
}

/**
 * What was owed on the card at the end of `iso`: the unpaid part of the latest bill
 * the user had generated by then, and the spending that no bill holds yet.
 * `statements` come newest first.
 */
function debtAsOf(card, txs, statements, iso) {
  const owed = Math.max(0, owedAsOf(card, txs, iso));
  const bill = statements.find((st) => isGenerated(st) && st.cycleEnd <= iso
    && (!st.confirmedAt || dateIso(localTime(new Date(st.confirmedAt))) <= iso));
  const billed = bill ? billAmount(bill) - paymentsBetween(card, txs, bill.cycleEnd, iso) : 0;
  return splitCardDebt({ owed, billed });
}

// Only the card owner's rows: a row of someone else's that names this card's id
// must never count towards (or show in) this card's balance and bills.
async function loadCardTransactions(card) {
  const cardId = card.id;
  return db.query.transactions.findMany({
    where: and(
      eq(s.transactions.userId, card.userId),
      eq(s.transactions.status, 'successful'),
      or(eq(s.transactions.accountId, cardId), eq(s.transactions.destinationAccountId, cardId))
    ),
    orderBy: [asc(s.transactions.date), asc(s.transactions.createdAt)]
  });
}

async function loadOwnedCard(userId, cardId) {
  if (!cardId || !isValidUuid(String(cardId))) throw new NotFoundError('Card not found');
  const card = await db.query.accounts.findFirst({
    where: and(eq(s.accounts.id, cardId), eq(s.accounts.userId, userId), eq(s.accounts.type, 'credit_card'))
  });
  if (!card) throw new NotFoundError('Card not found');
  return card;
}

/**
 * A statement with its payments and state worked out from the card's ledger.
 * `nextStmt` is the next bill the user generated: it holds what this one left unpaid.
 */
function describeStatement(card, stmt, txs, nextStmt, today) {
  const amount = billAmount(stmt);
  const until = nextStmt ? nextStmt.cycleEnd : today;
  const paid = paymentsBetween(card, txs, stmt.cycleEnd, until);
  const paidByDue = paymentsBetween(card, txs, stmt.cycleEnd, stmt.dueDate);
  const remaining = stmt.status === 'carried' ? 0 : Math.max(0, amount - paid);
  let state = stmt.status;
  if (stmt.status !== 'carried') {
    if (remaining === 0 && amount > 0) state = 'paid';
    else if (remaining === 0) state = 'paid';
    else if (stmt.dueDate < today) state = 'overdue';
    else if (paid > 0) state = 'partial';
    else state = stmt.status === 'draft' ? 'draft' : 'open';
  }
  return {
    ...stmt,
    amount,
    paid,
    paidByDue,
    remaining,
    state,
    isDraft: stmt.status === 'draft',
    cycleDays: Math.max(1, daysBetween(stmt.cycleStart, stmt.cycleEnd) + 1),
    paidInFull: paid >= amount,
    paidLate: stmt.dueDate < today && paidByDue < amount && amount > 0
  };
}

/** What the newest statement, a draft not generated yet, holds as of `today`. `statements` come newest first. */
function draftFigures(card, txs, [draft, previous], today) {
  return {
    computedAmount: billableAsOf(card, txs, draft, today),
    newSpend: previous ? spendSince(card, txs, previous, today) : Math.max(0, spendBetween(card, txs, draft.cycleStart, today))
  };
}

export const CardService = {
  /**
   * Creates any missing statements up to today. Older missed cycles are filed as
   * 'carried' (their balance rolls into the newest bill); only the newest stays a
   * draft for the user to confirm.
   */
  async ensureStatements(card, txs, today = todayIso()) {
    if (!card.statementDay || !card.dueDay) return [];
    const existing = await db.query.cardStatements.findMany({
      where: eq(s.cardStatements.accountId, card.id),
      orderBy: [desc(s.cardStatements.cycleEnd)]
    });
    const last = existing[0] || null;
    let from = last ? addDays(last.cycleEnd, 1) : cardStartDate(card);
    const created = [];
    for (let i = 0; i < MAX_CYCLES_PER_RUN; i++) {
      const end = nextStatementOnOrAfter(from, card.statementDay);
      if (end > today) break;
      created.push({
        userId: card.userId,
        accountId: card.id,
        cycleStart: from,
        cycleEnd: end,
        dueDate: dueDateFor(end, card.dueDay),
        newSpend: last && created.length === 0
          ? spendSince(card, txs, last, end)
          : Math.max(0, spendBetween(card, txs, from, end)),
        computedAmount: Math.max(0, owedAsOf(card, txs, end)),
        status: 'draft'
      });
      from = addDays(end, 1);
    }
    if (created.length === 0) return [];
    // Anything earlier is now inside the newest bill
    created.slice(0, -1).forEach((c) => {
      c.status = 'carried';
      c.statementAmount = c.computedAmount;
    });
    // A draft never generated is now inside the new one. A generated bill stays the one
    // owed until the user generates the new one (confirmStatement).
    await this.fileStatements(card, txs, existing.filter((st) => st.status === 'draft'), today);
    const inserted = await db.insert(s.cardStatements).values(created).onConflictDoNothing().returning();
    return inserted;
  },

  /** Files statements a newer one takes over: paid if nothing is left on them, else carried. */
  async fileStatements(card, txs, statements, today) {
    for (const st of statements) {
      const status = paymentsBetween(card, txs, st.cycleEnd, today) >= billAmount(st) ? 'paid' : 'carried';
      await db.update(s.cardStatements).set({ status, updatedAt: new Date() }).where(eq(s.cardStatements.id, st.id));
    }
  },

  /** Everything about one card: what is owed, this cycle, bills and the open bill. */
  async describeCard(card, today = todayIso()) {
    const txs = await loadCardTransactions(card);
    await this.ensureStatements(card, txs, today);
    const statements = await db.query.cardStatements.findMany({
      where: eq(s.cardStatements.accountId, card.id),
      orderBy: [desc(s.cardStatements.cycleEnd)]
    });
    const pending = isPending(card, txs, statements[0], today) ? statements[0] : null;
    if (pending) Object.assign(pending, draftFigures(card, txs, statements, today));
    let nextBill = null;
    const described = statements.map((st) => {
      const row = describeStatement(card, st, txs, nextBill, today);
      if (isGenerated(st)) nextBill = st;
      return row;
    });

    // Keep the stored status in step with payments
    for (const d of described) {
      if (d.status === 'open' && d.state === 'paid') {
        await db.update(s.cardStatements).set({ status: 'paid', updatedAt: new Date() }).where(eq(s.cardStatements.id, d.id));
        d.status = 'paid';
      }
    }

    const latest = described[0] || null;
    // The bill owed now: the latest one generated, also while a newer draft waits
    const bill = described.find(isGenerated) || null;
    const billLeft = bill ? bill.amount - bill.paid : 0;
    const generatedBill = billLeft > 0
      ? { statementId: bill.id, remaining: billLeft, dueDate: bill.dueDate }
      : null;
    // A cycle runs until its bill is generated
    const cycleStart = pending ? pending.cycleStart : latest ? addDays(latest.cycleEnd, 1) : cardStartDate(card);
    const cycleEnd = pending ? pending.cycleEnd : card.statementDay ? nextStatementOnOrAfter(cycleStart > today ? cycleStart : today, card.statementDay) : null;
    const openBill = latest && latest.remaining > 0 && latest.status !== 'carried'
      ? {
          statementId: latest.id,
          remaining: latest.remaining,
          amount: latest.amount,
          minimumDue: latest.minimumDue,
          cycleEnd: latest.cycleEnd,
          dueDate: latest.dueDate,
          recommendedPayDate: await this.recommendBillPayDate(card.userId, latest.cycleEnd, latest.dueDate, today),
          isDraft: latest.isDraft,
          isOverdue: latest.state === 'overdue'
        }
      : null;
    // Past bills for the pace and the trend; empty cycles (card not in use yet) say nothing
    const history = described
      .filter((d) => d.status !== 'draft' && (d.amount > 0 || d.newSpend > 0))
      .slice(0, 3)
      .map((d) => ({
        amount: d.amount,
        newSpend: d.newSpend,
        cycleDays: d.cycleDays,
        paidInFull: d.paidInFull,
        paidLate: d.paidLate
      }));
    const outstanding = Math.max(0, owedAsOf(card, txs, today));
    const limit = Number(card.creditLimit) || 0;

    return {
      ...serialize(card),
      outstanding,
      unbilledSoFar: pending
        ? Math.max(0, outstanding - (generatedBill?.remaining || 0))
        : latest ? spendSince(card, txs, statements[0], today) : Math.max(0, spendBetween(card, txs, cycleStart, today)),
      creditLimit: limit,
      availableCredit: limit > 0 ? Math.max(0, limit - outstanding) : null,
      utilization: limit > 0 ? Math.round((outstanding / limit) * 1000) / 1000 : null,
      cycleStart,
      cycleEnd,
      cycleDueDate: pending ? pending.dueDate : cycleEnd && card.dueDay ? dueDateFor(cycleEnd, card.dueDay) : null,
      openBill,
      generatedBill,
      history,
      statements: serialize(described)
    };
  },

  async listCards(userId, today = todayIso(), { year = null, month = null } = {}) {
    const cards = await db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.type, 'credit_card'), eq(s.accounts.isArchived, false)),
      orderBy: [asc(s.accounts.createdAt)]
    });
    let targetMonth = null;
    let monthEnd = null;
    if (year && month) {
      const y = Number(year);
      const m = Number(month);
      targetMonth = await withOpenCycle(userId, await findMonth(userId, y, m));
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      monthEnd = targetMonth?.endDate || dateOn(y, m, lastDay);
    }
    const out = [];
    for (const card of cards) {
      if (monthEnd && cardStartDate(card) > monthEnd) {
        const txs = await loadCardTransactions(card);
        const touched = txs.some((t) => (targetMonth && t.monthId === targetMonth.id) || t.date <= monthEnd);
        if (!touched) continue;
      }
      out.push(await this.describeCard(card, today));
    }
    return out;
  },

  /**
   * Billed and unbilled debt of every active card, for net worth.
   * Returns a function: date -> [{ id, billed, unbilled }].
   */
  async loadDebtByDate(userId) {
    const cards = await db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.type, 'credit_card'), eq(s.accounts.isArchived, false))
    });
    const loaded = [];
    for (const card of cards) {
      const txs = await loadCardTransactions(card);
      await this.ensureStatements(card, txs);
      const statements = await db.query.cardStatements.findMany({
        where: eq(s.cardStatements.accountId, card.id),
        orderBy: [desc(s.cardStatements.cycleEnd)]
      });
      loaded.push({ card, txs, statements });
    }
    return (iso) => loaded.map(({ card, txs, statements }) => ({
      id: card.id,
      ...debtAsOf(card, txs, statements, iso),
      // A draft waiting to be generated is the next bill
      nextStatement: isPending(card, txs, statements[0], iso) ? statements[0].cycleEnd : card.statementDay ? nextStatementOnOrAfter(addDays(iso, 1), card.statementDay) : null
    }));
  },

  async getCard(userId, cardId) {
    const card = await loadOwnedCard(userId, cardId);
    return this.describeCard(card);
  },

  async loadOwnedStatement(userId, statementId) {
    if (!statementId || !isValidUuid(String(statementId))) throw new NotFoundError('Statement not found');
    const stmt = await db.query.cardStatements.findFirst({
      where: and(eq(s.cardStatements.id, statementId), eq(s.cardStatements.userId, userId))
    });
    if (!stmt) throw new NotFoundError('Statement not found');
    const card = await loadOwnedCard(userId, stmt.accountId);
    return { stmt, card };
  },

  /**
   * Recommends a payment date between bill generation (`cycleEnd`) and `dueDate`
   * (clamped to >= `today` when possible). Prefers a salary credit date inside
   * that window so cash is highest; otherwise defaults to `dueDate`.
   */
  async recommendBillPayDate(userId, cycleEnd, dueDate, today = todayIso()) {
    if (!dueDate) return cycleEnd || today;
    const windowStart = (cycleEnd && cycleEnd >= today) ? cycleEnd : (today <= dueDate ? today : (cycleEnd || dueDate));
    if (windowStart >= dueDate) return dueDate;

    const months = await db.query.months.findMany({
      where: eq(s.months.userId, userId),
      orderBy: [desc(s.months.year), desc(s.months.month)]
    });
    for (const m of months) {
      const sal = m.salaryCreditedDate || m.incomeCreditDate;
      if (sal && sal >= windowStart && sal <= dueDate) return sal;
    }
    return dueDate;
  },

  /**
   * Confirms a bill, optionally editing it to match the bank's statement,
   * and adds/updates a planned bill-payment transaction on the recommended date
   * between the bill generated date and due date.
   * body: { statementAmount?, minimumDue?, dueDate?, plannedDate?, fromAccountId?, logChargesDifference?, schedulePlanned? }
   * With logChargesDifference, a higher bank amount is logged as a card charge
   * (fees, interest) and a lower one as a card credit (cashback), so the card's
   * ledger matches the bank.
   */
  async confirmStatement(userId, statementId, body = {}) {
    const { stmt, card } = await this.loadOwnedStatement(userId, statementId);
    if (stmt.status === 'carried') {
      throw new ValidationError('This bill was rolled into a newer one');
    }
    // Generating the bill takes in everything on the card so far, also entries after its date
    const today = todayIso();
    const txs = await loadCardTransactions(card);
    const statements = await db.query.cardStatements.findMany({
      where: eq(s.cardStatements.accountId, card.id),
      orderBy: [desc(s.cardStatements.cycleEnd)]
    });
    const older = statements.filter((st) => st.cycleEnd < stmt.cycleEnd);
    if (isPending(card, txs, stmt, today)) Object.assign(stmt, draftFigures(card, txs, [stmt, ...older], today));
    const amount = body.statementAmount === undefined || body.statementAmount === null || body.statementAmount === ''
      ? stmt.computedAmount
      : Math.round(Number(body.statementAmount));
    if (!Number.isFinite(amount) || amount < 0) throw new ValidationError('Bill amount must be zero or more');
    let minimumDue = null;
    if (body.minimumDue !== undefined && body.minimumDue !== null && body.minimumDue !== '') {
      minimumDue = Math.round(Number(body.minimumDue));
      if (!Number.isFinite(minimumDue) || minimumDue < 0 || minimumDue > amount) {
        throw new ValidationError('Minimum due must be between zero and the bill amount');
      }
    }
    const dueDate = body.dueDate || stmt.dueDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate < stmt.cycleEnd) {
      throw new ValidationError('Due date must be on or after the bill date');
    }

    const difference = amount - stmt.computedAmount;
    let adjustment = null;
    if (body.logChargesDifference && difference !== 0) {
      const month = await savepoint(() => resolveCoveringMonth(userId, stmt.cycleEnd)).catch(() => null);
      const [tx] = await db.insert(s.transactions).values({
        userId,
        monthId: month ? month.id : null,
        name: difference > 0 ? `${card.name} charges` : `${card.name} credit`,
        status: 'successful',
        origin: 'spot',
        amount: difference, // positive = charge (owed more), negative = credit
        date: stmt.cycleEnd,
        category: difference > 0 ? 'Card charges' : 'Card credit',
        note: 'Matches the bank statement',
        isIncome: false,
        accountId: card.id
      }).returning();
      adjustment = serialize(tx);
    }

    const [updated] = await db.update(s.cardStatements).set({
      statementAmount: amount,
      computedAmount: adjustment ? amount : stmt.computedAmount,
      newSpend: stmt.newSpend,
      minimumDue,
      dueDate,
      status: 'open',
      confirmedAt: stmt.confirmedAt || new Date(),
      updatedAt: new Date()
    }).where(eq(s.cardStatements.id, stmt.id)).returning();

    // What an earlier bill left unpaid is inside this one now, and so is its planned payment
    await this.fileStatements(card, txs, older.filter((st) => st.status === 'open'), today);
    if (older.length > 0) {
      await db.update(s.transactions).set({ status: 'cancelled', updatedAt: new Date() }).where(and(
        eq(s.transactions.userId, userId),
        inArray(s.transactions.note, older.map((st) => `card_statement:${st.id}`)),
        inArray(s.transactions.status, ['planned', 'scheduled'])
      ));
    }

    const recommendedDate = await this.recommendBillPayDate(userId, stmt.cycleEnd, dueDate);
    let plannedDate = recommendedDate;
    if (body.plannedDate && /^\d{4}-\d{2}-\d{2}$/.test(body.plannedDate)
      && body.plannedDate >= stmt.cycleEnd && body.plannedDate <= dueDate) {
      plannedDate = body.plannedDate;
    }

    let plannedTransaction = null;
    let payFromId = body.fromAccountId || card.payFromAccountId;
    if (payFromId) {
      // Plan the bill only from one of this user's own bank accounts or wallets
      const payer = isValidUuid(String(payFromId))
        ? await db.query.accounts.findFirst({
          where: and(eq(s.accounts.id, String(payFromId)), eq(s.accounts.userId, userId))
        })
        : null;
      if (!payer || payer.type === 'credit_card') {
        if (body.fromAccountId) throw new ValidationError('Pay the bill from one of your bank accounts or wallets');
        payFromId = null;
      }
    }
    // Payments made since the bill date count towards it
    const toPay = Math.max(0, amount - paymentsBetween(card, txs, stmt.cycleEnd, today));
    if (toPay > 0 && payFromId && body.schedulePlanned !== false) {
      const covering = await savepoint(() => resolveCoveringMonth(userId, plannedDate)).catch(() => null);
      const marker = `card_statement:${stmt.id}`;
      const existingPlan = await db.query.transactions.findFirst({
        where: and(
          eq(s.transactions.userId, userId),
          eq(s.transactions.note, marker),
          or(eq(s.transactions.status, 'planned'), eq(s.transactions.status, 'scheduled'))
        )
      });
      const planValues = {
        monthId: covering ? covering.id : null,
        name: `${card.name} bill`,
        status: covering ? 'planned' : 'scheduled',
        origin: 'planned',
        amount: toPay,
        date: plannedDate,
        plannedAmount: toPay,
        plannedDate,
        category: 'Card bill',
        note: marker,
        isIncome: false,
        accountId: payFromId,
        destinationAccountId: card.id,
        updatedAt: new Date()
      };
      if (existingPlan) {
        const [saved] = await db.update(s.transactions)
          .set(planValues)
          .where(eq(s.transactions.id, existingPlan.id))
          .returning();
        plannedTransaction = serialize(saved);
      } else {
        const [created] = await db.insert(s.transactions)
          .values({ userId, ...planValues })
          .returning();
        plannedTransaction = serialize(created);
      }
    }

    return {
      statement: serialize(updated),
      adjustment,
      plannedTransaction,
      recommendedDate,
      card: await this.describeCard(card)
    };
  },

  /** Whether nothing is left to pay on a bill. */
  async isStatementPaid(userId, statementId) {
    const { stmt, card } = await this.loadOwnedStatement(userId, statementId);
    const current = (await this.describeCard(card)).statements.find((st) => st.id === stmt.id);
    return !current || current.remaining <= 0;
  },

  /**
   * Pays a bill: a transfer from a bank account or wallet into the card.
   * body: { amount?, fromAccountId?, date? } (amount defaults to what is left)
   */
  async payStatement(userId, statementId, body = {}) {
    const { stmt, card } = await this.loadOwnedStatement(userId, statementId);
    const before = await this.describeCard(card);
    const current = before.statements.find((st) => st.id === stmt.id);
    const remaining = current ? current.remaining : 0;
    const amount = body.amount === undefined || body.amount === null || body.amount === ''
      ? remaining
      : Math.round(Number(body.amount));
    if (!Number.isFinite(amount) || amount <= 0) throw new ValidationError('Enter an amount to pay');
    if (amount > Math.max(remaining, before.outstanding)) throw new ValidationError('That is more than you owe on this card');

    const fromId = body.fromAccountId || card.payFromAccountId;
    if (!fromId) throw new ValidationError('Choose the account to pay from');
    const from = await db.query.accounts.findFirst({
      where: and(eq(s.accounts.id, fromId), eq(s.accounts.userId, userId))
    });
    if (!from || from.type === 'credit_card') {
      throw new ValidationError('Pay the bill from one of your bank accounts or wallets');
    }

    const result = await TransferService.createTransfer(userId, {
      sourceAccountId: from.id,
      destinationAccountId: card.id,
      amount,
      date: body.date || todayIso(),
      note: `${card.name} bill`
    });

    // The payment covers the planned bill: shrink it, and cancel it once nothing is left
    const plan = await db.query.transactions.findFirst({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.note, `card_statement:${stmt.id}`),
        or(eq(s.transactions.status, 'planned'), eq(s.transactions.status, 'scheduled'))
      )
    });
    if (plan) {
      const left = Math.max(0, (plan.plannedAmount ?? plan.amount) - amount);
      await db.update(s.transactions)
        .set(left > 0
          ? { amount: left, plannedAmount: left, updatedAt: new Date() }
          : { status: 'cancelled', updatedAt: new Date() })
        .where(eq(s.transactions.id, plan.id));
    }
    return { transfer: result.transfer, card: await this.describeCard(card) };
  },

  /**
   * What the simulation needs for each card, plus what a bill due next month is judged
   * against: the next expected income, plans saved for later and what past periods
   * took in and spent.
   */
  async getSimulationContext(userId, month) {
    const empty = { creditCards: [], nextIncome: null };
    if (!userId || !month) return empty;
    try {
      return await savepoint(async () => {
        const monthEnd = month.endDate || dateOn(Number(month.year), Number(month.month), 31);
        const today = todayIso();
        const cutoff = today < monthEnd ? today : monthEnd;

        const [cards, userMonths] = await Promise.all([
          this.listCards(userId, cutoff),
          db.query.months.findMany({ where: eq(s.months.userId, userId) })
        ]);

        const monthIdx = Number(month.year) * 12 + Number(month.month);
        // The cycle in force holds the debt, also when the next one was made ahead of its salary
        const isSuperseded = month.nextSalary === undefined && userMonths.some((m) => {
          if (m.id === month.id) return false;
          const mIdx = Number(m.year) * 12 + Number(m.month);
          const started = Boolean(
            (m.startDate && m.startDate <= today)
            || m.isSalaryCredited
            || (m.year * 12 + m.month) <= (Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)))
          );
          if (!started) return false;
          if (m.startDate && month.startDate) return m.startDate > month.startDate;
          return mIdx > monthIdx;
        });

        const monthStart = month.startDate || dateOn(Number(month.year), Number(month.month), 1);
        const creditCards = [];
        for (const c of cards) {
          const txs = await loadCardTransactions(c);
          if (cardStartDate(c) > monthEnd && !txs.some((t) => t.monthId === month.id || t.date <= monthEnd)) {
            continue;
          }
          // The simulation replays this month's own rows; everything else on the card
          // up to today (earlier months, rows not linked to this month) is the opening.
          const outside = txs.filter((t) => t.monthId !== month.id);
          const paidInCycle = txs
            .filter((t) => isPayment(t, c.id) && (t.monthId === month.id || (!t.monthId && t.date >= monthStart && t.date <= monthEnd)))
            .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);
          creditCards.push({
            id: c.id,
            name: c.name,
            creditLimit: c.creditLimit,
            payFromAccountId: c.payFromAccountId,
            openingOutstanding: isSuperseded ? 0 : Math.max(0, owedAsOf(c, outside, cutoff)),
            paidInCycle,
            superseded: isSuperseded,
            unbilledSoFar: c.unbilledSoFar,
            cycleStart: c.cycleStart,
            cycleEnd: c.cycleEnd,
            cycleDueDate: c.cycleDueDate,
            openBill: isSuperseded ? null : c.openBill,
            generatedBill: isSuperseded ? null : c.generatedBill,
            history: c.history,
            statements: c.statements || []
          });
        }
        const nextIncome = await this.nextIncomeAfter(userId, month);
        // Only the running period says what will pay a bill
        if (creditCards.length === 0 || today < monthStart || today > monthEnd) return { creditCards, nextIncome };
        const order = (m) => Number(m.year) * 12 + Number(m.month);
        const prior = userMonths.filter((m) => order(m) < monthIdx).sort((a, b) => order(b) - order(a)).slice(0, 3);
        const isAhead = and(inArray(s.transactions.status, ['planned', 'scheduled']), gt(s.transactions.date, monthEnd));
        const rows = await db.query.transactions.findMany({
          where: and(
            eq(s.transactions.userId, userId),
            prior.length > 0 ? or(isAhead, inArray(s.transactions.monthId, prior.map((m) => m.id))) : isAhead
          )
        });
        const plannedAhead = rows.filter((t) => ['planned', 'scheduled'].includes(t.status) && t.date > monthEnd);
        const cashPaceHistory = burnRates(prior, rows, cards.map((c) => c.id));
        const pastCycles = listPastCycles(prior, rows, cards.map((c) => c.id));
        return { creditCards, nextIncome, plannedAhead: serialize(plannedAhead), cashPaceHistory, pastCycles };
      });
    } catch (err) {
      console.warn('[Simulation] Could not load credit cards:', safeError(err).message || safeError(err));
      return empty;
    }
  },

  /** Expected income in the month after `month`: the salary template, else this month's income. */
  async nextIncomeAfter(userId, month) {
    const onPayday = (date) => {
      const expected = month.nextSalary?.expectedDate;
      return month.isSalaryCredited && expected > month.endDate ? expected : date;
    };
    const [ny, nm] = shiftMonth(Number(month.year), Number(month.month), 1);
    const template = await db.query.salaryTemplates.findFirst({
      where: and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)),
      orderBy: [desc(s.salaryTemplates.version)]
    });
    if (template && Number(template.amount) > 0) {
      return { amount: Number(template.amount), date: onPayday(dateOn(ny, nm, template.expectedCreditDay || 1)) };
    }
    if (Number(month.incomeAmount) > 0) {
      const day = month.incomeCreditDate ? Number(month.incomeCreditDate.split('-')[2]) || 1 : 1;
      return { amount: Number(month.incomeAmount), date: onPayday(dateOn(ny, nm, day)) };
    }
    return null;
  }
};

// Each of these writes several rows: run each call as one database transaction
// (db/index.js withTransaction), so a failure part-way leaves nothing half-done.
transactional(CardService, [
  'confirmStatement',
  'payStatement'
]);
