import { eq, and, desc, asc } from 'drizzle-orm';
import { db, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { simulate, getSalaryWindowStatus } from '@budget/engine';
import { SalaryTemplateService } from '../services/salaryTemplateService.js';
import { loadGoalsForUser } from './simulationService.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { serialize } from '../utils/serializer.js';
import { pad, attachAccountOpeningsToMonth, salaryTxCondition, isNextCycleCredit, openingsAfter } from './monthHelpers.js';
import { validateUserAccount } from '../services/accountValidation.js';
import { getSalaryWindow, assertInWindow, expectedPayday, addDays } from './salaryWindow.js';
import { carryPlansIntoCycle, moveUnpaidPlans, repeatMonthlyPlans } from './recurringPlans.js';
import { grownMinimumBalance, inheritedMinimumBalance } from './minimumBalance.js';
import { localNow } from '../utils/clock.js';

/**
 * Month transitions: crediting the salary and rolling over to the next month.
 * Merged into MonthLifecycle, so callers use MonthLifecycle.<method>().
 */
export const MonthTransitions = {
  /**
   * Books a salary credited in next month's window (e.g. Nov 30) into next month,
   * creating that month when it does not exist yet, closing the previous cycle,
   * and carrying over balances, recurring plans, and deferred goals.
   */
  async bookNextCycleSalary(userId, month, { date, amount, accountId, safetyFloor }) {
    const nextYear = month.month === 12 ? month.year + 1 : month.year;
    const nextMonthNum = month.month === 12 ? 1 : month.month + 1;
    const findNext = () => db.query.months.findFirst({
      where: and(eq(s.months.userId, userId), eq(s.months.year, nextYear), eq(s.months.month, nextMonthNum))
    });

    const [template, userSettings] = await Promise.all([
      SalaryTemplateService.getActiveTemplate(userId),
      db.query.settings.findFirst({ where: eq(s.settings.userId, userId) })
    ]);
    const creditDay = template?.expectedCreditDay || userSettings?.defaultIncomeCreditDay || Number(date.split('-')[2]) || 1;
    const nextEndDate = addDays(expectedPayday(date, creditDay), -1);

    // Snapshot ending balances from the previous cycle for carryover (keep prior month open
    // if it is still within its calendar period so edits/backdated entries remain allowed).
    const carriedOver = await openingsAfter(userId, month);
    const minimumBalance = safetyFloor ?? await grownMinimumBalance(userId, month);

    const prevDay = addDays(date, -1);
    const prevEndDate = (!month.startDate || prevDay >= month.startDate) ? prevDay : (month.endDate || date);
    if (!month.isClosed && month.endDate !== prevEndDate) {
      await db.update(s.months)
        .set({ endDate: prevEndDate, updatedAt: new Date() })
        .where(eq(s.months.id, month.id));
    }

    let next = await findNext();
    if (!next) {
      await this.createMonth(userId, {
        year: nextYear,
        month: nextMonthNum,
        incomeAmount: amount,
        incomeCreditDate: date,
        safetyFloor: minimumBalance,
        unplannedAllowance: month.unplannedAllowance,
        currencySymbol: month.currencySymbol,
        salaryAccountId: accountId,
        carryoverBalance: true
      });
      next = await findNext();
    } else {
      // Carry over balances into existing unpopulated next month
      await db.update(s.months)
        .set({ openingBalance: carriedOver.total, updatedAt: new Date() })
        .where(eq(s.months.id, next.id));
      await db.delete(s.monthAccountOpenings).where(eq(s.monthAccountOpenings.monthId, next.id));
      for (const op of carriedOver.accounts) {
        await db.insert(s.monthAccountOpenings).values({ monthId: next.id, accountId: op.accountId, amount: op.amount });
      }
    }
    if (next.isClosed) {
      throw new ValidationError(`Cannot credit salary into ${nextYear}-${pad(nextMonthNum)}: that period is closed.`);
    }

    const salaryAccountId = accountId || next.salaryAccountId;
    const existingTx = await db.query.transactions.findFirst({
      where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, next.id), salaryTxCondition())
    });
    if (existingTx) {
      await db.update(s.transactions)
        .set({ amount, date, status: 'successful', accountId: salaryAccountId || existingTx.accountId, updatedAt: new Date() })
        .where(eq(s.transactions.id, existingTx.id));
    } else if (amount > 0) {
      await db.insert(s.transactions).values({
        userId,
        monthId: next.id,
        name: 'Monthly Salary',
        status: 'successful',
        origin: 'salary',
        note: 'Monthly Salary',
        category: 'Salary',
        amount,
        date,
        isIncome: true,
        accountId: salaryAccountId || null
      });
    }

    const [updatedNext] = await db.update(s.months)
      .set({
        startDate: (!next.startDate || date < next.startDate) ? date : next.startDate,
        endDate: next.endDate || nextEndDate,
        incomeAmount: amount,
        incomeCreditDate: date,
        salaryCreditedDate: date,
        isSalaryCredited: true,
        // Correcting a salary already logged keeps what the user has set since
        safetyFloor: safetyFloor ?? (next.isSalaryCredited ? next.safetyFloor : minimumBalance),
        salaryAccountId: salaryAccountId || null,
        updatedAt: new Date()
      })
      .where(eq(s.months.id, next.id))
      .returning();

    await carryPlansIntoCycle(userId, month, updatedNext);
    await db.update(s.goals)
      .set({ monthId: updatedNext.id, updatedAt: new Date() })
      .where(and(eq(s.goals.monthId, month.id), eq(s.goals.status, 'deferred')));

    return updatedNext;
  },

  /**
   * One-click salary credit recording.
   */
  async creditSalary(userId, year, monthNum, options = {}) {
    const rawMonth = await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, year),
        eq(s.months.month, monthNum)
      )
    });
    if (!rawMonth) throw new NotFoundError(`Month ${year}-${monthNum} not found`);
    if (rawMonth.isClosed) {
      throw new ValidationError('Cannot credit salary in a closed review period. Review periods are strictly read-only.');
    }

    // The minimum balance the user chose with this salary; without one it grows by what is left over
    const chosenFloor = typeof options.safetyFloor === 'number' ? Math.round(options.safetyFloor) : undefined;

    // The next salary goes in its window: payday ± 5 days after the last one (a late one is confirmed).
    // The first salary, logged at setup, has no window.
    const win = await getSalaryWindow(userId);
    if (win) assertInWindow(win, options.date || win.today, Boolean(options.late));

    // This cycle's salary is already in: a new credit is the next payday's salary
    if (rawMonth.isSalaryCredited) {
      const template = await SalaryTemplateService.getActiveTemplate(userId);
      if (template?.periodType === 'salary_cycle') {
        return this.creditNextCycleSalary(userId, rawMonth, template, options);
      }
    }

    const month = await attachAccountOpeningsToMonth(rawMonth);

    const now = localNow();
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    const allAccounts = await db.query.accounts.findMany({
      where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)),
      orderBy: [desc(s.accounts.isPrimary), asc(s.accounts.createdAt)]
    });
    const bankAccounts = allAccounts.filter(a => a.type === 'bank');
    const wallets = allAccounts.filter(a => a.type === 'wallet');

    const targetBank = (month.salaryAccountId ? allAccounts.find(b => String(b.id) === String(month.salaryAccountId)) : null) ||
                       allAccounts.find(b => b.isPrimary) ||
                       allAccounts[0];

    const salaryAmt = Number(options.amount || month.incomeAmount || 0);
    const creditDate = options.date || todayStr;

    const windowStatus = getSalaryWindowStatus(
      {
        year,
        month: monthNum,
        incomeAmount: month.incomeAmount,
        incomeCreditDate: month.incomeCreditDate,
        incomeCreditDay: month.incomeCreditDate ? parseInt(month.incomeCreditDate.split('-')[2], 10) : 1,
        salaryBankAccountId: month.salaryAccountId
      },
      now
    );

    if (month.isSalaryCredited && windowStatus.isLocked) {
      throw new ValidationError('Salary credit is locked outside the active 10-day salary window');
    }

    // Credited in next month's window: it pays next month; this month keeps its own salary.
    if (await isNextCycleCredit(userId, rawMonth, creditDate)) {
      const next = await this.bookNextCycleSalary(userId, rawMonth, {
        date: creditDate,
        amount: salaryAmt,
        accountId: targetBank && targetBank.type !== 'credit_card' ? targetBank.id : null,
        safetyFloor: chosenFloor
      });
      return { ...(await this.getMonthDetails(userId, year, monthNum)), success: true, advancedMonth: serialize(next) };
    }

    // Before the salary is in, and before crediting can close the month: the next one inherits it
    if (chosenFloor !== undefined || !rawMonth.isSalaryCredited) {
      await db.update(s.months)
        .set({ safetyFloor: chosenFloor ?? await grownMinimumBalance(userId, rawMonth) })
        .where(eq(s.months.id, month.id));
    }

    let salaryTx = await db.query.transactions.findFirst({
      where: and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.monthId, month.id),
        salaryTxCondition()
      )
    });

    if (salaryTx) {
      if (salaryAmt > 0) {
        const [updatedTx] = await db.update(s.transactions)
          .set({
            amount: salaryAmt,
            date: creditDate,
            accountId: targetBank ? targetBank.id : salaryTx.accountId,
            updatedAt: new Date()
          })
          .where(eq(s.transactions.id, salaryTx.id))
          .returning();
        salaryTx = updatedTx;
      }
    } else if (salaryAmt > 0) {
      const [newTx] = await db.insert(s.transactions).values({
        userId,
        monthId: month.id,
        amount: salaryAmt,
        date: creditDate,
        name: 'Monthly Salary',
        origin: 'salary',
        status: 'successful',
        note: 'Monthly Salary',
        category: 'Salary',
        accountId: targetBank ? targetBank.id : null,
        isIncome: true
      }).returning();
      salaryTx = newTx;
    }

    let advanceResult = null;
    if (salaryTx) {
      advanceResult = await SalaryTemplateService.onSalaryCredited(userId, salaryTx, creditDate, { advance: true, ...options });
    }

    const [template, userSettings] = await Promise.all([
      SalaryTemplateService.getActiveTemplate(userId),
      db.query.settings.findFirst({ where: eq(s.settings.userId, userId) })
    ]);
    const creditDay = template?.expectedCreditDay || userSettings?.defaultIncomeCreditDay || Number(creditDate.split('-')[2]) || 1;
    const expectedEndDate = addDays(expectedPayday(creditDate, creditDay), -1);

    const [updatedMonth] = await db.update(s.months)
      .set({
        startDate: month.startDate || creditDate,
        endDate: month.endDate || expectedEndDate,
        isSalaryCredited: true,
        salaryCreditedDate: creditDate,
        salaryAccountId: (targetBank && !month.salaryAccountId) ? targetBank.id : month.salaryAccountId,
        updatedAt: new Date()
      })
      .where(eq(s.months.id, month.id))
      .returning();

    const fullMonth = await attachAccountOpeningsToMonth(updatedMonth);

    const [items, transactions, transfers] = await Promise.all([
      db.query.items.findMany({
        where: and(eq(s.items.userId, userId), eq(s.items.monthId, month.id)),
        orderBy: [asc(s.items.priority), asc(s.items.createdAt)]
      }),
      db.query.transactions.findMany({
        where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, month.id)),
        orderBy: [asc(s.transactions.date), asc(s.transactions.createdAt)]
      }),
      db.query.transfers.findMany({
        where: and(eq(s.transfers.userId, userId), eq(s.transfers.monthId, month.id)),
        orderBy: [asc(s.transfers.date), asc(s.transfers.createdAt)]
      })
    ]);

    const goalsForSim = await loadGoalsForUser(userId);
    const simulation = simulate(
      {
        openingBalance: fullMonth.openingBalance,
        incomeAmount: fullMonth.incomeAmount,
        incomeCreditDate: fullMonth.incomeCreditDate,
        incomeCreditDay: fullMonth.incomeCreditDate ? parseInt(fullMonth.incomeCreditDate.split('-')[2], 10) : 1,
        salaryBankAccountId: fullMonth.salaryAccountId,
        isSalaryCredited: true,
        salaryCreditedDate: fullMonth.salaryCreditedDate,
        safetyFloor: fullMonth.safetyFloor,
        unplannedAllowance: fullMonth.unplannedAllowance || 0,
        currentDay: now.getDate(),
        scale: 100,
        accounts: { bankAccounts: serialize(bankAccounts), wallets: serialize(wallets) },
        accountOpeningBalances: fullMonth.accountOpeningBalances || [],
        transfers: serialize(transfers)
      },
      serialize(items),
      { year, month: monthNum },
      serialize(transactions),
      goalsForSim,
      serialize(transfers)
    );

    return {
      success: true,
      month: serialize(fullMonth),
      advancedMonth: advanceResult?.nextMonth ? serialize(advanceResult.nextMonth) : null,
      transaction: serialize(salaryTx),
      simulation,
      items: serialize(items),
      transactions: serialize(transactions),
      transfers: serialize(transfers),
      bankAccounts: serialize(bankAccounts),
      wallets: serialize(wallets)
    };
  },

  /**
   * The next payday's salary on a salary cycle whose own salary is already in:
   * the cycle ends the day before it, the next cycle starts on it and holds it.
   * It can arrive up to 10 days early (a payday on a weekend or holiday).
   */
  async creditNextCycleSalary(userId, month, template, options = {}) {
    if (!month.endDate) throw new ValidationError('This cycle has no end date, so the next payday is unknown');
    const now = localNow();
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const date = options.date || todayStr;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError('Salary date must be YYYY-MM-DD');

    // creditSalary has checked the date against the salary window
    const lastCredit = month.salaryCreditedDate || month.incomeCreditDate || month.startDate;
    if (lastCredit && date <= lastCredit) throw new ValidationError("This cycle's salary is already logged on a later date");
    if (date > todayStr) throw new ValidationError('A salary cannot be logged before it arrives');

    const amount = Math.round(Number(options.amount || template.amount || month.incomeAmount || 0));
    if (!(amount > 0)) throw new ValidationError('A positive salary amount is required');

    const accountId = options.bankAccountId || options.accountId || template.receivingAccountId || month.salaryAccountId;
    if (!accountId) throw new ValidationError('Choose the account the salary was paid into');
    const account = await validateUserAccount({ userId, accountId });
    if (!account) throw new ValidationError('Choose one of your own accounts for the salary');
    if (account.type === 'credit_card') throw new ValidationError('Salary cannot be paid into a credit card');

    const minimumBalance = typeof options.safetyFloor === 'number'
      ? Math.round(options.safetyFloor)
      : await grownMinimumBalance(userId, month);

    // Close this cycle the day before and open the next one on the salary date
    const advance = await SalaryTemplateService.onSalaryCredited(
      userId, { monthId: month.id, amount: month.incomeAmount }, date, { advance: true }
    );
    const next = advance?.nextMonth;
    if (!next?.id) throw new ValidationError('Could not start the next salary cycle');

    const [transaction] = await db.insert(s.transactions).values({
      userId,
      monthId: next.id,
      amount,
      date,
      name: 'Monthly Salary',
      origin: 'salary',
      status: 'successful',
      note: 'Monthly Salary',
      category: 'Salary',
      accountId,
      isIncome: true
    }).returning();

    const [credited] = await db.update(s.months)
      .set({ isSalaryCredited: true, salaryCreditedDate: date, incomeAmount: amount, salaryAccountId: accountId, safetyFloor: minimumBalance, updatedAt: new Date() })
      .where(eq(s.months.id, next.id))
      .returning();

    const closed = await db.query.months.findFirst({ where: eq(s.months.id, month.id) });
    return {
      success: true,
      month: serialize(await attachAccountOpeningsToMonth(closed)),
      advancedMonth: serialize(await attachAccountOpeningsToMonth(credited)),
      transaction: serialize(transaction),
      // What the new cycle got from this one's plans
      carried: {
        moved: serialize(advance.carried?.moved || []),
        dropped: serialize(advance.carried?.dropped || []),
        repeated: serialize(advance.carried?.repeated || [])
      }
    };
  },

  /**
   * Starts the next month: account balances, unpaid one-time plans (if asked) and monthly plans carry over.
   */
  async rolloverMonth(userId, currentYear, currentMonthNum, options = {}) {
    const rawCurrentMonth = await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, currentYear),
        eq(s.months.month, currentMonthNum)
      )
    });

    if (!rawCurrentMonth) {
      throw new NotFoundError(`Current month ${currentYear}-${currentMonthNum} not found`);
    }

    const currentMonth = await attachAccountOpeningsToMonth(rawCurrentMonth);

    const [currentItems, currentTransactions, allAccounts] = await Promise.all([
      db.query.items.findMany({ where: and(eq(s.items.userId, userId), eq(s.items.monthId, currentMonth.id)) }),
      db.query.transactions.findMany({ where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, currentMonth.id)) }),
      db.query.accounts.findMany({ where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)) })
    ]);

    const bankAccounts = allAccounts.filter(a => a.type === 'bank');
    const wallets = allAccounts.filter(a => a.type === 'wallet');

    const rolloverGoals = await loadGoalsForUser(userId);

    let nextYear = currentYear;
    let nextMonthNum = currentMonthNum + 1;
    if (nextMonthNum > 12) {
      nextMonthNum = 1;
      nextYear += 1;
    }

    let nextMonth = await db.query.months.findFirst({
      where: and(
        eq(s.months.userId, userId),
        eq(s.months.year, nextYear),
        eq(s.months.month, nextMonthNum)
      )
    });

    const carryBalance = Boolean(options.carryBalance);
    const rolloverUnpaidItems = Boolean(options.rolloverUnpaidOneTimeItems);

    const carried = carryBalance ? await openingsAfter(userId, currentMonth) : { total: 0, accounts: [] };
    const newOpeningBalance = carried.total;
    const nextAccountOpeningBalances = carried.accounts;

    let nextIncomeCreditDate = null;
    if (currentMonth.incomeCreditDate) {
      const dayPart = currentMonth.incomeCreditDate.split('-')[2] || '01';
      nextIncomeCreditDate = `${nextYear}-${pad(nextMonthNum)}-${dayPart}`;
    }

    if (!nextMonth) {
      const userSettings = await db.query.settings.findFirst({ where: eq(s.settings.userId, userId) });
      const nextFloor = typeof options.safetyFloor === 'number'
        ? Math.round(options.safetyFloor)
        : inheritedMinimumBalance(currentMonth, userSettings);
      const [createdMonth] = await db.insert(s.months).values({
        userId,
        year: nextYear,
        month: nextMonthNum,
        openingBalance: newOpeningBalance,
        incomeAmount: currentMonth.incomeAmount,
        incomeCreditDate: nextIncomeCreditDate,
        salaryAccountId: currentMonth.salaryAccountId || null,
        safetyFloor: nextFloor,
        unplannedAllowance: currentMonth.unplannedAllowance || 0,
        currencySymbol: currentMonth.currencySymbol
      }).returning();

      for (const op of nextAccountOpeningBalances) {
        await db.insert(s.monthAccountOpenings).values({
          monthId: createdMonth.id,
          accountId: op.accountId,
          amount: op.amount
        });
      }
      nextMonth = await attachAccountOpeningsToMonth(createdMonth);
    } else if (carryBalance) {
      await db.update(s.months)
        .set({
          openingBalance: newOpeningBalance,
          salaryAccountId: currentMonth.salaryAccountId || nextMonth.salaryAccountId,
          updatedAt: new Date()
        })
        .where(eq(s.months.id, nextMonth.id));

      await db.delete(s.monthAccountOpenings).where(eq(s.monthAccountOpenings.monthId, nextMonth.id));
      for (const op of nextAccountOpeningBalances) {
        await db.insert(s.monthAccountOpenings).values({
          monthId: nextMonth.id,
          accountId: op.accountId,
          amount: op.amount
        });
      }
      nextMonth = await attachAccountOpeningsToMonth({ ...nextMonth, openingBalance: newOpeningBalance });
    }

    // Plans live in transactions; an items row is an older plan, or the older copy of one
    const plannedAs = new Map();
    for (const t of currentTransactions) {
      for (const id of [t.plannedItemId, t.legacyItemId]) if (id) plannedAs.set(id, t);
    }
    const itemsById = new Map(currentItems.map((i) => [i.id, i]));
    if (rolloverUnpaidItems) {
      const isMonthly = (t) => Boolean(t.recurrence) || itemsById.get(t.plannedItemId || t.legacyItemId)?.type === 'recurring';
      await moveUnpaidPlans(userId, currentTransactions.filter((t) => t.status === 'planned' && !isMonthly(t)), nextMonth);
    }
    const lastDay = new Date(Date.UTC(nextYear, nextMonthNum, 0)).getUTCDate();
    await repeatMonthlyPlans(userId, nextMonth, {
      start: nextMonth.startDate || `${nextYear}-${pad(nextMonthNum)}-01`,
      end: nextMonth.endDate || `${nextYear}-${pad(nextMonthNum)}-${pad(lastDay)}`
    });

    // Copy FIXED recurring items
    const recurringItems = currentItems.filter((i) => i.type === 'recurring' && i.isFixed === true && !plannedAs.get(i.id)?.recurrence);
    const existingNextItems = await db.query.items.findMany({
      where: and(
        eq(s.items.userId, userId),
        eq(s.items.monthId, nextMonth.id),
        eq(s.items.type, 'recurring')
      )
    });

    const existingNames = new Set(existingNextItems.map((i) => `${i.name}-${i.date}`));

    for (const item of recurringItems) {
      const dayPart = item.date ? item.date.split('-')[2] : '01';
      const nextDate = `${nextYear}-${pad(nextMonthNum)}-${dayPart}`;
      if (!existingNames.has(`${item.name}-${nextDate}`)) {
        await db.insert(s.items).values({
          userId,
          monthId: nextMonth.id,
          type: 'recurring',
          name: item.name,
          category: item.category || 'General',
          priority: item.priority,
          amount: item.amount,
          date: nextDate,
          isFixed: true,
          isPaid: false,
          accountId: item.accountId || null
        });
      }
    }

    // Rollover unpaid one-time items if requested
    if (rolloverUnpaidItems) {
      const unpaidOneTimeItems = currentItems.filter((i) => i.type === 'one-time' && i.isPaid === false && !plannedAs.has(i.id));
      for (const item of unpaidOneTimeItems) {
        const dayPart = item.date ? item.date.split('-')[2] : '01';
        const nextDate = `${nextYear}-${pad(nextMonthNum)}-${pad(Math.min(28, parseInt(dayPart, 10) || 1))}`;
        await db.insert(s.items).values({
          userId,
          monthId: nextMonth.id,
          type: 'one-time',
          name: item.name,
          category: item.category || 'General',
          priority: item.priority,
          amount: item.amount,
          date: nextDate,
          isPaid: false,
          accountId: item.accountId || null
        });
      }
    }

    const [allNextItems, nextTransactions] = await Promise.all([
      db.query.items.findMany({ where: and(eq(s.items.userId, userId), eq(s.items.monthId, nextMonth.id)) }),
      db.query.transactions.findMany({ where: and(eq(s.transactions.userId, userId), eq(s.transactions.monthId, nextMonth.id)) })
    ]);

    const nextSimulation = simulate(
      {
        openingBalance: nextMonth.openingBalance,
        incomeAmount: nextMonth.incomeAmount,
        incomeCreditDate: nextMonth.incomeCreditDate,
        incomeCreditDay: nextMonth.incomeCreditDate ? parseInt(nextMonth.incomeCreditDate.split('-')[2], 10) : 1,
        salaryBankAccountId: nextMonth.salaryAccountId,
        safetyFloor: nextMonth.safetyFloor,
        unplannedAllowance: nextMonth.unplannedAllowance || 0,
        scale: 100,
        accounts: { bankAccounts: serialize(bankAccounts), wallets: serialize(wallets) },
        accountOpeningBalances: nextMonth.accountOpeningBalances || [],
        transfers: []
      },
      serialize(allNextItems),
      { year: nextYear, month: nextMonthNum },
      serialize(nextTransactions),
      rolloverGoals,
      []
    );

    return {
      month: serialize(nextMonth),
      items: serialize(allNextItems),
      transactions: serialize(nextTransactions),
      simulation: nextSimulation
    };
  }
};

// Each of these writes several rows: run each call as one database transaction
// (db/index.js withTransaction), so a failure part-way leaves nothing half-done.
transactional(MonthTransitions, [
  'bookNextCycleSalary',
  'creditSalary',
  'creditNextCycleSalary',
  'rolloverMonth'
]);
