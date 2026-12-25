import { eq, ne, and, or, asc, inArray, desc, gte, lte } from 'drizzle-orm';
import { db, transactional, savepoint } from '../db/index.js';
import * as s from '../db/schema.js';
import { recommendPurchaseDate, deriveTransactionState, isPassThrough, getRefundableRemaining } from '@budget/engine';
import { validateUserAccount } from '../services/accountValidation.js';
import { assertEntryDate, assertTransferDate } from './entryDateRules.js';
import { SalaryTemplateService } from '../services/salaryTemplateService.js';
import { serialize } from '../utils/serializer.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { LedgerService } from './ledgerService.js';
import { assertRefundTargetExists, assertEditKeepsRefunds, assertDeleteKeepsRefunds, assertKeepsAccount } from './entryGuards.js';
import { isValidUuid } from '../middleware/auth.js';
import { GoalExecution } from './goalExecution.js';
import { ReportsExecution } from './reportsExecution.js';
import { PersonFundService, resolveCoveringMonth } from './personFundService.js';
import { CardService, todayIso } from './cardService.js';
import { TransferService } from './transferService.js';
import { newRecurringPlan } from './recurringPlans.js';
import { localNow } from '../utils/clock.js';
import { locationFields } from './entryLocation.js';
import { monthAfterSalary, salaryTxCondition } from './monthHelpers.js';
import { grownMinimumBalance } from './minimumBalance.js';
import { loadRecommenderInputs } from './simulationService.js';

/** The goal, transfer and month an entry names must be the user's own. Returns the month, if named. */
async function assertOwnedLinks(userId, { goalId, transferId, monthId }) {
  const owned = async (table, id, label) => {
    if (!id) return null;
    const row = isValidUuid(String(id))
      ? await db.query[table].findFirst({ where: and(eq(s[table].id, id), eq(s[table].userId, userId)) })
      : null;
    if (!row) throw new ValidationError(`${label} is invalid or not owned by user`);
    return row;
  };
  await owned('goals', goalId, 'Linked goal');
  await owned('transfers', transferId, 'Linked transfer');
  return owned('months', monthId, 'Linked month');
}

/** An account id sent in an edit, checked to be the user's own. Empty clears the link. */
async function ownedAccountId(userId, accountId) {
  if (!accountId) return null;
  const account = await validateUserAccount({ userId, accountId });
  if (!account) throw new ValidationError('Linked Account is invalid or not owned by user');
  return account.id;
}

/**
 * The spend a refund is linked to, once checked that the refund fits in what is left of it.
 * Null when the entry isn't a refund or the spend no longer exists.
 */
async function verifyRefundTarget(userId, targetId, amount) {
  if (!targetId || !isValidUuid(String(targetId))) return null;
  const targetTx = await db.query.transactions.findFirst({
    where: and(eq(s.transactions.id, targetId), eq(s.transactions.userId, userId))
  });
  if (!targetTx) return null;
  await assertRefundFits(userId, targetTx, amount);
  return targetTx.id;
}

/**
 * The month an entry moves to when its date changes: the cycle covering the new date, like a
 * new entry. Cycles follow the salary, so the date's calendar month can be a different cycle.
 * Null when no month covers the date, and the entry stays where it is.
 */
async function monthForNewDate(userId, newDate, entry) {
  if (!newDate || newDate === entry.date) return null;
  const settled = entry.status ? entry.status === 'successful' : Boolean(entry.isPaid);
  return resolveCoveringMonth(userId, newDate, { settled, loggedAt: entry.createdAt });
}

/** A new entry whose money has already moved. The salary itself isn't one: it decides the cycle. */
function isSettledEntry({ origin, status, isIncome, category }) {
  if (origin === 'salary' || (isIncome && category === 'Salary')) return false;
  if (origin === 'spot' || origin === 'transfer') return true;
  return status === 'successful' || (!origin && status !== 'planned');
}

/** Goals in priority order (0 = high), oldest first within a priority. */
const byPriority = (goals) => [...goals].sort((a, b) =>
  (Number(a.priority ?? 0) - Number(b.priority ?? 0)) || (new Date(a.createdAt) - new Date(b.createdAt)));

/**
 * Sinking funds a goal must leave room for: every other goal except those behind
 * it in `ordered` (lower priority yields), the same rule the Goals screen uses.
 */
function goalsAhead(allGoals, ordered, index) {
  const self = String(ordered[index].id);
  const behind = new Set(ordered.slice(index + 1).map((g) => String(g.id)));
  return (allGoals || []).filter((g) => String(g.id) !== self && !behind.has(String(g.id)));
}

