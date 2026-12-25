import { eq, and, desc, asc, or, lt, gte, lte } from 'drizzle-orm';
import { db, transactional, savepoint } from '../db/index.js';
import * as s from '../db/schema.js';
import {
  calculatePeriodBoundaries,
  getNextPeriodBoundaries,
  getDaysInMonth,
  clampDayToMonth,
  formatDate
} from '@budget/engine';
import { validateUserAccount } from './accountValidation.js';
import { AppError, ValidationError, NotFoundError } from '../utils/errors.js';
import { serialize } from '../utils/serializer.js';
import { isHistoricalPastMonth } from '../domain/monthLifecycle.js';
import { adoptEntriesWithoutMonth } from '../domain/monthHelpers.js';
import { inheritedMinimumBalance } from '../domain/minimumBalance.js';
import { LedgerService } from '../domain/ledgerService.js';
import { carryPlansIntoCycle } from '../domain/recurringPlans.js';
import { localNow } from '../utils/clock.js';

function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * The (year, month) a period is filed under. A salary cycle is named after the
 * month it mostly covers, so a cycle paid on the 30th (30 Oct - 29 Nov) is
 * November, not October; a calendar month is itself.
 */
export function periodMonthKey(bounds, periodType) {
  const ref = bounds.originalStartDate || bounds.startDate;
  const [y, m, d] = ref.split('-').map((n) => parseInt(n, 10));
  if (periodType !== 'salary_cycle') return { year: y, month: m };
  const mid = new Date(Date.UTC(y, m - 1, d + 15));
  return { year: mid.getUTCFullYear(), month: mid.getUTCMonth() + 1 };
}

