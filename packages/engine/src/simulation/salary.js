import { clampDayToMonth } from '../calendar.js';
import { normalizeId } from './shared.js';

/**
 * The logged salary, when there is one, and the amount to count for it.
 */
export function findSalary({ settings, month, transactions, incomeAmount }) {
  // Check if an actual salary transaction exists or if salary is explicitly marked credited
  const isSalaryMarkedCredited = Boolean(settings.isSalaryCredited || month.isSalaryCredited);
  // The server marks a credited salary with origin 'salary' and the name
  // 'Monthly Salary' (see monthLifecycle / salaryCycleJob), so those count as
  // the salary too; otherwise it would be added again on top of the expected
  // salary event.
  const SALARY_NAMES = new Set(['monthly salary', 'expected monthly salary']);
  const isSettledTx = (tx) => tx.status !== 'cancelled' && tx.status !== 'planned';
  const salaryTx = (transactions || []).find((tx) => {
    if (tx.isSalary) return true;
    if (settings.salaryTransactionId && String(tx._id || tx.id) === String(settings.salaryTransactionId)) return true;
    if (month?.salaryTransactionId && String(tx._id || tx.id) === String(month.salaryTransactionId)) return true;
    if (tx.isIncome && String(tx.note || '').toLowerCase() === 'monthly salary') return true;
    if (tx.isIncome && String(tx.tag || '').toLowerCase() === 'salary' && incomeAmount > 0 && Math.round(Number(tx.amount)) === incomeAmount) return true;
    if (tx.isIncome && isSettledTx(tx) && tx.origin === 'salary') return true;
    if (tx.isIncome && isSettledTx(tx) && SALARY_NAMES.has(String(tx.name || '').trim().toLowerCase())) return true;
    return false;
  });

  const effectiveSalaryAmount = salaryTx && Number(salaryTx.amount) > 0
    ? Math.round(Number(salaryTx.amount))
    : incomeAmount;

  return { isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount };
}

/**
 * Adds the income event to rawEvents.
 */
export function addSalaryEvent({
  settings, incomeCreditDay, salaryBankAccountId, designatedSalaryBankId, currentDay, rawEvents,
  isSalaryMarkedCredited, salaryTx, effectiveSalaryAmount, cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate, domDay, dateDay } = cal;
  // 1. Generate Income Event
  if (effectiveSalaryAmount > 0) {
    let incomeDay = 1;
    let incomeDate = formatDate(year, monthNum, 1);
    const hasSalaryContext = Boolean(salaryBankAccountId || settings.salaryCreditedDate || settings.incomeCreditDate || isSalaryMarkedCredited || salaryTx);
    const defaultSalaryLabel = hasSalaryContext ? 'Salary' : 'Income';
    let incomeLabel = isSalaryMarkedCredited ? 'Salary (Credited)' : defaultSalaryLabel;
    const isActualSalary = Boolean(salaryTx || isSalaryMarkedCredited);

    if (salaryTx) {
      incomeDate = salaryTx.date || formatDate(year, monthNum, 1);
      incomeDay = getRelativeDay(incomeDate, year, monthNum);
      if (incomeDay > 0) incomeDay = clampDayToMonth(incomeDay, daysInMonth);
      incomeLabel = salaryTx.note ? `Salary: ${salaryTx.note}` : (incomeDay <= 0 ? `Salary (credited ${incomeDate})` : 'Salary (Credited)');
    } else if (settings.salaryCreditedDate && typeof settings.salaryCreditedDate === 'string' && settings.salaryCreditedDate.trim()) {
      incomeDate = settings.salaryCreditedDate.trim();
      const relDay = getRelativeDay(incomeDate, year, monthNum);
      incomeDay = relDay > 0 ? clampDayToMonth(relDay, daysInMonth) : relDay;
      incomeLabel = relDay <= 0 ? `Salary (credited ${incomeDate})` : (isSalaryMarkedCredited ? 'Salary (Credited)' : defaultSalaryLabel);
    } else if (settings.incomeCreditDate && typeof settings.incomeCreditDate === 'string' && settings.incomeCreditDate.trim()) {
      const parsedDate = settings.incomeCreditDate.trim();
      const firstOfMonth = formatDate(year, monthNum, 1);
      if (parsedDate < firstOfMonth) {
        incomeDay = getRelativeDay(parsedDate, year, monthNum);
        incomeDate = parsedDate;
        incomeLabel = `Salary (credited ${parsedDate})`;
      } else if (parsedDate === firstOfMonth) {
        incomeDay = 1;
        incomeDate = firstOfMonth;
        incomeLabel = isSalaryMarkedCredited ? 'Salary (Credited)' : defaultSalaryLabel;
      } else {
        incomeDay = dateDay(parsedDate);
        incomeDate = formatDate(year, monthNum, incomeDay);
        incomeLabel = isSalaryMarkedCredited ? 'Salary (Credited)' : defaultSalaryLabel;
      }
    } else {
      incomeDay = domDay(incomeCreditDay);
      incomeDate = formatDate(year, monthNum, incomeDay);
      incomeLabel = isSalaryMarkedCredited ? 'Salary (Credited)' : defaultSalaryLabel;
    }

    // Where salaries are logged as entries, one nobody has logged isn't money in hand, even
    // once its day has come: it is still to arrive, from tomorrow on (or, on the period's
    // last day, not in this period)
    const isStillExpected = Boolean(settings.salaryNeedsLogging) && !isActualSalary && currentDay !== null && currentDay >= 1 && incomeDay <= currentDay;
    if (isStillExpected) {
      incomeDay = currentDay + 1;
      incomeDate = formatDate(year, monthNum, incomeDay);
      incomeLabel = 'Salary (not logged yet)';
    }

    const salaryBankTarget = salaryTx?.bankAccountId
      ? normalizeId(salaryTx.bankAccountId)
      : (salaryBankAccountId || designatedSalaryBankId || null);

    if (incomeDay <= daysInMonth) rawEvents.push({
      day: incomeDay,
      date: incomeDate,
      label: incomeLabel,
      amount: effectiveSalaryAmount,
      priority: -Infinity,
      sourceIndex: -1,
      itemType: 'salary',
      isActual: isActualSalary,
      isSalary: true,
      transactionId: salaryTx ? (salaryTx.id || salaryTx._id || null) : null,
      itemId: null,
      accountType: salaryBankTarget ? 'bank' : null,
      bankAccountId: salaryBankTarget,
      walletId: salaryTx?.walletId ? normalizeId(salaryTx.walletId) : null
    });
  }
}
