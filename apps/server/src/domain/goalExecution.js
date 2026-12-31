import { eq, and, asc, desc, inArray, isNull } from 'drizzle-orm';
import { db, transactional, savepoint } from '../db/index.js';
import * as s from '../db/schema.js';
import { recommendPurchaseDate, evaluateGoalsWithReservation, passThroughDeltas } from '@budget/engine';
import { validateUserAccount } from '../services/accountValidation.js';
import { serialize } from '../utils/serializer.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { resolveCurrentDay } from './monthHelpers.js';
import { loadRecommenderInputs } from './simulationService.js';
import { localNow, pad, todayIso } from '../utils/clock.js';
import { findMonth, findMonthById } from './monthLookup.js';
import { withOpenCycle } from './openCycle.js';

/**
 * Money a user without months can spend today: bank and wallet balances, less what
 * is held for other people, unpaid plans paid from those accounts, and the minimum balance.
 */
async function spendableNow(userId) {
  const [accounts, transactions, settings] = await Promise.all([
    db.query.accounts.findMany({ where: eq(s.accounts.userId, userId) }),
    db.query.transactions.findMany({ where: eq(s.transactions.userId, userId) }),
    db.query.settings.findFirst({ where: eq(s.settings.userId, userId) })
  ]);
  const cash = accounts.filter((a) => !a.isArchived && a.type !== 'credit_card');
  const cardIds = new Set(accounts.filter((a) => a.type === 'credit_card').map((a) => a.id));

  let held = 0;
  let planned = 0;
  for (const t of transactions) {
    if (t.status === 'successful') held += passThroughDeltas(t.origin, t.amount).held;
    if (['planned', 'scheduled'].includes(t.status) && !t.isIncome && !cardIds.has(t.accountId)) planned += t.plannedAmount ?? t.amount;
  }
  return cash.reduce((sum, a) => sum + a.currentBalance, 0)
    - Math.max(0, held) - planned - (settings?.defaultSafetyFloor ?? 0);
}

/**
 * Purchase goals: evaluation with priority reservation, scheduling, deferral and the recommended purchase date.
 * Merged into BudgetExecution, so callers use BudgetExecution.<method>().
 */
