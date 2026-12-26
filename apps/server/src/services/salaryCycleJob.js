import { eq, and, or, desc } from 'drizzle-orm';
import pg from 'pg';
import { db, connectionOptions, withUserTransaction } from '../db/index.js';
import * as s from '../db/schema.js';
import { SalaryTemplateService } from './salaryTemplateService.js';
import { isHistoricalPastMonth } from '../domain/monthLifecycle.js';
import { salaryTxCondition } from '../domain/monthHelpers.js';
import { localNow } from '../utils/clock.js';
import { safeError } from '../utils/safeError.js';

function pad(n) {
  return String(n).padStart(2, '0');
}

function getTodayIso() {
  const d = localNow();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const SalaryCycleJob = {
  /**
   * Moves a user's finished months forward, only on a salary the user has logged.
   * The job never books a salary and never treats a planned one as paid
   * (Ashok, 22 Dec 2026): until the salary is logged, the month stays open.
   */
  async processUserSalaryCycles(userId) {
    const todayIso = getTodayIso();

    // 1. Get all active (unclosed) months for user
    const openMonths = await db.query.months.findMany({
      where: and(eq(s.months.userId, userId), eq(s.months.isClosed, false)),
      orderBy: [desc(s.months.year), desc(s.months.month)]
    });

    if (!openMonths || openMonths.length === 0) {
      // Check if user has previous closed months that require advancing to the active period
      const latestClosed = await db.query.months.findFirst({
        where: and(eq(s.months.userId, userId), eq(s.months.isClosed, true)),
        orderBy: [desc(s.months.year), desc(s.months.month)]
      });
      if (latestClosed && (latestClosed.endDate ? latestClosed.endDate < todayIso : isHistoricalPastMonth(latestClosed))) {
        const nextStartDate = todayIso;
        const res = await SalaryTemplateService.ensureRollingPeriods(userId, nextStartDate);
        if (res?.p1Month) {
          return res.p1Month;
        }
      }
      return null;
    }

    let advancedAny = null;

    for (const month of openMonths) {
      // Check if salary is linked on this month or via active salary template
      const hasLinkedSalary = Boolean(
        month.salaryAccountId ||
        month.isSalaryCredited ||
        month.salaryCreditedDate ||
        month.incomeCreditDate
      );

      const template = await SalaryTemplateService.getActiveTemplate(userId);

      if (!hasLinkedSalary && !template) continue;

      // A salary cycle ends when the next salary is logged, not on a date: logging it
      // closes this cycle and opens the next one, so there is nothing to do here.
      // Without a template, a month that does not start on the 1st is such a cycle.
      const isSalaryCycle = template
        ? template.periodType === 'salary_cycle'
        : Boolean(month.startDate && !month.startDate.endsWith('-01'));
      if (isSalaryCycle) continue;

      // incomeCreditDate is the expected salary date within the calendar month
      const salaryLinkedDate = month.salaryCreditedDate || month.incomeCreditDate || month.endDate || null;

      // 1. In-cycle salary arrival fulfillment (Does NOT close ongoing month)
      const isDateArrived = salaryLinkedDate && (salaryLinkedDate <= todayIso || Boolean(month.isSalaryCredited));

      if (isDateArrived && !month.isSalaryCredited) {
        const salaryTx = await db.query.transactions.findFirst({
          where: and(
            eq(s.transactions.userId, userId),
            eq(s.transactions.monthId, month.id),
            eq(s.transactions.status, 'successful'),
            salaryTxCondition()
          ),
          orderBy: [desc(s.transactions.date), desc(s.transactions.createdAt)]
        });

        if (salaryTx) {
          const creditRes = await SalaryTemplateService.onSalaryCredited(userId, salaryTx, salaryLinkedDate);
          if (creditRes?.nextMonth) {
            // The period had already ended, so crediting the salary closed it and opened
            // the next one. Step 2 must not run on it again: a second pass moved the end
            // date to the day before today and carried its plans forward twice.
            advancedAny = creditRes.nextMonth;
            continue;
          }
        }
      }

      // 2. Period Expiration & Rollover: ONLY when cycle period has elapsed (todayIso > month.endDate)
      if (month.endDate && todayIso > month.endDate) {
        const salaryTx = await db.query.transactions.findFirst({
          where: and(
            eq(s.transactions.userId, userId),
            eq(s.transactions.monthId, month.id),
            eq(s.transactions.status, 'successful'),
            salaryTxCondition()
          ),
          orderBy: [desc(s.transactions.date), desc(s.transactions.createdAt)]
        });
        if (!salaryTx) continue; // waits for the user to log it

        const advanceRes = await SalaryTemplateService.onSalaryCredited(userId, salaryTx, todayIso);
        // An elapsed period returns the newly opened one as nextMonth
        if (advanceRes?.nextMonth || advanceRes?.month) {
          advancedAny = advanceRes.nextMonth || advanceRes.month;
        }
      }
    }

    return advancedAny;
  },

  /**
   * System-wide background job runner.
   * Runs across all registered users to advance pending salary cycles with PostgreSQL advisory locking.
   */
  async runJob() {
    // The advisory lock lives on its own connection, not one from the pool: the work
    // below queries through the pool, and on serverless the pool has one connection,
    // so holding it here would leave the job waiting on itself.
    const client = new pg.Client(connectionOptions);
    client.on('error', (err) => console.warn('[SalaryCycleJob] Database connection lost:', err.message));
    await client.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query('SELECT pg_try_advisory_xact_lock(987654321) as locked');
      if (!lockRes.rows[0].locked) {
        console.log('[SalaryCycleJob] Another worker instance is currently holding the advisory lock. Skipping run.');
        await client.query('ROLLBACK');
        return;
      }

      const users = await db.query.users.findMany();
      for (const user of users) {
        try {
          // One transaction per user, taking turns with that user's own saves: a failure rolls back that user's changes only
          await withUserTransaction(user.id, () => this.processUserSalaryCycles(user.id));
        } catch (err) {
          console.error(`[SalaryCycleJob] Error processing user ${user.id}:`, safeError(err));
        }
      }

      await client.query('COMMIT');
    } catch (jobErr) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      console.error('[SalaryCycleJob] Background job execution error:', jobErr);
    } finally {
      await client.end().catch(() => {});
    }
  }
};