/** Held & Lent rows always belong to a person; route them through PersonFundService. */
function recordPassThrough(userId, payload) {
  if (!payload.personFundId) {
    throw new ValidationError('Held or lent money needs a person (personFundId)');
  }
  return PersonFundService.addEntry(userId, payload.personFundId, {
    origin: payload.origin,
    amount: payload.amount,
    date: payload.date || payload.plannedDate,
    accountId: payload.accountId,
    note: payload.note,
    name: payload.name,
    status: payload.status,
    allowExceed: payload.allowExceed
  });
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * BudgetExecution Domain Service
 * Consolidates transaction recording, refund verification, and purchase goal evaluation.
 */
/**
 * A spend can be refunded in parts, but the refunds linked to it can never add up
 * to more than was paid (ADR 0062). Checks against what is left after the refunds
 * already linked to the spend, not the spend's original amount.
 * @param {string} userId
 * @param {object} targetTx - the spend being refunded
 * @param {number} refundAmount - the new refund's amount (minor units, negative)
 * @param {string} [excludeId] - the refund being edited, left out of the total
 */
async function assertRefundFits(userId, targetTx, refundAmount, excludeId) {
  const linkedRefunds = await db.query.transactions.findMany({
    where: and(
      eq(s.transactions.refundTargetTransactionId, targetTx.id),
      eq(s.transactions.userId, userId)
    )
  });
  const remaining = getRefundableRemaining(targetTx, linkedRefunds, { excludeId });
  if (Math.abs(Number(refundAmount) || 0) > remaining) {
    throw new ValidationError(
      `Refunds can't add up to more than the spend: only ${(remaining / 100).toFixed(2)} of ${(Math.abs(Number(targetTx.amount) || 0) / 100).toFixed(2)} is left to refund`
    );
  }
}

/** The next date falling on this day of the month, today included; undefined without a day. */
function nextDayOfMonth(day) {
  const wanted = Math.round(Number(day));
  if (!(wanted >= 1 && wanted <= 31)) return undefined;
  const now = localNow();
  for (const add of [0, 1]) {
    const last = new Date(now.getFullYear(), now.getMonth() + add + 1, 0);
    const d = Math.min(wanted, last.getDate());
    if (add || d >= now.getDate()) return `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(d)}`;
  }
  return undefined;
}

export const BudgetExecution = {
  /**
   * Lists transactions for a specific month with status/origin filtering and derived status attribution.
   */
  async listTransactions(userId, year, monthNum, query = {}) {
    const month = await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, year),
        eq(s.months.month, monthNum)
      )
    });

    if (!month) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    const userSettings = await db.query.settings.findFirst({
      where: eq(s.settings.userId, userId)
    });
    const dueWindowDays = userSettings?.dueWindowDays ?? 3;

    const now = localNow();
    const defaultToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const todayStr = query.today && typeof query.today === 'string' ? query.today : defaultToday;

    const conditions = [
      eq(s.transactions.userId, userId),
      eq(s.transactions.monthId, month.id)
    ];

    if (query.origin && query.origin !== 'all') {
      conditions.push(eq(s.transactions.origin, query.origin));
    }

    if (query.accountId && query.accountId !== 'all') {
      conditions.push(
        or(
          eq(s.transactions.accountId, query.accountId),
          eq(s.transactions.destinationAccountId, query.accountId)
        )
      );
    }

    if (query.status && query.status !== 'all' && query.status !== 'due' && query.status !== 'overdue') {
      conditions.push(eq(s.transactions.status, query.status));
    }

    const transactions = await db.query.transactions.findMany({
      where: and(...conditions),
      with: {
        account: true,
        destinationAccount: true
      },
      orderBy: [asc(s.transactions.date), asc(s.transactions.createdAt)]
    });

    const withDerived = transactions.map((tx) => {
      const derivedStatus = deriveTransactionState(tx, todayStr, dueWindowDays);
      return {
        ...tx,
        derivedStatus
      };
    });

    if (query.status === 'due') {
      return serialize(withDerived.filter((t) => t.derivedStatus === 'due'));
    }
    if (query.status === 'overdue') {
      return serialize(withDerived.filter((t) => t.derivedStatus === 'overdue'));
    }

    return serialize(withDerived);
  },

  /**
   * Records a new transaction (spot, planned, or goal), enforces strict refund exclusivity (ADR 0062),
   * assigns recommended date if planned date is omitted, and triggers automatic goal deferral if cashflow is breached.
   */
  async recordTransaction(userId, year, monthNum, payload) {
    const { amount, tag, note, date, plannedDate, origin, status, plannedItemId, refundTargetTransactionId } = payload;
    // Checked up front so a bad place fails before anything is written
    const entryLocation = locationFields(payload);
    if (isPassThrough(origin)) return recordPassThrough(userId, payload);
    await assertRefundTargetExists(userId, payload);

    if (amount === undefined || amount === null || typeof Number(amount) !== 'number') {
      throw new ValidationError('Valid amount is required');
    }

    const viewedMonth = await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, year),
        eq(s.months.month, monthNum)
      )
    });

    if (!viewedMonth) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    if (viewedMonth.isClosed) {
      throw new ValidationError('Cannot create transactions in a closed review period. Review periods are strictly read-only.');
    }

    await assertOwnedLinks(userId, { goalId: payload.goalId, transferId: payload.transferId });

    // Around payday, the salary decides which cycle it belongs to
    const todayDate = localNow();
    const month = await monthAfterSalary(userId, viewedMonth,
      date || plannedDate || `${todayDate.getFullYear()}-${pad(todayDate.getMonth() + 1)}-${pad(todayDate.getDate())}`,
      { settled: isSettledEntry(payload) });
    year = month.year;
    monthNum = month.month;

    const numAmount = Math.round(Number(amount));
    const isCreditOrRefund = numAmount < 0 || Boolean(payload.isCredit) || Boolean(payload.isRefund);

    // Resolve origin and status
    let resolvedOrigin = origin || (status === 'planned' ? 'planned' : 'spot');
    let resolvedStatus = status;
    if (resolvedOrigin === 'spot') {
      resolvedStatus = 'successful';
    } else if (!resolvedStatus) {
      resolvedStatus = 'planned';
    }

    if (resolvedOrigin === 'transfer') {
      resolvedStatus = 'successful';
      const sourceAccId = payload.accountId || payload.sourceAccountId || payload.sourceBankAccountId || payload.sourceWalletId;
      const destAccId = payload.destinationAccountId || payload.destinationBankAccountId || payload.destinationWalletId;

      if (!sourceAccId || !destAccId) {
        throw new ValidationError('Source and destination accounts are required for transfers');
      }
      if (String(sourceAccId) === String(destAccId)) {
        throw new ValidationError('Source and destination accounts must be different');
      }

      const [validSource, validDest] = await Promise.all([
        validateUserAccount({ userId, accountId: sourceAccId }),
        validateUserAccount({ userId, accountId: destAccId })
      ]);
      if (!validSource || !validDest) {
        throw new ValidationError('Source or destination account is invalid or not owned by user');
      }

      let txDate = date || plannedDate;
      assertTransferDate(txDate);
      if (!txDate) {
        const now = localNow();
        txDate = `${year}-${pad(monthNum)}-${pad(Math.min(28, now.getDate()))}`;
      }

      const transferAmount = Math.abs(numAmount);
      const txNote = (note !== undefined && note !== null) ? String(note).trim() : '';
      const txName = payload.name ? String(payload.name).trim() : 'Inter-Account Transfer';

      let linkedTransferId = payload.transferId || null;
      if (!linkedTransferId) {
        const [tr] = await db.insert(s.transfers).values({
          userId,
          monthId: month.id,
          date: txDate,
          amount: transferAmount,
          sourceAccountId: sourceAccId,
          destinationAccountId: destAccId,
          note: txNote
        }).returning();
        linkedTransferId = tr.id;
      }

      const [transaction] = await db.insert(s.transactions).values({
        userId,
        monthId: month.id,
        name: txName,
        status: 'successful',
        origin: 'transfer',
        date: txDate,
        amount: transferAmount,
        category: 'Transfer',
        note: txNote,
        accountId: sourceAccId,
        destinationAccountId: destAccId,
        transferId: linkedTransferId,
        isIncome: false
      }).returning();

      return serialize(transaction);
    }

    assertEntryDate({ status: resolvedStatus, date: date || plannedDate });
    let txDate = date || plannedDate;
    // A monthly plan keeps its day; undated, it starts on that day's next date after today
    const now0 = localNow();
    const recurring = resolvedOrigin === 'planned' || resolvedOrigin === 'goal'
      ? newRecurringPlan(payload, { todayIso: `${now0.getFullYear()}-${pad(now0.getMonth() + 1)}-${pad(now0.getDate())}`, month })
      : null;
    const heldForLaterCycle = Boolean(recurring && resolvedStatus === 'planned' && !txDate && recurring.held);
    if (recurring && resolvedStatus === 'planned' && !txDate) txDate = recurring.date;
    if (!txDate) {
      if (resolvedStatus === 'planned') {
        // Automatic algorithm recommendation for undated planned transaction
        try {
          const rec = await savepoint(() => this.recommendGoalDate(userId, year, monthNum, Math.abs(numAmount)));
          if (rec?.recommendedDate) {
            txDate = rec.recommendedDate;
          }
        } catch {
          // fallback
        }
      }
      if (!txDate) {
        const now = localNow();
        txDate = `${year}-${pad(monthNum)}-${pad(Math.min(28, now.getDate()))}`;
      }
    }

    let finalPlannedDate = null;
    let finalPlannedAmount = null;
    if (resolvedStatus === 'planned' || resolvedOrigin === 'planned' || resolvedOrigin === 'goal') {
      finalPlannedDate = payload.plannedDate || txDate;
      finalPlannedAmount = payload.plannedAmount !== undefined ? Math.round(Number(payload.plannedAmount)) : Math.abs(numAmount);
    }

    // Refunds can only be mapped to an existing spent transaction
    if (plannedItemId && isCreditOrRefund) {
      throw new ValidationError('Refunds can only be mapped to existing spent transactions');
    }

    let verifiedRefundTargetId = null;
    if (refundTargetTransactionId && isCreditOrRefund) {
      verifiedRefundTargetId = await verifyRefundTarget(userId, refundTargetTransactionId, numAmount);
    }

    const incomingCategory = (payload.category || tag || 'Other').trim();
    const validCategory = incomingCategory.length > 0 ? incomingCategory : 'Other';
    const txName = payload.name ? String(payload.name).trim() : (payload.description ? String(payload.description).trim() : (note ? String(note).trim() : validCategory));
    const txNote = (note !== undefined && note !== null) ? String(note).trim() : '';

    if (payload.accountType === 'unassigned') {
      throw new ValidationError('Account linking is required');
    }

    let resolvedAccountId = payload.accountId || payload.bankAccountId || payload.walletId;

    if (!resolvedAccountId) {
      let primaryAccount = await db.query.accounts.findFirst({
        where: and(
          eq(s.accounts.userId, userId),
          eq(s.accounts.isPrimary, true),
          eq(s.accounts.isArchived, false)
        )
      });

      if (!primaryAccount) {
        primaryAccount = await db.query.accounts.findFirst({
          where: and(
            eq(s.accounts.userId, userId),
            eq(s.accounts.isArchived, false)
          ),
          orderBy: [asc(s.accounts.createdAt)]
        });
      }

      if (!primaryAccount) {
        const [createdAccount] = await db.insert(s.accounts).values({
          userId,
          name: 'Primary Account',
          type: 'bank',
          subtype: 'checking',
          institution: 'Default Bank',
          isPrimary: true,
          openingBalance: month.openingBalance || 0
        }).returning();
        primaryAccount = createdAccount;
      }

      resolvedAccountId = primaryAccount.id;
    }

    const validAccount = await validateUserAccount({ userId, accountId: resolvedAccountId });
    if (!validAccount) {
      throw new ValidationError('Linked Account is invalid or not owned by user');
    }

    const [transaction] = await db.insert(s.transactions).values({
      userId,
      // held: its month does not exist yet; the cycle holding its date takes it when it starts
      monthId: heldForLaterCycle ? null : month.id,
      name: txName,
      status: heldForLaterCycle ? 'scheduled' : resolvedStatus,
      origin: resolvedOrigin,
      date: txDate,
      amount: numAmount,
      plannedAmount: finalPlannedAmount,
      plannedDate: finalPlannedDate,
      category: validCategory,
      note: txNote,
      ...entryLocation,
      goalId: payload.goalId || null,
      recurrence: recurring?.recurrence || null,
      recurrenceDay: recurring?.recurrenceDay || null,
      seriesId: recurring?.seriesId || null,
      // Fixed or Variable is a choice for monthly plans only (ADR 0085)
      isFixed: recurring && typeof payload.isFixed === 'boolean' ? payload.isFixed : true,
      plannedItemId: null,
      refundTargetTransactionId: verifiedRefundTargetId,
      accountId: resolvedAccountId,
      isIncome: Boolean(payload.isIncome),
      transferId: payload.transferId || null
    }).returning();

    // If goal-origin, mark goal scheduled
    if (payload.goalId && resolvedOrigin === 'goal') {
      await db.update(s.goals).set({
        status: 'scheduled',
        updatedAt: new Date()
      }).where(and(eq(s.goals.id, payload.goalId), eq(s.goals.userId, userId)));
    }

    if (transaction.status === 'successful') {
      try {
        await LedgerService.applyTransactionBalance(transaction, 1);
      } catch (balErr) {
        console.error('Failed to update materialized account balance:', balErr);
      }
    }

    // Auto goal deferral if spending committed
    if (resolvedStatus === 'successful' && transaction.amount > 0 && !transaction.isIncome) {
      await this._reEvaluateAndDeferGoals(userId, month);
    } else if (resolvedStatus === 'successful' && (transaction.isIncome || transaction.amount < 0)) {
      await this._reEvaluateAndReviveGoals(userId, month);
    }

    return serialize(transaction);
  },

  /**
   * Transitions a planned transaction to successful (Mark as Paid).
   * Confirms actual amount and actual date while preserving planned values.
   * If linked to a goal, automatically marks the goal achieved.
   * Resiliently resolves both s.transactions and bridged items from s.items.
   */
  async markTransactionPaid(userId, txId, payload = {}) {
    if (!txId || !isValidUuid(txId)) {
      throw new NotFoundError('Transaction not found');
    }

    // 1. First, search in s.transactions (by id, legacyItemId, or plannedItemId)
    let tx = await db.query.transactions.findFirst({
      where: and(
        or(
          eq(s.transactions.id, txId),
          eq(s.transactions.legacyItemId, txId),
          eq(s.transactions.plannedItemId, txId)
        ),
        eq(s.transactions.userId, userId)
      )
    });

    let rawAmt = payload.amount !== undefined ? payload.amount : payload.actualAmount;
    let rawDate = payload.date || payload.actualDate;
    if (rawDate) assertEntryDate({ status: 'successful', date: rawDate });
    let requestedAccountId = payload.accountId;

    // Helper: resolve default primary account if accountId is empty/null
    const resolveValidAccountId = async (candidateId) => {
      let resolvedId = candidateId;
      if (typeof resolvedId === 'object' && resolvedId !== null) {
        resolvedId = resolvedId.id || resolvedId._id || null;
      }
      if (typeof resolvedId === 'string') {
        resolvedId = resolvedId.trim();
      }
      if (!resolvedId) {
        const primaryAcc = await db.query.accounts.findFirst({
          where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)),
          orderBy: [desc(s.accounts.isPrimary), asc(s.accounts.createdAt)]
        });
        return primaryAcc?.id || null;
      }
      const valid = await validateUserAccount({ userId, accountId: resolvedId });
      if (!valid) throw new ValidationError('Specified account is invalid');
      return resolvedId;
    };

    if (!tx) {
      // 2. Check if txId references an item in s.items (bridged planned budget item)
      const item = await db.query.items.findFirst({
        where: and(eq(s.items.id, txId), eq(s.items.userId, userId))
      });

      if (!item) {
        throw new NotFoundError('Transaction not found');
      }

      if (item.monthId) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) });
        if (month && month.isClosed) {
          throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
        }
      }

      const actualAmount = rawAmt !== undefined ? Math.round(Number(rawAmt)) : item.amount;
      const actualDate = rawDate ? String(rawDate).trim() : item.date;
      const finalAccountId = await resolveValidAccountId(requestedAccountId || item.accountId);

      const [insertedTx] = await db.insert(s.transactions).values({
        userId,
        monthId: item.monthId,
        name: item.name,
        status: 'successful',
        origin: 'planned',
        date: actualDate,
        amount: actualAmount,
        plannedAmount: item.amount,
        plannedDate: item.date,
        category: item.category || 'General',
        note: '',
        goalId: null,
        recurrence: null,
        plannedItemId: item.id,
        legacyItemId: item.id,
        accountId: finalAccountId,
        isIncome: Boolean(item.isIncome)
      }).returning();

      // Mark the item as paid in s.items
      await db.update(s.items).set({
        isPaid: true,
        updatedAt: new Date()
      }).where(eq(s.items.id, item.id));

      try {
        await LedgerService.applyTransactionBalance(insertedTx, 1);
      } catch (balErr) {
        console.error('Failed to update materialized account balance:', balErr);
      }

      const month = item.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) }) : null;
      if (month && insertedTx.amount > 0 && !insertedTx.isIncome) {
        await this._reEvaluateAndDeferGoals(userId, month);
      }

      return serialize(insertedTx);
    }

    // Found existing transaction record
    if (tx.monthId) {
      const month = await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) });
      if (month && month.isClosed) {
        throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
      }
    }

    if (tx.status !== 'planned') {
      throw new ValidationError(`Only planned transactions can be marked as paid. Current status: ${tx.status}`);
    }

    const actualAmount = rawAmt !== undefined ? Math.round(Number(rawAmt)) : (tx.plannedAmount || tx.amount);
    const actualDate = rawDate ? String(rawDate).trim() : (tx.plannedDate || tx.date);
    const finalAccountId = await resolveValidAccountId(requestedAccountId || tx.accountId);

    if (tx.destinationAccountId) {
      return this._settlePlannedTransfer(userId, tx, { amount: actualAmount, date: rawDate, fromAccountId: finalAccountId });
    }

    // Confirming a planned salary logs it, so the minimum balance grows as for any other (ADR 0084)
    if (tx.isIncome && tx.origin === 'salary' && tx.monthId) {
      const paidMonth = await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) });
      if (paidMonth && !paidMonth.isSalaryCredited) {
        await db.update(s.months)
          .set({ safetyFloor: await grownMinimumBalance(userId, paidMonth) })
          .where(eq(s.months.id, paidMonth.id));
      }
    }

    const [updatedTx] = await db.update(s.transactions).set({
      status: 'successful',
      amount: actualAmount,
      date: actualDate,
      // Kept so undoPayment can bring the plan back as it was
      plannedAmount: tx.plannedAmount ?? tx.amount,
      plannedDate: tx.plannedDate ?? tx.date,
      accountId: finalAccountId,
      updatedAt: new Date()
    }).where(eq(s.transactions.id, tx.id)).returning();

    // Also mark linked item in s.items as paid if exists
    const linkedItemId = tx.plannedItemId || tx.legacyItemId;
    if (linkedItemId && isValidUuid(linkedItemId)) {
      await db.update(s.items).set({
        isPaid: true,
        updatedAt: new Date()
      }).where(and(eq(s.items.id, linkedItemId), eq(s.items.userId, userId)));
    }

    if (tx.goalId) {
      await db.update(s.goals).set({
        status: 'achieved',
        updatedAt: new Date()
      }).where(and(eq(s.goals.id, tx.goalId), eq(s.goals.userId, userId)));
    }

    try {
      await LedgerService.applyTransactionBalance(updatedTx, 1);
    } catch (balErr) {
      console.error('Failed to update materialized account balance:', balErr);
    }

    let advancedMonth = null;
    // When a salary transaction is settled, advance the cycle and snapshot closed period
    if ((updatedTx.origin === 'salary' || updatedTx.category === 'Salary') && updatedTx.isIncome) {
      const advanceRes = await SalaryTemplateService.onSalaryCredited(userId, updatedTx, actualDate);
      if (advanceRes?.nextMonth) {
        advancedMonth = advanceRes.nextMonth;
      }
    }

    const month = await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) });
    if (month && updatedTx.amount > 0 && !updatedTx.isIncome) {
      await this._reEvaluateAndDeferGoals(userId, month);
    }

    const resObj = serialize(updatedTx);
    if (advancedMonth) {
      resObj.advancedMonth = serialize(advancedMonth);
    }
    return resObj;
  },

  /**
   * Marks a bill as paid and, when `remainder` is sent, keeps what is still owed as a
   * planned bill. Both are saved together: as two calls, a failed second one lost the rest.
   */
  async payWithRemainder(userId, txId, { remainder, ...payment } = {}) {
    const paid = await this.markTransactionPaid(userId, txId, payment);
    // A card bill is settled as a transfer, which already keeps its own rest planned
    if (!remainder || paid.origin === 'transfer') return paid;

    const amount = Math.round(Number(remainder.amount));
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new ValidationError('The amount still owed must be more than zero');
    const rest = {
      name: String(remainder.name || `${paid.name} (remainder)`).trim(),
      amount,
      date: remainder.date || paid.plannedDate || paid.date,
      category: remainder.category || paid.category,
      accountId: remainder.accountId || paid.accountId,
      origin: 'planned',
      status: 'planned',
      isIncome: Boolean(paid.isIncome)
    };
    const month = paid.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, paid.monthId) }) : null;
    const kept = month
      ? await this.recordTransaction(userId, month.year, month.month, rest)
      : await this.recordGlobalTransaction(userId, rest);
    return { ...paid, remainder: kept?.transaction || kept };
  },

  /**
   * Settles a planned payment into another account, such as a card bill. The money has to
   * arrive there too: recorded as a plain spend, the bank went down but the card still
   * owed the full bill. A part payment keeps the rest planned.
   */
  async _settlePlannedTransfer(userId, tx, { amount, date, fromAccountId }) {
    const today = todayIso();
    const plannedFor = tx.plannedDate || tx.date;
    const payment = {
      amount,
      // Paid now, not on a due date still ahead
      date: date ? String(date).trim() : (plannedFor < today ? plannedFor : today),
      fromAccountId: String(fromAccountId) === String(tx.destinationAccountId) ? tx.accountId : fromAccountId
    };

    const statementId = String(tx.note || '').startsWith('card_statement:') ? tx.note.slice('card_statement:'.length) : null;
    const statement = statementId && isValidUuid(statementId)
      ? await db.query.cardStatements.findFirst({ where: and(eq(s.cardStatements.id, statementId), eq(s.cardStatements.userId, userId)) })
      : null;

    let transferId;
    if (statement) {
      ({ transfer: { id: transferId } } = await CardService.payStatement(userId, statement.id, payment));
    } else {
      ({ transfer: { id: transferId } } = await TransferService.createTransfer(userId, {
        sourceAccountId: payment.fromAccountId,
        destinationAccountId: tx.destinationAccountId,
        amount: payment.amount,
        date: payment.date,
        note: tx.name
      }));
      const left = Math.max(0, (tx.plannedAmount ?? tx.amount) - payment.amount);
      await db.update(s.transactions)
        .set(left > 0
          ? { amount: left, plannedAmount: left, updatedAt: new Date() }
          : { status: 'cancelled', updatedAt: new Date() })
        .where(eq(s.transactions.id, tx.id));
    }

    const paid = await db.query.transactions.findFirst({
      where: and(eq(s.transactions.userId, userId), eq(s.transactions.transferId, transferId))
    });
    return serialize({ ...paid, isPaid: true });
  },

  /**
   * Cancels a planned transaction. Excluded from Planned view.
   * If linked to a goal, prompts destination status ('return_to_logged' vs 'dropped').
   * Resiliently handles both s.transactions and bridged items from s.items.
   */
  async cancelTransaction(userId, txId, payload = {}) {
    if (!txId || !isValidUuid(txId)) {
      throw new NotFoundError('Transaction not found');
    }

    let tx = await db.query.transactions.findFirst({
      where: and(
        or(
          eq(s.transactions.id, txId),
          eq(s.transactions.legacyItemId, txId),
          eq(s.transactions.plannedItemId, txId)
        ),
        eq(s.transactions.userId, userId)
      )
    });

    if (!tx) {
      // Check s.items
      const item = await db.query.items.findFirst({
        where: and(eq(s.items.id, txId), eq(s.items.userId, userId))
      });

      if (!item) {
        throw new NotFoundError('Transaction not found');
      }

      if (item.monthId) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) });
        if (month && month.isClosed) {
          throw new ValidationError('Cannot cancel transactions in a closed review period. Review periods are strictly read-only.');
        }
      }

      await db.delete(s.items).where(eq(s.items.id, item.id));
      return serialize({ id: item.id, status: 'cancelled', message: 'Planned item cancelled successfully' });
    }

    if (tx.monthId) {
      const month = await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) });
      if (month && month.isClosed) {
        throw new ValidationError('Cannot cancel transactions in a closed review period. Review periods are strictly read-only.');
      }
    }

    if (tx.status !== 'planned') {
      throw new ValidationError(`Only planned transactions can be cancelled. Current status: ${tx.status}`);
    }

    const [updatedTx] = await db.update(s.transactions).set({
      status: 'cancelled',
      updatedAt: new Date()
    }).where(eq(s.transactions.id, tx.id)).returning();

    const linkedItemId = tx.plannedItemId || tx.legacyItemId;
    if (linkedItemId && isValidUuid(linkedItemId)) {
      await db.delete(s.items).where(and(eq(s.items.id, linkedItemId), eq(s.items.userId, userId)));
    }

    if (tx.goalId) {
      const destinationGoalStatus = payload.goalAction === 'dropped' ? 'dropped' : 'logged';
      await db.update(s.goals).set({
        status: destinationGoalStatus,
        updatedAt: new Date()
      }).where(and(eq(s.goals.id, tx.goalId), eq(s.goals.userId, userId)));
    }

    return serialize(updatedTx);
  },

  /**
   * Takes back a cancellation: the entry is a plan again, and a goal it paid for is scheduled again.
   */
  async undoCancel(userId, txId) {
    if (!txId || !isValidUuid(txId)) {
      throw new NotFoundError('Transaction not found');
    }
    const tx = await db.query.transactions.findFirst({
      where: and(eq(s.transactions.id, txId), eq(s.transactions.userId, userId))
    });
    if (!tx) throw new NotFoundError('Transaction not found');

    const month = tx.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) }) : null;
    if (month?.isClosed) {
      throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
    }
    if (tx.status !== 'cancelled') {
      throw new ValidationError('This entry is not a cancelled plan.');
    }
    // A card bill's plan is also cancelled when the bill is paid: that one is settled, not called off
    const statementId = String(tx.note || '').startsWith('card_statement:') ? tx.note.slice('card_statement:'.length) : null;
    if (statementId && isValidUuid(statementId)) {
      if (await CardService.isStatementPaid(userId, statementId)) throw new ValidationError('This card bill is already paid.');
    }
    if (tx.goalId) {
      const other = await db.query.transactions.findFirst({
        where: and(
          eq(s.transactions.userId, userId),
          eq(s.transactions.goalId, tx.goalId),
          inArray(s.transactions.status, ['planned', 'scheduled', 'successful'])
        )
      });
      if (other) throw new ValidationError('This goal has been planned again since.');
      await db.update(s.goals).set({ status: 'scheduled', updatedAt: new Date() })
        .where(and(eq(s.goals.id, tx.goalId), eq(s.goals.userId, userId)));
    }

    const [plan] = await db.update(s.transactions).set({ status: 'planned', updatedAt: new Date() })
      .where(eq(s.transactions.id, tx.id)).returning();
    return serialize(plan);
  },

  /**
   * Takes back a "mark as paid": the entry is a plan again, with its planned amount and
   * date. payload.accountId puts it back on the account it was planned on.
   */
  async undoPayment(userId, txId, payload = {}) {
    if (!txId || !isValidUuid(txId)) {
      throw new NotFoundError('Transaction not found');
    }
    const tx = await db.query.transactions.findFirst({
      where: and(
        or(
          eq(s.transactions.id, txId),
          eq(s.transactions.legacyItemId, txId),
          eq(s.transactions.plannedItemId, txId)
        ),
        eq(s.transactions.userId, userId)
      )
    });
    if (!tx) throw new NotFoundError('Transaction not found');

    const month = tx.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) }) : null;
    if (month?.isClosed) {
      throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
    }
    if (tx.status !== 'successful' || tx.plannedAmount === null) {
      throw new ValidationError('This entry is not a planned payment that was marked as paid.');
    }
    // A salary can have opened a new cycle, and a transfer has a second side
    if (tx.origin === 'salary' || (tx.category === 'Salary' && tx.isIncome) || tx.origin === 'transfer' || tx.transferId) {
      throw new ValidationError('This payment can\'t be undone here. Edit or delete the entry instead.');
    }
    const refund = await db.query.transactions.findFirst({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.refundTargetTransactionId, tx.id),
        eq(s.transactions.status, 'successful')
      )
    });
    if (refund) throw new ValidationError('This payment has a refund. Delete the refund first.');

    let accountId = tx.accountId;
    if (payload.accountId) {
      if (!await validateUserAccount({ userId, accountId: payload.accountId })) {
        throw new ValidationError('Specified account is invalid');
      }
      accountId = payload.accountId;
    }

    const [plan] = await db.update(s.transactions).set({
      status: 'planned',
      amount: tx.plannedAmount,
      date: tx.plannedDate ?? tx.date,
      accountId,
      updatedAt: new Date()
    }).where(eq(s.transactions.id, tx.id)).returning();

    const linkedItemId = tx.plannedItemId || tx.legacyItemId;
    if (linkedItemId && isValidUuid(linkedItemId)) {
      await db.update(s.items).set({ isPaid: false, updatedAt: new Date() })
        .where(and(eq(s.items.id, linkedItemId), eq(s.items.userId, userId)));
    }
    if (tx.goalId) {
      await db.update(s.goals).set({ status: 'scheduled', updatedAt: new Date() })
        .where(and(eq(s.goals.id, tx.goalId), eq(s.goals.userId, userId)));
    }
    if (tx.personFundId) await PersonFundService.refreshStatus(tx.personFundId);
    if (month) await this._reEvaluateAndReviveGoals(userId, month);

    return serialize(plan);
  },

  /**
   * Updates an existing transaction or planned item polymorphically, safely rebalancing
   * ledger account balances, cascading dual-table updates, and handling recurrence scopes.
   */
  async updateTransaction(userId, txId, payload = {}) {
    if (!txId) {
      throw new NotFoundError('Transaction not found');
    }

    // 1. Search in s.transactions
    const tx = await db.query.transactions.findFirst({
      where: and(
        or(
          eq(s.transactions.id, txId),
          eq(s.transactions.legacyItemId, txId),
          eq(s.transactions.plannedItemId, txId)
        ),
        eq(s.transactions.userId, userId)
      )
    });

    if (tx) {
      if (tx.monthId) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, tx.monthId) });
        if (month && month.isClosed) {
          throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
        }
      }

      assertKeepsAccount(tx, payload);
      await assertEditKeepsRefunds(userId, tx, payload);

      const updates = { updatedAt: new Date() };
      // A linked refund's new amount must still fit in what is left of its spend
      if (payload.amount !== undefined && tx.refundTargetTransactionId) {
        const targetTx = await db.query.transactions.findFirst({
          where: and(eq(s.transactions.id, tx.refundTargetTransactionId), eq(s.transactions.userId, userId))
        });
        if (targetTx) await assertRefundFits(userId, targetTx, Math.round(Number(payload.amount)), tx.id);
      }
      const effectiveName = payload.name !== undefined ? payload.name : payload.title;
      if (effectiveName !== undefined) updates.name = String(effectiveName).trim();
      if (payload.amount !== undefined) updates.amount = Math.round(Number(payload.amount));
      if (payload.date) {
        updates.date = String(payload.date).trim();
        // A salary stays with the cycle it pays, even when it lands a few days before it
        const targetMonth = tx.origin === 'salary' ? null : await monthForNewDate(userId, updates.date, tx);
        if (targetMonth) {
          updates.monthId = targetMonth.id;
          // A first occurrence held for a later cycle, now dated in one that exists
          if (tx.status === 'scheduled') updates.status = 'planned';
        }
      }
      if (payload.plannedAmount !== undefined) updates.plannedAmount = Math.round(Number(payload.plannedAmount));
      if (payload.plannedDate !== undefined) updates.plannedDate = payload.plannedDate;
      if (payload.category) updates.category = String(payload.category).trim();
      if (payload.note !== undefined) updates.note = String(payload.note).trim();
      Object.assign(updates, locationFields(payload));
      if (payload.accountId !== undefined) updates.accountId = await ownedAccountId(userId, payload.accountId);
      if (payload.destinationAccountId !== undefined) updates.destinationAccountId = await ownedAccountId(userId, payload.destinationAccountId);
      if (payload.isIncome !== undefined) updates.isIncome = Boolean(payload.isIncome);
      if (payload.recurrence !== undefined) updates.recurrence = payload.recurrence;
      if (payload.type === 'recurring' || payload.type === 'one-time') updates.recurrence = payload.type === 'recurring' ? 'monthly' : null;
      if (payload.dayOfMonth) updates.recurrenceDay = Math.min(31, Math.max(1, Number(payload.dayOfMonth) || 1));
      const recurs = updates.recurrence !== undefined ? updates.recurrence : tx.recurrence;
      if (!recurs) updates.isFixed = true; // Fixed or Variable is a choice for monthly plans only (ADR 0085)
      else if (typeof payload.isFixed === 'boolean') updates.isFixed = payload.isFixed;
      if (payload.isPaid !== undefined) {
        updates.status = payload.isPaid ? 'successful' : 'planned';
      }
      if (payload.status !== undefined) {
        updates.status = payload.status;
      }

      // Plan and "Mark as paid" read a planned entry's plannedAmount, so it follows an edited amount.
      // Once paid it stays, to compare with what was really paid.
      if (updates.amount !== undefined && updates.plannedAmount === undefined
        && ['planned', 'scheduled'].includes(tx.status) && (updates.status || tx.status) !== 'successful') {
        updates.plannedAmount = updates.amount;
      }

      // Only a date that changes is checked: an overdue plan can still be edited
      if (tx.origin !== 'transfer' && !isPassThrough(tx.origin) && updates.date && updates.date !== tx.date) {
        assertEntryDate({ status: updates.status || tx.status, date: updates.date });
      }

      // Ticking a card bill as paid moves the money into the card, like "Mark as paid"
      if (tx.status === 'planned' && updates.status === 'successful' && tx.destinationAccountId && tx.origin !== 'transfer') {
        return this._settlePlannedTransfer(userId, tx, {
          amount: updates.amount ?? tx.plannedAmount ?? tx.amount,
          date: updates.date !== tx.date ? updates.date : undefined,
          fromAccountId: updates.accountId || tx.accountId
        });
      }

      const [updated] = await db.update(s.transactions)
        .set(updates)
        .where(eq(s.transactions.id, tx.id))
        .returning();

      // Synchronize ledger account balance if this transaction is settled
      try {
        await LedgerService.handleTransactionUpdateBalance(tx, updated);
      } catch (balErr) {
        console.error('Failed to update materialized account balance:', balErr);
      }

      // If linked to a transfer, update the transfer record
      if (tx.transferId) {
        await db.update(s.transfers).set({
          monthId: updates.monthId || tx.monthId,
          sourceAccountId: updates.accountId || tx.accountId,
          destinationAccountId: updates.destinationAccountId || tx.destinationAccountId,
          amount: updates.amount !== undefined ? updates.amount : tx.amount,
          date: updates.date || tx.date,
          note: updates.note !== undefined ? updates.note : tx.note,
          updatedAt: new Date()
        }).where(and(eq(s.transfers.id, tx.transferId), eq(s.transfers.userId, userId)));
      }

      // If linked to an item in items table, synchronize it
      const linkedItemId = tx.plannedItemId || tx.legacyItemId;
      if (linkedItemId) {
        await db.update(s.items).set({
          name: updates.name !== undefined ? updates.name : tx.name,
          amount: updates.amount !== undefined ? updates.amount : tx.amount,
          date: updates.date || tx.date,
          monthId: updates.monthId || tx.monthId,
          category: updates.category || tx.category,
          accountId: updates.accountId !== undefined ? updates.accountId : tx.accountId,
          updatedAt: new Date()
        }).where(and(eq(s.items.id, linkedItemId), eq(s.items.userId, userId)));
      }

      // Recurrence cascade if requested
      if (payload.cascadeScope === 'all_future') {
        const effectiveDate = updates.date || tx.date;
        const targetName = updates.name || tx.name;
        if (targetName && effectiveDate) {
          await db.update(s.items).set({
            amount: updates.amount !== undefined ? updates.amount : tx.amount,
            category: updates.category || tx.category,
            accountId: updates.accountId !== undefined ? updates.accountId : tx.accountId,
            updatedAt: new Date()
          }).where(
            and(
              eq(s.items.userId, userId),
              eq(s.items.name, targetName),
              gte(s.items.date, effectiveDate)
            )
          );
        }
      }

      // Salary Template sync if user checked "Update standard monthly salary"
      if (payload.updateSalaryTemplate && (tx.origin === 'salary' || tx.category === 'Salary') && updates.amount) {
        await db.update(s.salaryTemplates).set({
          amount: updates.amount,
          updatedAt: new Date()
        }).where(and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)));
        await db.update(s.settings).set({ defaultIncomeAmount: updates.amount, updatedAt: new Date() }).where(eq(s.settings.userId, userId));
      }

      // Editing a held/lent entry can settle or reopen that person
      if (tx.personFundId) {
        await PersonFundService.refreshStatus(tx.personFundId);
      }

      const month = updated.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, updated.monthId) }) : null;
      if (month) {
        if (updated.isIncome || (tx.amount > updated.amount)) {
          await this._reEvaluateAndReviveGoals(userId, month);
        } else if (!updated.isIncome && updated.amount > tx.amount) {
          await this._reEvaluateAndDeferGoals(userId, month);
        }
      }

      return serialize({
        ...updated,
        isPaid: updated.status === 'successful'
      });
    }

    // 2. Fallback: check if txId exists in s.items
    const item = await db.query.items.findFirst({
      where: and(eq(s.items.id, txId), eq(s.items.userId, userId))
    });

    if (!item) {
      throw new NotFoundError('Transaction not found');
    }

    if (item.monthId) {
      const month = await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) });
      if (month && month.isClosed) {
        throw new ValidationError('Cannot modify transactions in a closed review period. Review periods are strictly read-only.');
      }
    }

    const itemUpdates = { updatedAt: new Date() };
    const effectiveName = payload.name !== undefined ? payload.name : payload.title;
    if (effectiveName !== undefined) itemUpdates.name = String(effectiveName).trim();
    if (payload.amount !== undefined) itemUpdates.amount = Math.round(Number(payload.amount));
    if (payload.date) {
      itemUpdates.date = String(payload.date).trim();
      const targetMonth = await monthForNewDate(userId, itemUpdates.date, item);
      if (targetMonth) itemUpdates.monthId = targetMonth.id;
    }
    if (payload.category) itemUpdates.category = String(payload.category).trim();
    if (payload.accountId !== undefined) itemUpdates.accountId = await ownedAccountId(userId, payload.accountId);
    if (payload.isIncome !== undefined) itemUpdates.isIncome = Boolean(payload.isIncome);
    if (payload.type !== undefined) itemUpdates.type = payload.type;
    if (payload.isPaid !== undefined) itemUpdates.isPaid = Boolean(payload.isPaid);
    if (payload.status !== undefined) itemUpdates.isPaid = payload.status === 'successful';

    const [updatedItem] = await db.update(s.items)
      .set(itemUpdates)
      .where(eq(s.items.id, item.id))
      .returning();

    // If linked transactions exist, synchronize them and rebalance
    const linkedTxs = await db.query.transactions.findMany({
      where: and(
        eq(s.transactions.userId, userId),
        or(
          eq(s.transactions.id, item.id),
          eq(s.transactions.plannedItemId, item.id),
          eq(s.transactions.legacyItemId, item.id)
        )
      )
    });

    for (const ltx of linkedTxs) {
      const [uTx] = await db.update(s.transactions).set({
        name: updatedItem.name,
        amount: updatedItem.amount,
        ...(ltx.status === 'planned' ? { plannedAmount: updatedItem.amount } : {}),
        date: updatedItem.date,
        monthId: updatedItem.monthId,
        category: updatedItem.category,
        accountId: updatedItem.accountId,
        updatedAt: new Date()
      }).where(eq(s.transactions.id, ltx.id)).returning();

      await LedgerService.handleTransactionUpdateBalance(ltx, uTx);
    }

    if (payload.cascadeScope === 'all_future') {
      const effectiveDate = updatedItem.date || item.date;
      const targetName = updatedItem.name || item.name;
      if (targetName && effectiveDate) {
        await db.update(s.items).set({
          amount: updatedItem.amount,
          category: updatedItem.category,
          accountId: updatedItem.accountId,
          updatedAt: new Date()
        }).where(
          and(
            eq(s.items.userId, userId),
            eq(s.items.name, targetName),
            gte(s.items.date, effectiveDate)
          )
        );
      }
    }

    const month = updatedItem.monthId ? await db.query.months.findFirst({ where: eq(s.months.id, updatedItem.monthId) }) : null;
    if (month && !updatedItem.isIncome && updatedItem.amount > item.amount) {
      await this._reEvaluateAndDeferGoals(userId, month);
    }

    return serialize({
      ...updatedItem,
      isPaid: updatedItem.isPaid !== undefined ? updatedItem.isPaid : (updatedItem.status === 'successful')
    });
  },

  /**
   * Internal routine for Automatic Goal Deferral Migration (ADR 0061).
   */
  async _reEvaluateAndDeferGoals(userId, month) {
    try {
      await savepoint(async () => {
        const activeGoals = await db.query.goals.findMany({
          where: and(
            eq(s.goals.userId, userId),
            eq(s.goals.monthId, month.id),
            // Open goals: `logged` is how a goal is created (ADR 0064), `active`
            // is what reactivation sets, `evaluating` is a legacy name.
            inArray(s.goals.status, ['logged', 'active', 'evaluating'])
          )
        });

        if (activeGoals.length === 0) return;

        const ctx = await loadRecommenderInputs(userId, month);
        const ordered = byPriority(activeGoals);

        for (const [index, goal] of ordered.entries()) {
          const rec = recommendPurchaseDate(
            { ...ctx.settings, provisionGoals: goalsAhead(ctx.settings.provisionGoals, ordered, index) },
            ctx.items,
            ctx.period,
            goal.targetAmount,
            ctx.transactions,
            [],
            ctx.transfers
          );

          if (!rec.feasible) {
            // Keep the goal in the current month marked as deferred; rolled over when the next cycle is actually created
            await db.update(s.goals)
              .set({
                status: 'deferred',
                deferredReason: rec.nextCycle?.recommendedDate
                  ? `Auto-deferred: recent purchase compromised safety buffer. Earliest safe date next cycle: ${rec.nextCycle.recommendedDate}`
                  : 'Auto-deferred: recent purchase compromised safety buffer',
                updatedAt: new Date()
              })
              .where(eq(s.goals.id, goal.id));
          }
        }
      });
    } catch (goalEvalErr) {
      console.error('Goal auto-deferral evaluation error:', goalEvalErr);
    }
  },

  /**
   * Internal routine for Autonomous Goal Self-Healing Revival.
   * Restores deferred goals to active when positive cashflow restores the safety buffer.
   */
  async _reEvaluateAndReviveGoals(userId, month) {
    try {
      await savepoint(async () => {
        const deferredGoals = await db.query.goals.findMany({
          where: and(
            eq(s.goals.userId, userId),
            eq(s.goals.monthId, month.id),
            eq(s.goals.status, 'deferred')
          ),
          orderBy: [asc(s.goals.priority), asc(s.goals.createdAt)]
        });

        if (deferredGoals.length === 0) return;

        const ctx = await loadRecommenderInputs(userId, month);

        for (const [index, goal] of deferredGoals.entries()) {
          const rec = recommendPurchaseDate(
            { ...ctx.settings, provisionGoals: goalsAhead(ctx.settings.provisionGoals, deferredGoals, index) },
            ctx.items,
            ctx.period,
            goal.targetAmount,
            ctx.transactions,
            [],
            ctx.transfers
          );

          if (rec.feasible) {
            await db.update(s.goals)
              .set({
                status: 'active',
                deferredReason: null,
                updatedAt: new Date()
              })
              .where(eq(s.goals.id, goal.id));
          }
        }
      });
    } catch (goalReviveErr) {
      console.error('Goal self-healing revival error:', goalReviveErr);
    }
  },

  /**
   * Deletes a transaction or planned budget item polymorphically, cascades related entities,
   * reverses materialized ledger account balances if settled, and re-evaluates goals.
   * Idempotent: returns success message if already removed.
   */
  async deleteTransaction(userId, txId) {
    if (!txId) {
      return { message: 'Transaction already removed' };
    }

    // 1. Check if record exists in transactions
    const existing = await db.query.transactions.findFirst({
      where: and(eq(s.transactions.id, txId), eq(s.transactions.userId, userId))
    });

    if (existing) {
      if (existing.monthId) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, existing.monthId) });
        if (month && month.isClosed) {
          throw new ValidationError('Cannot delete transactions in a closed review period. Review periods are strictly read-only.');
        }
      }

      await assertDeleteKeepsRefunds(userId, existing);

      if (existing.transferId) {
        await db.delete(s.transfers).where(and(eq(s.transfers.id, existing.transferId), eq(s.transfers.userId, userId)));
      } else if (existing.origin === 'transfer') {
        await db.delete(s.transfers).where(
          and(
            eq(s.transfers.userId, userId),
            eq(s.transfers.sourceAccountId, existing.accountId),
            eq(s.transfers.destinationAccountId, existing.destinationAccountId),
            eq(s.transfers.date, existing.date)
          )
        );
      }

      if (existing.status === 'successful') {
        try {
          await LedgerService.applyTransactionBalance(existing, -1);
        } catch (balErr) {
          console.error('Failed to reverse materialized account balance on delete:', balErr);
        }
      }

      // Delete the transaction
      await db.delete(s.transactions).where(eq(s.transactions.id, txId));

      if (existing.monthId) await this._uncreditDeletedSalary(userId, existing);

      // Cascade delete any corresponding planned item in items table
      const linkedItemId = existing.plannedItemId || existing.legacyItemId;
      if (linkedItemId) {
        await db.delete(s.items).where(and(eq(s.items.id, linkedItemId), eq(s.items.userId, userId)));
      }
      // Also delete any item that shares the exact same id
      await db.delete(s.items).where(and(eq(s.items.id, txId), eq(s.items.userId, userId)));

      // A held/lent entry changes what is outstanding with that person
      if (existing.personFundId) {
        await PersonFundService.refreshStatus(existing.personFundId);
      }

      if (existing.monthId && !existing.isIncome && existing.amount > 0) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, existing.monthId) });
        if (month) {
          await this._reEvaluateAndReviveGoals(userId, month);
        }
      }

      return { message: 'Transaction deleted successfully' };
    }

    // 2. Fallback: check if txId references an item in s.items (bridged planned transaction or item deletion)
    const item = await db.query.items.findFirst({
      where: and(eq(s.items.id, txId), eq(s.items.userId, userId))
    });

    if (item) {
      if (item.monthId) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) });
        if (month && month.isClosed) {
          throw new ValidationError('Cannot delete transactions in a closed review period. Review periods are strictly read-only.');
        }
      }

      // Find any linked transactions in transactions table
      const linkedTransactions = await db.query.transactions.findMany({
        where: and(
          eq(s.transactions.userId, userId),
          or(
            eq(s.transactions.id, item.id),
            eq(s.transactions.plannedItemId, item.id),
            eq(s.transactions.legacyItemId, item.id)
          )
        )
      });

      for (const linkedTx of linkedTransactions) {
        if (linkedTx.transferId) {
          await db.delete(s.transfers).where(and(eq(s.transfers.id, linkedTx.transferId), eq(s.transfers.userId, userId)));
        }
        if (linkedTx.status === 'successful') {
          try {
            await LedgerService.applyTransactionBalance(linkedTx, -1);
          } catch (balErr) {
            console.error('Failed to reverse materialized account balance on delete (linked item):', balErr);
          }
        }
        await db.delete(s.transactions).where(eq(s.transactions.id, linkedTx.id));
        if (linkedTx.monthId) await this._uncreditDeletedSalary(userId, linkedTx);
      }

      // Delete the item itself
      await db.delete(s.items).where(eq(s.items.id, item.id));

      if (item.monthId && !item.isIncome && item.amount > 0) {
        const month = await db.query.months.findFirst({ where: eq(s.months.id, item.monthId) });
        if (month) {
          await this._reEvaluateAndReviveGoals(userId, month);
        }
      }

      return { message: 'Transaction deleted successfully' };
    }

    // 3. Idempotent success: record is already deleted
    return { message: 'Transaction already removed' };
  },

  /**
   * With a month's salary entry deleted, the month is no longer marked as credited, or
   * Plan would go on counting the salary the account no longer holds.
   */
  async _uncreditDeletedSalary(userId, deleted) {
    if (!deleted.isIncome || deleted.status !== 'successful') return;
    const isSalary = deleted.origin === 'salary'
      || ['Monthly Salary', 'Expected Monthly Salary'].includes(deleted.name)
      || deleted.note === 'Monthly Salary';
    if (!isSalary) return;
    const another = await db.query.transactions.findFirst({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.monthId, deleted.monthId),
        eq(s.transactions.status, 'successful'),
        salaryTxCondition()
      )
    });
    if (another) return;
    await db.update(s.months)
      .set({ isSalaryCredited: false, salaryCreditedDate: null, updatedAt: new Date() })
      .where(and(eq(s.months.id, deleted.monthId), eq(s.months.userId, userId)));
  },

  /**
   * Lists all transactions across dates/periods (for irregular earners or global ledger view).
   */
  async listAllTransactions(userId, query = {}) {
    const userSettings = await db.query.settings.findFirst({
      where: eq(s.settings.userId, userId)
    });
    const dueWindowDays = userSettings?.dueWindowDays ?? 3;

    const now = localNow();
    const defaultToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const todayStr = query.today && typeof query.today === 'string' ? query.today : defaultToday;

    const conditions = [eq(s.transactions.userId, userId)];

    if (query.origin && query.origin !== 'all') {
      conditions.push(eq(s.transactions.origin, query.origin));
    }

    if (query.accountId && query.accountId !== 'all') {
      conditions.push(
        or(
          eq(s.transactions.accountId, query.accountId),
          eq(s.transactions.destinationAccountId, query.accountId)
        )
      );
    }

    if (query.startDate) {
      conditions.push(gte(s.transactions.date, query.startDate));
    }

    if (query.endDate) {
      conditions.push(lte(s.transactions.date, query.endDate));
    }

    if (query.status && query.status !== 'all' && query.status !== 'due' && query.status !== 'overdue') {
      conditions.push(eq(s.transactions.status, query.status));
    }

    // The whole account on every row made a long history several megabytes
    const accountColumns = { columns: { id: true, name: true, type: true } };
    const fetchRows = (extra = [], limit) => db.query.transactions.findMany({
      where: and(...conditions, ...extra),
      with: { account: accountColumns, destinationAccount: accountColumns },
      orderBy: [desc(s.transactions.date), desc(s.transactions.createdAt)],
      limit
    });
    // ?limit= gives the newest entries, plus every plan still to be paid however old it is
    const limit = Math.min(5000, Math.max(0, Math.floor(Number(query.limit)) || 0));
    const transactions = limit
      ? (await Promise.all([
          fetchRows([ne(s.transactions.status, 'planned')], limit),
          fetchRows([eq(s.transactions.status, 'planned')])
        ])).flat().sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.createdAt - a.createdAt)
      : await fetchRows();

    const withDerived = transactions.map((tx) => {
      const derivedStatus = deriveTransactionState(tx, todayStr, dueWindowDays);
      return {
        ...tx,
        derivedStatus
      };
    });

    if (query.status === 'due') {
      return serialize(withDerived.filter((t) => t.derivedStatus === 'due'));
    }
    if (query.status === 'overdue') {
      return serialize(withDerived.filter((t) => t.derivedStatus === 'overdue'));
    }

    return serialize(withDerived);
  },

  /**
   * Records a global/spot transaction without requiring a monthId.
   * If a budget month covers the transaction date, links it optionally.
   */
  async recordGlobalTransaction(userId, payload) {
    // The same field names the month routes take
    payload = {
      ...payload,
      name: payload.name || payload.title || payload.description,
      category: payload.category || payload.tag,
      accountId: payload.accountId || payload.bankAccountId || payload.walletId,
      date: payload.date || payload.plannedDate || nextDayOfMonth(payload.dayOfMonth)
    };
    const { amount, name, note, date, plannedDate, origin, status, accountId, category, isIncome } = payload;
    if (isPassThrough(origin)) return recordPassThrough(userId, payload);
    await assertRefundTargetExists(userId, payload);
    const entryLocation = locationFields(payload);

    if (amount === undefined || amount === null || isNaN(Number(amount))) {
      throw new ValidationError('Valid amount is required');
    }

    const numAmount = Math.round(Number(amount));
    let resolvedOrigin = origin || (status === 'planned' ? 'planned' : 'spot');
    let resolvedStatus = status;
    if (resolvedOrigin === 'spot') {
      resolvedStatus = 'successful';
    } else if (!resolvedStatus) {
      resolvedStatus = 'planned';
    }

    const now = localNow();
    const defaultToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    if (resolvedOrigin !== 'transfer') assertEntryDate({ status: resolvedStatus, date: date || plannedDate });
    else assertTransferDate(date || plannedDate);
    const txDate = date || plannedDate || defaultToday;

    // Attempt to link covering month if one exists for txDate
    const namedMonth = await assertOwnedLinks(userId, {
      goalId: payload.goalId, transferId: payload.transferId, monthId: payload.monthId
    });
    let linkedMonthId = namedMonth?.id || null;
    if (!linkedMonthId && txDate) {
      const coveringMonth = await db.query.months.findFirst({
        where: and(
          eq(s.months.userId, userId),
          lte(s.months.startDate, txDate),
          gte(s.months.endDate, txDate)
        )
      });
      // Calendar months created without explicit period dates: match on year and month
      const [txYr, txMo] = String(txDate).split('-').map(Number);
      const calendarMonth = !coveringMonth && txYr && txMo
        ? await db.query.months.findFirst({
            where: and(eq(s.months.userId, userId), eq(s.months.year, txYr), eq(s.months.month, txMo))
          })
        : null;
      const linkedMonth = await monthAfterSalary(userId, coveringMonth || calendarMonth, txDate, { settled: isSettledEntry(payload) });
      if (linkedMonth) {
        if (linkedMonth.isClosed) {
          throw new ValidationError(`Cannot log transactions dated inside closed review period ${linkedMonth.year}-${linkedMonth.month} (${linkedMonth.startDate} to ${linkedMonth.endDate}). Review periods are strictly read-only.`);
        }
        linkedMonthId = linkedMonth.id;
      }
    } else if (namedMonth?.isClosed) {
      throw new ValidationError('Cannot log transactions in a closed review period. Review periods are strictly read-only.');
    }

    if (resolvedOrigin === 'transfer') {
      resolvedStatus = 'successful';
      const sourceAccId = payload.accountId || payload.sourceAccountId || payload.sourceBankAccountId || payload.sourceWalletId;
      const destAccId = payload.destinationAccountId || payload.destinationBankAccountId || payload.destinationWalletId;

      if (!sourceAccId || !destAccId) {
        throw new ValidationError('Source and destination accounts are required for transfers');
      }
      if (String(sourceAccId) === String(destAccId)) {
        throw new ValidationError('Source and destination accounts must be different');
      }

      const [validSource, validDest] = await Promise.all([
        validateUserAccount({ userId, accountId: sourceAccId }),
        validateUserAccount({ userId, accountId: destAccId })
      ]);
      if (!validSource || !validDest) {
        throw new ValidationError('Source or destination account is invalid or not owned by user');
      }

      const transferAmount = Math.abs(numAmount);
      const txNote = (note !== undefined && note !== null) ? String(note).trim() : '';
      const txName = payload.name ? String(payload.name).trim() : 'Inter-Account Transfer';

      let linkedTransferId = payload.transferId || null;
      if (!linkedTransferId) {
        const [tr] = await db.insert(s.transfers).values({
          userId,
          monthId: linkedMonthId,
          date: txDate,
          amount: transferAmount,
          sourceAccountId: sourceAccId,
          destinationAccountId: destAccId,
          note: txNote
        }).returning();
        linkedTransferId = tr.id;
      }

      const [transaction] = await db.insert(s.transactions).values({
        userId,
        monthId: linkedMonthId,
        name: txName,
        status: 'successful',
        origin: 'transfer',
        date: txDate,
        amount: transferAmount,
        category: 'Transfer',
        note: txNote,
        accountId: sourceAccId,
        destinationAccountId: destAccId,
        transferId: linkedTransferId,
        isIncome: false
      }).returning();

      try {
        await LedgerService.applyTransactionBalance(transaction, 1);
      } catch (balErr) {
        console.error('Failed to update balance on transfer transaction:', balErr);
      }

      return serialize(transaction);
    }

    let resolvedAccountId = accountId;
    if (!resolvedAccountId) {
      const primaryAccount = await db.query.accounts.findFirst({
        where: and(
          eq(s.accounts.userId, userId),
          eq(s.accounts.isPrimary, true),
          eq(s.accounts.isArchived, false)
        )
      });
      resolvedAccountId = primaryAccount?.id || null;
    }

    if (resolvedAccountId) {
      const validAccount = await validateUserAccount({ userId, accountId: resolvedAccountId });
      if (!validAccount) {
        throw new ValidationError('Linked Account is invalid or not owned by user');
      }
    }

    const refundTargetId = numAmount < 0
      ? await verifyRefundTarget(userId, payload.refundTargetTransactionId, numAmount)
      : null;

    const [transaction] = await db.insert(s.transactions).values({
      userId,
      monthId: linkedMonthId,
      refundTargetTransactionId: refundTargetId,
      name: (name || note || (Boolean(isIncome) ? 'Income' : 'Expense')).trim(),
      status: resolvedStatus,
      origin: resolvedOrigin,
      date: txDate,
      amount: numAmount,
      plannedAmount: payload.plannedAmount !== undefined ? Math.round(Number(payload.plannedAmount)) : (resolvedStatus === 'planned' ? numAmount : null),
      plannedDate: plannedDate || (resolvedStatus === 'planned' ? txDate : null),
      category: category || (Boolean(isIncome) ? 'Income' : 'Other'),
      note: (note || '').trim(),
      ...entryLocation,
      accountId: resolvedAccountId,
      isIncome: Boolean(isIncome),
      goalId: payload.goalId || null
    }).returning();

    if (transaction.status === 'successful') {
      try {
        await LedgerService.applyTransactionBalance(transaction, 1);
      } catch (balErr) {
        console.error('Failed to update balance on global transaction:', balErr);
      }
    }

    return serialize(transaction);
  },

  // Goals and reports live in their own modules (goalExecution.js, reportsExecution.js)
  ...GoalExecution,
  ...ReportsExecution
};

// Each of these writes several rows: run each call as one database transaction
// (db/index.js withTransaction), so a failure part-way leaves nothing half-done.
transactional(BudgetExecution, [
  'recordTransaction',
  'markTransactionPaid',
  'payWithRemainder',
  'undoPayment',
  'cancelTransaction',
  'undoCancel',
  'updateTransaction',
  'deleteTransaction',
  'recordGlobalTransaction'
]);