export const GoalExecution = {
  /**
   * Evaluates active purchase goals with strict priority reservation (ADR 0063).
   */
  async listGoals(userId, year, monthNum) {
    const month = await withOpenCycle(userId, await findMonth(userId, year, monthNum));

    if (!month) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    const now = localNow();
    const [goals, ctx] = await Promise.all([
      db.query.goals.findMany({
        where: and(eq(s.goals.userId, userId), eq(s.goals.monthId, month.id)),
        orderBy: [asc(s.goals.priority), asc(s.goals.createdAt)]
      }),
      loadRecommenderInputs(userId, month, { currentDay: resolveCurrentDay(month, now) ?? 0 })
    ]);

    const evaluatedGoals = evaluateGoalsWithReservation({
      settings: ctx.settings,
      items: ctx.items,
      month: ctx.period,
      goals: serialize(goals),
      transactions: ctx.transactions,
      transfers: ctx.transfers,
      accounts: ctx.accounts
    });

    return serialize(evaluatedGoals);
  },

  /**
   * Goals of a user without months (variable income, ADR 0082), each checked against
   * the money there is today. A goal that fits keeps its price from the ones after it.
   */
  async listGoalsWithoutMonth(userId) {
    const [goals, spendable] = await Promise.all([
      db.query.goals.findMany({
        where: and(eq(s.goals.userId, userId), isNull(s.goals.monthId)),
        orderBy: [asc(s.goals.priority), asc(s.goals.createdAt)]
      }),
      spendableNow(userId)
    ]);

    let left = spendable;
    return serialize(goals.map((goal) => {
      if (!['logged', 'active', 'evaluating'].includes(goal.status)) return { ...goal, recommendation: null };
      const after = left - goal.targetAmount;
      if (after < 0) {
        return { ...goal, recommendation: { feasible: false, status: 'infeasible', recommendedDate: null, projectedFloorDeficit: -after } };
      }
      left = after;
      return { ...goal, recommendation: { feasible: true, status: 'safe', recommendedDate: todayIso(), savingsBuffer: after } };
    }));
  },

  /**
   * Creates a new purchase goal. Without a year and month, the goal has no month:
   * only for a user who has none.
   */
  async createGoal(userId, year, monthNum, payload) {
    const { name, targetAmount, priority = 0 } = payload;

    if (!name || !targetAmount || typeof Number(targetAmount) !== 'number') {
      throw new ValidationError('Valid goal name and target amount required');
    }

    const withoutMonth = year == null;
    const month = await db.query.months.findFirst({
      where: withoutMonth
        ? eq(s.months.userId, userId)
        : and(
          eq(s.months.userId, userId),
          eq(s.months.year, year),
          eq(s.months.month, monthNum)
        )
    });

    if (withoutMonth && month) {
      throw new ValidationError('Choose the month this goal belongs to');
    }
    if (!withoutMonth && !month) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    let fundingAccountId = payload.fundingAccountId || payload.fundingBankAccountId || payload.fundingWalletId;
    if (fundingAccountId) {
      // Only one of this user's own accounts can fund the goal
      const owned = await validateUserAccount({ userId, accountId: fundingAccountId });
      if (!owned) throw new ValidationError('Choose one of your own accounts to fund this goal');
      fundingAccountId = owned.id;
    }

    if (!fundingAccountId) {
      const primaryAccount = await db.query.accounts.findFirst({
        where: and(eq(s.accounts.userId, userId), eq(s.accounts.isPrimary, true), eq(s.accounts.isArchived, false))
      }) || await db.query.accounts.findFirst({
        where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false))
      });
      if (primaryAccount) {
        fundingAccountId = primaryAccount.id;
      }
    }

    const parsedPriority = [0, 1, 2].includes(Number(priority)) ? Number(priority) : 0;

    const [goal] = await db.insert(s.goals).values({
      userId,
      monthId: month?.id ?? null,
      name: name.trim(),
      targetAmount: Math.round(Number(targetAmount)),
      targetDate: payload.targetDate ? String(payload.targetDate).trim() : null,
      priority: parsedPriority,
      status: payload.status || 'logged',
      fundingAccountId: fundingAccountId || null
    }).returning();

    const evaluatedGoals = withoutMonth
      ? await this.listGoalsWithoutMonth(userId)
      : await this.listGoals(userId, year, monthNum);
    const targetGoal = evaluatedGoals.find((g) => String(g._id || g.id) === String(goal.id)) || {
      ...serialize(goal),
      recommendation: null
    };

    return targetGoal;
  },

  /**
   * Schedules a goal by generating a linked planned transaction (origin = 'goal').
   * A goal that already has an open plan gets that plan moved, never a second one.
   */
  async scheduleGoal(userId, goalId, payload = {}) {
    const goal = await db.query.goals.findFirst({
      where: and(eq(s.goals.id, goalId), eq(s.goals.userId, userId))
    });

    if (!goal) {
      throw new NotFoundError('Goal not found');
    }

    const month = goal.monthId
      ? await findMonthById(goal.monthId)
      : null;
    if (goal.monthId && !month) {
      throw new NotFoundError('Associated month not found');
    }

    let scheduledDate = payload.date || payload.plannedDate || payload.scheduledDate;
    // The date it is wanted by, if this month can hold it: a later one is only what it is saved up for
    const inMonth = (d) => d >= (month.startDate || `${month.year}-${pad(month.month)}-01`) && d <= (month.endDate || `${month.year}-${pad(month.month)}-31`);
    if (!scheduledDate && month && goal.targetDate && goal.targetDate >= todayIso() && inMonth(goal.targetDate)) scheduledDate = goal.targetDate;
    if (!scheduledDate && !month) scheduledDate = todayIso();
    if (!scheduledDate) {
      try {
        const rec = await savepoint(() => this.recommendGoalDate(userId, month.year, month.month, goal.targetAmount, goal.fundingAccountId));
        if (rec?.recommendedDate) {
          scheduledDate = rec.recommendedDate;
        }
      } catch {
        // fallback
      }
      if (!scheduledDate) {
        const now = localNow();
        scheduledDate = `${month.year}-${pad(month.month)}-${pad(Math.min(28, now.getDate()))}`;
      }
    }

    let resolvedAccountId = payload.accountId || goal.fundingAccountId;
    if (resolvedAccountId) {
      const valid = await validateUserAccount({ userId, accountId: resolvedAccountId });
      if (!valid) resolvedAccountId = null;
    }

    const plan = {
      monthId: month?.id ?? null,
      name: goal.name,
      status: 'planned',
      amount: goal.targetAmount,
      plannedAmount: goal.targetAmount,
      date: scheduledDate,
      plannedDate: scheduledDate,
      accountId: resolvedAccountId
    };
    const openPlan = await db.query.transactions.findFirst({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.goalId, goal.id),
        inArray(s.transactions.status, ['planned', 'scheduled'])
      ),
      orderBy: [desc(s.transactions.createdAt)]
    });
    const [transaction] = openPlan
      ? await db.update(s.transactions)
        .set({ ...plan, updatedAt: new Date() })
        .where(eq(s.transactions.id, openPlan.id))
        .returning()
      : await db.insert(s.transactions).values({
        ...plan,
        userId,
        origin: 'goal',
        goalId: goal.id,
        category: payload.category || 'Goal',
        note: payload.note || `Scheduled Goal: ${goal.name}`,
        isIncome: false
      }).returning();

    const [updatedGoal] = await db.update(s.goals)
      .set({ status: 'scheduled', updatedAt: new Date() })
      .where(eq(s.goals.id, goal.id))
      .returning();

    return {
      transaction: serialize(transaction),
      item: serialize(transaction), // legacy alias
      goal: serialize(updatedGoal)
    };
  },

  /**
   * Alias for backward compatibility
   */
  async convertGoalToItem(userId, goalId, payload = {}) {
    return this.scheduleGoal(userId, goalId, payload);
  },

  /**
   * Updates an existing purchase goal. If it is scheduled, its open planned payment follows:
   * the name, amount and account change with the goal, except one the user has since
   * changed on the payment itself.
   */
  async updateGoal(userId, goalId, payload) {
    const existing = await db.query.goals.findFirst({
      where: and(eq(s.goals.id, goalId), eq(s.goals.userId, userId))
    });

    if (!existing) {
      throw new NotFoundError('Goal not found');
    }

    const updates = { updatedAt: new Date() };
    if (payload.name) updates.name = String(payload.name).trim();
    if (payload.targetAmount !== undefined) updates.targetAmount = Math.round(Number(payload.targetAmount));
    if (payload.priority !== undefined) updates.priority = Number(payload.priority);
    if (payload.targetDate !== undefined) updates.targetDate = payload.targetDate || null;
    if (payload.status) updates.status = payload.status;
    if (payload.fundingAccountId !== undefined) {
      if (payload.fundingAccountId) {
        const owned = await validateUserAccount({ userId, accountId: payload.fundingAccountId });
        if (!owned) throw new ValidationError('Choose one of your own accounts to fund this goal');
        updates.fundingAccountId = owned.id;
      } else {
        updates.fundingAccountId = null;
      }
    }

    const [updated] = await db.update(s.goals)
      .set(updates)
      .where(eq(s.goals.id, goalId))
      .returning();

    const openPlans = await db.query.transactions.findMany({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.goalId, goalId),
        inArray(s.transactions.status, ['planned', 'scheduled'])
      )
    });
    for (const plan of openPlans) {
      const follow = {};
      if (updated.name !== existing.name && plan.name === existing.name) follow.name = updated.name;
      if (updated.targetAmount !== existing.targetAmount && (plan.plannedAmount ?? plan.amount) === existing.targetAmount) {
        follow.amount = updated.targetAmount;
        follow.plannedAmount = updated.targetAmount;
      }
      if (updated.fundingAccountId && updated.fundingAccountId !== existing.fundingAccountId && plan.accountId === existing.fundingAccountId) {
        follow.accountId = updated.fundingAccountId;
      }
      if (Object.keys(follow).length > 0) {
        await db.update(s.transactions).set({ ...follow, updatedAt: new Date() }).where(eq(s.transactions.id, plan.id));
      }
    }

    return serialize(updated);
  },

  /**
   * Defers a goal to next month manually.
   */
  async deferGoal(userId, goalId) {
    const goal = await db.query.goals.findFirst({
      where: and(eq(s.goals.id, goalId), eq(s.goals.userId, userId))
    });

    if (!goal) {
      throw new NotFoundError('Goal not found');
    }

    if (!goal.monthId) {
      throw new ValidationError('This goal has no month, so it cannot move to the next one');
    }

    const currentMonth = await findMonthById(goal.monthId);
    if (!currentMonth) {
      throw new NotFoundError('Current month not found');
    }

    let nextYear = currentMonth.year;
    let nextMonthNum = currentMonth.month + 1;
    if (nextMonthNum > 12) {
      nextMonthNum = 1;
      nextYear += 1;
    }

    let nextMonth = await findMonth(userId, nextYear, nextMonthNum);

    if (!nextMonth) {
      const [created] = await db.insert(s.months).values({
        userId,
        year: nextYear,
        month: nextMonthNum,
        openingBalance: 0,
        incomeAmount: currentMonth.incomeAmount || 0,
        incomeCreditDate: currentMonth.incomeCreditDate || null,
        salaryAccountId: currentMonth.salaryAccountId || null,
        isSalaryCredited: false,
        salaryCreditedDate: null,
        safetyFloor: currentMonth.safetyFloor,
        unplannedAllowance: currentMonth.unplannedAllowance || 0,
        currencySymbol: currentMonth.currencySymbol
      }).returning();
      nextMonth = created;
    }

    const [updated] = await db.update(s.goals)
      .set({
        monthId: nextMonth.id,
        status: 'deferred',
        updatedAt: new Date()
      })
      .where(eq(s.goals.id, goal.id))
      .returning();

    return { message: 'Goal deferred to next month', goal: serialize(updated), nextMonth: serialize(nextMonth) };
  },

  /**
   * Reactivates a deferred goal.
   */
  async reactivateGoal(userId, goalId) {
    const goal = await db.query.goals.findFirst({
      where: and(eq(s.goals.id, goalId), eq(s.goals.userId, userId))
    });

    if (!goal) {
      throw new NotFoundError('Goal not found');
    }

    const [updated] = await db.update(s.goals)
      .set({
        status: 'active',
        deferredReason: null,
        updatedAt: new Date()
      })
      .where(eq(s.goals.id, goalId))
      .returning();

    return { message: 'Goal reactivated successfully', goal: serialize(updated) };
  },

  /**
   * Deletes a purchase goal.
   */
  async deleteGoal(userId, goalId) {
    const existing = await db.query.goals.findFirst({
      where: and(eq(s.goals.id, goalId), eq(s.goals.userId, userId))
    });

    if (!existing) {
      throw new NotFoundError('Goal not found');
    }

    await db.delete(s.goals).where(eq(s.goals.id, goalId));
    return { message: 'Goal deleted successfully' };
  },

  /**
   * Recommends a purchase date for a candidate goal amount.
   */
  async recommendGoalDate(userId, year, monthNum, amount, fundingSource = null) {
    const numAmount = Number(amount);
    if (isNaN(numAmount) || numAmount <= 0) {
      throw new ValidationError('Valid positive amount is required');
    }

    const month = await findMonth(userId, year, monthNum);

    if (!month) {
      throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    }

    const ctx = await loadRecommenderInputs(userId, month);
    const rec = recommendPurchaseDate(
      ctx.settings,
      ctx.items,
      ctx.period,
      numAmount,
      ctx.transactions,
      [],
      ctx.transfers,
      fundingSource || null
    );

    return rec;
  }
};

// Each of these writes several rows: run each call as one database transaction
// (db/index.js withTransaction), so a failure part-way leaves nothing half-done.
transactional(GoalExecution, [
  'createGoal',
  'scheduleGoal',
  'convertGoalToItem',
  'updateGoal',
  'deferGoal',
  'reactivateGoal',
  'deleteGoal'
]);