function getTodayIso() {
  const now = localNow();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Sets a month's stored openings to what every entry before it, and not in it, left. */
async function storeLedgerOpenings(userId, month) {
  const openings = await db.query.monthAccountOpenings.findMany({ where: eq(s.monthAccountOpenings.monthId, month.id) });
  const ledger = await LedgerService.balancesAtMonthStart(userId, openings.map((o) => o.accountId), month.startDate, month.id);
  let openingBalance = 0;
  for (const o of openings) {
    const amount = ledger[o.accountId] ?? o.amount;
    openingBalance += amount;
    if (amount !== o.amount) await db.update(s.monthAccountOpenings).set({ amount }).where(eq(s.monthAccountOpenings.id, o.id));
  }
  const [updated] = await db.update(s.months).set({ openingBalance }).where(eq(s.months.id, month.id)).returning();
  return updated;
}

const shiftDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

/**
 * The income entry that already is the salary being set up, or null to log a new one.
 * The same day, amount and account is taken as it. One within a week and a fifth of the
 * amount might be: the user is asked (409 SALARY_MAY_BE_LOGGED), as adding it again would
 * leave the balance too high. [answer] is their reply: the entry's id, or null for "add it".
 */
async function findLoggedSalary(userId, { amount, date, accountId, answer }) {
  if (answer === null) return null;
  const incomes = await db.query.transactions.findMany({
    where: and(
      eq(s.transactions.userId, userId), eq(s.transactions.isIncome, true), eq(s.transactions.status, 'successful'),
      gte(s.transactions.date, shiftDays(date, -7)), lte(s.transactions.date, shiftDays(date, 7))
    )
  });
  const daysOff = (t) => Math.abs(Date.parse(t.date) - Date.parse(date)) / 86400000;
  const near = incomes
    .filter((t) => !['held_in', 'lent_repaid', 'transfer'].includes(t.origin) && Math.abs(t.amount - amount) <= amount / 5)
    .sort((a, b) => Math.abs(a.amount - amount) - Math.abs(b.amount - amount) || daysOff(a) - daysOff(b));
  const same = near.find((t) => (answer ? t.id === answer : t.date === date && t.amount === amount && t.accountId === accountId));
  if (same || near.length === 0) return same || null;
  const { id, name, amount: loggedAmount, date: loggedDate } = near[0];
  throw new AppError('You may have logged this salary already.', 409, 'SALARY_MAY_BE_LOGGED', {
    entry: { id, name, amount: loggedAmount, date: loggedDate }
  });
}

export const SalaryTemplateService = {
  /**
   * Retrieves the active salary template for a user.
   */
  async getActiveTemplate(userId) {
    const template = await db.query.salaryTemplates.findFirst({
      where: and(
        eq(s.salaryTemplates.userId, userId),
        eq(s.salaryTemplates.isActive, true)
      ),
      orderBy: [desc(s.salaryTemplates.version), desc(s.salaryTemplates.createdAt)]
    });
    return template ? serialize(template) : null;
  },

  /**
   * Creates or updates a versioned salary template, updates settings, and provisions rolling periods.
   */
  async saveTemplate(userId, payload) {
    const { amount, expectedCreditDay, receivingAccountId, periodType, effectiveDate } = payload;

    const numAmount = Number(amount);
    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      throw new ValidationError('A positive salary amount is required');
    }

    const creditDay = Number(expectedCreditDay);
    if (!creditDay || isNaN(creditDay) || creditDay < 1 || creditDay > 31) {
      throw new ValidationError('Expected credit day must be between 1 and 31');
    }

    if (!receivingAccountId) {
      throw new ValidationError('Receiving account ID is required');
    }

    // The salary must land in one of the user's own accounts
    const receiving = await validateUserAccount({ userId, accountId: receivingAccountId });
    if (!receiving) {
      throw new ValidationError('Receiving account is invalid or not owned by user');
    }
    if (receiving.type === 'credit_card') {
      throw new ValidationError('Salary cannot be paid into a credit card');
    }

    const validPeriodType = periodType === 'salary_cycle' ? 'salary_cycle' : 'calendar_month';
    const effDate = effectiveDate && typeof effectiveDate === 'string' ? effectiveDate : getTodayIso();

    const existingActive = await db.query.salaryTemplates.findFirst({
      where: and(
        eq(s.salaryTemplates.userId, userId),
        eq(s.salaryTemplates.isActive, true)
      ),
      orderBy: [desc(s.salaryTemplates.version)]
    });

    let newVersion = 1;
    if (existingActive) {
      newVersion = (existingActive.version || 1) + 1;
      // Mark existing inactive
      await db.update(s.salaryTemplates)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(s.salaryTemplates.id, existingActive.id));
    }

    const [created] = await db.insert(s.salaryTemplates).values({
      userId,
      amount: Math.round(numAmount),
      expectedCreditDay: creditDay,
      receivingAccountId,
      periodType: validPeriodType,
      effectiveDate: effDate,
      isActive: true,
      version: newVersion
    }).returning();

    // Update settings profile
    const existingSettings = await db.query.settings.findFirst({
      where: eq(s.settings.userId, userId)
    });

    const targetIncomeMode = existingSettings?.incomeMode === 'both' ? 'both' : 'salary';

    await db.update(s.settings)
      .set({
        incomeMode: targetIncomeMode,
        periodType: validPeriodType,
        defaultIncomeAmount: Math.round(numAmount),
        defaultIncomeCreditDay: creditDay,
        defaultSalaryAccountId: receivingAccountId,
        updatedAt: new Date()
      })
      .where(eq(s.settings.userId, userId));

    // Provision rolling 2-period horizon
    // The current cycle: a last salary further back would otherwise give only a finished month
    const today = getTodayIso();
    const { p1Month } = (await this.ensureRollingPeriods(userId, effDate > today ? effDate : today)) || {};

    // First-run setup logs the last salary as already paid: record it for the cycle it opens
    if (payload.markCredited && p1Month && !p1Month.isSalaryCredited && effDate <= today
        && effDate >= (p1Month.incomeCreditDate || p1Month.startDate)) {
      if (!receiving?.openingBalanceDate || effDate >= receiving.openingBalanceDate) {
        // Already logged by hand while there was no month: that entry is the salary, not a second one
        const logged = await findLoggedSalary(userId, {
          amount: Math.round(numAmount), date: effDate, accountId: receivingAccountId, answer: payload.loggedSalaryId
        });
        if (logged) {
          await db.update(s.transactions)
            .set({ origin: 'salary', monthId: logged.monthId || p1Month.id, updatedAt: new Date() })
            .where(eq(s.transactions.id, logged.id));
          // Paid a few days before the month starts, it was part of the openings until now
          if (!logged.monthId) await storeLedgerOpenings(userId, p1Month);
          await db.update(s.months)
            .set({ isSalaryCredited: true, salaryCreditedDate: logged.date, incomeAmount: logged.amount, updatedAt: new Date() })
            .where(eq(s.months.id, p1Month.id));
        } else {
          const { MonthTransitions } = await import('../domain/monthTransitions.js');
          await MonthTransitions.creditSalary(userId, p1Month.year, p1Month.month, { amount: Math.round(numAmount), date: effDate, advance: false });
        }
      } else {
        // Paid before the balance was taken, so that balance already holds it
        await db.update(s.months).set({ isSalaryCredited: true, salaryCreditedDate: effDate, updatedAt: new Date() })
          .where(eq(s.months.id, p1Month.id));
      }
    }

    return serialize(created);
  },

  /**
   * Deactivates the active salary template without deleting past history.
   */
  async deactivateTemplate(userId) {
    await db.update(s.salaryTemplates)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(s.salaryTemplates.userId, userId), eq(s.salaryTemplates.isActive, true)));

    await db.update(s.settings)
      .set({ incomeMode: 'irregular', updatedAt: new Date() })
      .where(eq(s.settings.userId, userId));

    return { status: 'success', message: 'Salary template deactivated' };
  },

  /**
   * Provisions active period and 1 period forward (rolling 2-period horizon) so the user never creates months by hand.
   */
  async ensureRollingPeriods(userId, asOfDate) {
    let template = await this.getActiveTemplate(userId);
    if (!template) {
      const existing = await db.query.months.findFirst({
        where: and(eq(s.months.userId, userId)),
        orderBy: [desc(s.months.year), desc(s.months.month)]
      });

      let receivingAccountId = existing?.salaryAccountId || null;
      if (!receivingAccountId) {
        const primaryAccount = await db.query.accounts.findFirst({
          where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)),
          orderBy: [desc(s.accounts.isPrimary), asc(s.accounts.createdAt)]
        });
        receivingAccountId = primaryAccount?.id || null;
      }

      if (existing || receivingAccountId) {
        template = {
          amount: existing?.incomeAmount || 0,
          expectedCreditDay: 1,
          receivingAccountId: receivingAccountId || null,
          periodType: 'calendar_month',
          isActive: true
        };
      }
    }
    if (!template || !template.isActive) return;

    const targetDate = asOfDate || getTodayIso();

    // Lookup receiving account's openingBalanceDate
    const receivingAccount = template.receivingAccountId ? await db.query.accounts.findFirst({
      where: and(eq(s.accounts.id, template.receivingAccountId), eq(s.accounts.userId, userId))
    }) : null;
    const openingBalanceDate = receivingAccount?.openingBalanceDate || null;

    // Period 1 (Active period)
    const p1Bounds = calculatePeriodBoundaries({
      periodType: template.periodType,
      creditDay: template.expectedCreditDay,
      targetDate,
      openingBalanceDate
    });

    const p1Month = await this._ensurePeriodMonthAndSalary(userId, template, p1Bounds, targetDate);

    // Strictly Just-In-Time: Only provision the current active cycle. Never auto-provision future months.
    return { p1Month, p1Bounds };
  },

  /**
   * Internal helper: finds or creates month and planned salary transaction for a period boundary.
   */
  async _ensurePeriodMonthAndSalary(userId, template, bounds, targetDate) {
    const { year, month: monthNum } = periodMonthKey(bounds, template.periodType);

    // The same cycle by its dates first: months filed under their start month
    // (before periodMonthKey) must not get a second copy under the new name.
    let month = await db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.endDate, bounds.endDate))
    }) || await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, year),
        eq(s.months.month, monthNum)
      )
    });

    if (month && month.isClosed) {
      const todayIso = getTodayIso();
      // If the period endDate has actually elapsed in the past, provision the succeeding period.
      // But if the month is ongoing (todayIso <= bounds.endDate), it must NOT be closed! Auto-heal it.
      if (bounds.endDate < todayIso) {
        const nextBounds = getNextPeriodBoundaries({
          periodType: template.periodType,
          creditDay: template.expectedCreditDay,
          previousEndDate: bounds.endDate
        });
        return this._ensurePeriodMonthAndSalary(userId, template, nextBounds, targetDate);
      } else {
        await db.update(s.months)
          .set({ isClosed: false, closedAt: null, closingBalances: null, updatedAt: new Date() })
          .where(eq(s.months.id, month.id));
        month.isClosed = false;
        month.closedAt = null;
        month.closingBalances = null;
      }
    }

    if (!month) {
      // Find predecessor month if any to carry forward ending balances, or seed from accounts
      const predecessor = await db.query.months.findFirst({
        where: and(
          eq(s.months.userId, userId),
          or(
            lt(s.months.year, year),
            and(eq(s.months.year, year), lt(s.months.month, monthNum))
          )
        ),
        orderBy: [desc(s.months.year), desc(s.months.month)]
      });

      const settings = await db.query.settings.findFirst({ where: eq(s.settings.userId, userId) });
      const userAccounts = await db.query.accounts.findMany({
        where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false))
      });

      let initialTotalOpening = 0;
      const initialOpenings = [];

      if (predecessor && predecessor.isClosed && predecessor.closingBalances) {
        for (const acc of userAccounts) {
          const snap = predecessor.closingBalances[acc.id];
          const amt = snap ? snap.closingBalance : (acc.openingBalance || 0);
          initialOpenings.push({ accountId: acc.id, amount: amt });
          initialTotalOpening += amt;
        }
      } else {
        for (const acc of userAccounts) {
          const amt = acc.openingBalance || 0;
          initialOpenings.push({ accountId: acc.id, amount: amt });
          initialTotalOpening += amt;
        }
      }

      const effectiveStartDate = bounds.startDate;

      const [newMonth] = await db.insert(s.months).values({
        userId,
        year,
        month: monthNum,
        startDate: effectiveStartDate,
        endDate: bounds.endDate,
        openingBalance: initialTotalOpening,
        incomeAmount: template.amount,
        salaryAccountId: template.receivingAccountId,
        safetyFloor: inheritedMinimumBalance(predecessor, settings),
        unplannedAllowance: 0,
        isSalaryCredited: false,
        salaryCreditedDate: null
      }).returning();
      month = newMonth;

      // A first month can follow weeks of entries kept without one: open with what they left
      const isFirst = await adoptEntriesWithoutMonth(userId, newMonth);
      for (const op of initialOpenings) {
        await db.insert(s.monthAccountOpenings).values({
          monthId: newMonth.id,
          accountId: op.accountId,
          amount: op.amount
        });
      }
      if (isFirst) month = await storeLedgerOpenings(userId, newMonth);
    } else {
      // Update boundaries if missing
      if (!month.startDate || !month.endDate) {
        const [updated] = await db.update(s.months)
          .set({
            startDate: bounds.startDate,
            endDate: bounds.endDate,
            incomeAmount: month.incomeAmount || template.amount,
            salaryAccountId: month.salaryAccountId || template.receivingAccountId,
            updatedAt: new Date()
          })
          .where(eq(s.months.id, month.id))
          .returning();
        month = updated;
      }
    }

    // Determine expected salary credit date within period
    let creditDateStr = bounds.startDate;
    if (template.periodType === 'salary_cycle') {
      creditDateStr = bounds.originalStartDate || bounds.startDate;
    } else {
      const daysInMonth = getDaysInMonth(year, monthNum);
      const clampedDay = clampDayToMonth(template.expectedCreditDay, daysInMonth);
      creditDateStr = formatDate(year, monthNum, clampedDay);
    }

    // Update income credit date and amount on month metadata if not already set (Pure Date Marker / No Planned Transaction in Ledger)
    if (!month.incomeCreditDate || month.incomeCreditDate !== creditDateStr || !month.incomeAmount) {
      const [updated] = await db.update(s.months)
        .set({
          incomeCreditDate: creditDateStr,
          incomeAmount: month.incomeAmount || template.amount || 0,
          salaryAccountId: month.salaryAccountId || template.receivingAccountId,
          updatedAt: new Date()
        })
        .where(eq(s.months.id, month.id))
        .returning();
      if (updated) month = updated;
    }

    return month;
  },

  /**
   * Called when a salary transaction is settled/marked paid.
   * Closes the completed period, snapshots account closing balances, and advances the rolling horizon.
   */
  async onSalaryCredited(userId, salaryTx, actualDate, options = {}) {
    if (!salaryTx.monthId) return null;

    const month = await db.query.months.findFirst({
      where: and(eq(s.months.id, salaryTx.monthId), eq(s.months.userId, userId))
    });
    if (!month) return null;

    const accountsList = await db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false))
    });

    const openings = await db.query.monthAccountOpenings.findMany({
      where: eq(s.monthAccountOpenings.monthId, month.id)
    });
    const openingMap = new Map();
    openings.forEach((o) => openingMap.set(o.accountId, o.amount));

    // Get all successful transactions for this month
    const txs = await db.query.transactions.findMany({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.monthId, month.id),
        eq(s.transactions.status, 'successful')
      )
    });

    // Get transfers for this month
    const transfers = await db.query.transfers.findMany({
      where: and(
        eq(s.transfers.userId, userId),
        eq(s.transfers.monthId, month.id)
      )
    });

    const closingBalancesSnapshot = {};

    const transferIdsInTable = new Set(transfers.map((tr) => String(tr.id)));
    const isTransferTx = (t) => t.origin === 'transfer' || t.category === 'Transfer' || Boolean(t.destinationAccountId) || Boolean(t.transferId);

    for (const acc of accountsList) {
      const accOpening = openingMap.has(acc.id)
        ? openingMap.get(acc.id)
        : (acc.openingBalance || 0);

      const accTxs = txs.filter((t) => t.accountId === acc.id);
      // Held & Lent money coming in (held_in, lent_repaid) is cash in, though never income
      const isCashInPassThrough = (t) => t.origin === 'held_in' || t.origin === 'lent_repaid';
      const inflow = accTxs
        .filter((t) => (t.isIncome || isCashInPassThrough(t)) && !isTransferTx(t))
        .reduce((sum, t) => sum + (isCashInPassThrough(t) ? Math.abs(t.amount || 0) : (t.amount || 0)), 0);
      const outflow = accTxs
        .filter((t) => !t.isIncome && !isCashInPassThrough(t) && !isTransferTx(t))
        .reduce((sum, t) => sum + (t.amount || 0), 0);

      const inTransfers = transfers
        .filter((tr) => tr.destinationAccountId === acc.id)
        .reduce((sum, tr) => sum + (tr.amount || 0), 0);
      const outTransfers = transfers
        .filter((tr) => tr.sourceAccountId === acc.id)
        .reduce((sum, tr) => sum + (tr.amount || 0), 0);

      const orphanOutTransfers = txs
        .filter((t) => t.accountId === acc.id && isTransferTx(t) && (!t.transferId || !transferIdsInTable.has(String(t.transferId))))
        .reduce((sum, t) => sum + (t.amount || 0), 0);
      const orphanInTransfers = txs
        .filter((t) => t.destinationAccountId === acc.id && isTransferTx(t) && (!t.transferId || !transferIdsInTable.has(String(t.transferId))))
        .reduce((sum, t) => sum + (t.amount || 0), 0);

      const totalInflow = inflow + inTransfers + orphanInTransfers;
      const totalOutflow = outflow + outTransfers + orphanOutTransfers;
      const closingBalance = accOpening + totalInflow - totalOutflow;

      closingBalancesSnapshot[acc.id] = {
        accountId: acc.id,
        name: acc.name,
        type: acc.type,
        openingBalance: accOpening,
        closingBalance,
        totalInflow,
        totalOutflow
      };
    }

    const todayIso = getTodayIso();
    const shouldAdvance = Boolean(options.advance);
    const isOngoingCycle = !shouldAdvance && (month.endDate ? todayIso <= month.endDate : !isHistoricalPastMonth(month));

    if (isOngoingCycle) {
      // In-cycle salary fulfillment: Mark salary credited on the current active month, but keep it open!
      await db.update(s.months)
        .set({
          isSalaryCredited: true,
          salaryCreditedDate: actualDate || todayIso,
          incomeAmount: salaryTx.amount || month.incomeAmount,
          updatedAt: new Date()
        })
        .where(eq(s.months.id, month.id));

      const updatedMonth = await db.query.months.findFirst({
        where: eq(s.months.id, month.id)
      });

      return {
        month: updatedMonth,
        advanced: false,
        message: 'Salary credited successfully. Current cycle remains active.'
      };
    }

    // Period elapsed: Confirming salary credit completes the active cycle and rolls forward to the next period.
    // Adjust current month endDate to the day before the salary credit date if actualDate provided, ensuring endDate >= startDate
    let effectiveEndDate = month.endDate;
    if (actualDate) {
      const [y, m, d] = actualDate.split('-').map(Number);
      const prevDay = new Date(Date.UTC(y, m - 1, d - 1));
      const prevDayStr = `${prevDay.getUTCFullYear()}-${pad(prevDay.getUTCMonth() + 1)}-${pad(prevDay.getUTCDate())}`;
      if (month.startDate && prevDayStr >= month.startDate) {
        effectiveEndDate = prevDayStr;
      } else {
        effectiveEndDate = actualDate;
      }
    }

    // Mark current month closed and snapshot closing balances
    await db.update(s.months)
      .set({
        isClosed: true,
        closedAt: new Date(),
        closingBalances: closingBalancesSnapshot,
        isSalaryCredited: true,
        // A cycle whose own salary is in keeps that date; the next salary belongs to the next cycle
        salaryCreditedDate: month.salaryCreditedDate || actualDate || getTodayIso(),
        incomeAmount: salaryTx.amount || month.incomeAmount,
        endDate: effectiveEndDate,
        updatedAt: new Date()
      })
      .where(eq(s.months.id, month.id));

    // Next period boundary: starts strictly on the date of salary credit for salary_cycle, or next calendar month
    const template = await this.getActiveTemplate(userId);
    let nextStartDate = actualDate || month.endDate;
    if (template?.periodType === 'calendar_month' || (!template && !month.periodType)) {
      const nextYear = month.month === 12 ? month.year + 1 : month.year;
      const nextMonthNum = month.month === 12 ? 1 : month.month + 1;
      nextStartDate = `${nextYear}-${pad(nextMonthNum)}-01`;
    }

    let nextMonth;
    if (template?.periodType === 'salary_cycle' && month.endDate && actualDate) {
      // The cycle after this one, starting on the salary date. Looked up from the salary
      // date alone, a salary days before payday would land back in the cycle just closed.
      let bounds = getNextPeriodBoundaries({
        periodType: 'salary_cycle', creditDay: template.expectedCreditDay, previousEndDate: month.endDate
      });
      bounds = actualDate <= bounds.endDate
        ? { ...bounds, startDate: actualDate, originalStartDate: actualDate }
        : calculatePeriodBoundaries({ periodType: 'salary_cycle', creditDay: template.expectedCreditDay, targetDate: actualDate });
      nextMonth = await this._ensurePeriodMonthAndSalary(userId, template, bounds, actualDate);
    } else {
      ({ p1Month: nextMonth } = (await this.ensureRollingPeriods(userId, nextStartDate)) || {});
    }

    let effectiveNextMonth = nextMonth;
    // Fallback safety net: if ensureRollingPeriods failed to provision nextMonth, execute rollover
    if (!effectiveNextMonth || !effectiveNextMonth.id) {
      try {
        const { MonthLifecycle } = await import('../domain/monthLifecycle.js');
        const rolloverRes = await savepoint(() => MonthLifecycle.rolloverMonth(userId, month.year, month.month, {
          carryBalance: true,
          rolloverUnpaidOneTimeItems: true
        }));
        if (rolloverRes?.month) {
          effectiveNextMonth = rolloverRes.month;
        }
      } catch (rolloverErr) {
        console.error('[SalaryTemplateService] Safety rollover in onSalaryCredited failed:', rolloverErr);
      }
    }

    let carried = null;
    // Propagate closing balances into next month's opening balances automatically
    if (effectiveNextMonth && effectiveNextMonth.id) {
      let carriedTotal = 0;
      for (const [accId, snap] of Object.entries(closingBalancesSnapshot)) {
        if (snap.type !== 'credit_card') {
          carriedTotal += Math.round(Number(snap.closingBalance || 0));
        }
        const existingOpening = await db.query.monthAccountOpenings.findFirst({
          where: and(
            eq(s.monthAccountOpenings.monthId, effectiveNextMonth.id),
            eq(s.monthAccountOpenings.accountId, accId)
          )
        });
        if (existingOpening) {
          await db.update(s.monthAccountOpenings)
            .set({ amount: snap.closingBalance })
            .where(eq(s.monthAccountOpenings.id, existingOpening.id));
        } else {
          await db.insert(s.monthAccountOpenings).values({
            monthId: effectiveNextMonth.id,
            accountId: accId,
            amount: snap.closingBalance
          });
        }
      }
      await db.update(s.months)
        .set({ openingBalance: carriedTotal, updatedAt: new Date() })
        .where(eq(s.months.id, effectiveNextMonth.id));
      effectiveNextMonth = { ...effectiveNextMonth, openingBalance: carriedTotal };

      // Plans: unpaid Fixed ones move in, unpaid Variable ones drop, monthly ones repeat
      carried = await carryPlansIntoCycle(userId, month, effectiveNextMonth);

      // Carry forward any deferred goals from the closed cycle into the newly opened cycle
      await db.update(s.goals)
        .set({ monthId: effectiveNextMonth.id, updatedAt: new Date() })
        .where(and(eq(s.goals.monthId, month.id), eq(s.goals.status, 'deferred')));
    }

    return {
      closedMonthId: month.id,
      closingBalances: closingBalancesSnapshot,
      nextMonthId: effectiveNextMonth?.id || null,
      nextMonth: effectiveNextMonth || null,
      carried
    };
  }
};

// Each of these writes several rows: run each call as one database transaction
// (db/index.js withTransaction), so a failure part-way leaves nothing half-done.
transactional(SalaryTemplateService, [
  'saveTemplate',
  'deactivateTemplate',
  'onSalaryCredited'
]);
