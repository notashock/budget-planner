export { simulate, deriveTransactionState, summarizeLowPoints, isDiscretionarySpend } from './simulator.js';
export { PASS_THROUGH_ORIGINS, isPassThrough, passThroughCashSign, passThroughDeltas } from './simulatorParts.js';
export { scoreCardPayability, projectCycleSpend, splitCardDebt, unbilledPayoff, coverBill, payabilityScore, bandFor, daysBetween, PAYABILITY_BANDS } from './cardPayability.js';
export { calculateFuelEfficiency } from './fuelLog.js';
export { splitSavings, describeSavings, describeAccountSavings, getSavingsReason } from './savings.js';
export { growMinimumBalance, MINIMUM_BALANCE_STEP } from './minimumBalance.js';
export { buildBreakdown, getChange, listEntries } from './breakdown.js';
export { DEFAULT_SPEND_CATEGORIES, INCOME_WORDS, trainCategoryModel, learnCategory, predictCategory } from './categoryModel.js';
export { predictPayday, forecastPayday, getSalaryReminder, getSpendCaption, SALARY_REMINDER_DAYS } from './payday.js';
export { DETECTION_KINDS, detectionFeatures, trainDetectionModel, learnDetection, predictDetection } from './detectionModel.js';
export { trainPaymentModel, recallPayment, predictFromHabits } from './paymentCategory.js';
export { tidyPayee } from './payeeName.js';
export { listPastCycles } from './pastCycles.js';
export { getNetWorth } from './netWorth.js';
export { measureHolding, splitSale } from './holdings.js';
export { HOLDING_KINDS, HOLDING_TYPES, buildBalanceSheet, describeSheet, getLoggedInvestments, isInvestmentEntry, listLoggedInvestments } from './balanceSheet.js';
export { FOOD_CATEGORY, PLAN_RULES, getEmergencyFund, getFundInputs, getMoneyMonth, getMoneyMonths, getMoneyPart, getMoneyPattern, getShownMonth, planMoney } from './moneyPlan.js';
export { getRefundedAmount, getRefundableRemaining, isLinkedRefund, linkRefunds, nestRefunds } from './refunds.js';
export { recommendPurchaseDate, evaluateGoalsWithReservation, unplannedDailyRate } from './recommender.js';
export { getDaysInMonth, clampDayToMonth, formatDate, getRelativeDay, getDateFromRelativeDay, getSalaryWindowStatus, formatPeriodLabel } from './calendar.js';
export { calculateIrregularMetrics, calculatePeriodBoundaries, getNextPeriodBoundaries, isPeriodExpired, isFuturePeriod } from './incomeEngine.js';
export {
  buildCashAllocation,
  getNetPosition,
  isInvestment,
  splitInvestments,
  splitPaidAndPlanned,
  getAllowancePace,
  getUpcomingOutflows,
  groupSpendByCategory,
  getRunwayBand,
  getHeadroom,
  getGoalMonthlyReserve,
  getMonthVerdict,
  getUnifiedVerdict
} from './planInsights.js';

/**
 * Currency conversion and formatting utilities.
 */

export function toMinorUnits(major, scale = 100) {
  return Math.round(Number(major || 0) * scale);
}

export function toMajorUnits(minor, scale = 100) {
  return Number(minor || 0) / scale;
}

// Built once: making a formatter costs far more than using it.
const INDIAN_NUMBERS = Object.fromEntries([0, 2].map((digits) => [
  digits,
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })
]));

/**
 * Formats minor units as currency with Indian digit grouping.
 * @param {number} minor
 * @param {string} [symbol='₹']
 * @param {number} [scale=100]
 * @param {{ decimals?: 0 | 2 | 'auto' }} [options]
 *   2 (default): always show paise, for lists and the ledger.
 *   0: whole rupees (rounded), for headline figures and totals.
 *   'auto': drop paise only when the amount is a whole number of rupees.
 */
export function formatCurrency(minor, symbol = '₹', scale = 100, options = {}) {
  const major = toMajorUnits(minor, scale);
  const { decimals = 2 } = options || {};
  const digits = decimals === 'auto'
    ? (Number.isInteger(Math.round(Math.abs(major) * 100) / 100) ? 0 : 2)
    : (decimals === 0 ? 0 : 2);
  const formatted = INDIAN_NUMBERS[digits].format(Math.abs(major));
  const sign = major < 0 && formatted.replace(/[0,.]/g, '') !== '' ? '−' : '';
  return `${sign}${symbol}${formatted}`;
}

/** Whole-rupee headline figure (rounded). */
export function formatCurrencyWhole(minor, symbol = '₹', scale = 100) {
  return formatCurrency(minor, symbol, scale, { decimals: 0 });
}

// Plain names: toLocaleDateString builds a new formatter on every call, which
// was most of the time a long transaction list took to open.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Formats ISO date 'YYYY-MM-DD' into short readable format (e.g. 'Fri, 18 Sep' or '18 Sep').
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @param {boolean} [includeWeekday=true]
 * @returns {string}
 */
export function formatDisplayDate(dateStr, includeWeekday = true) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;

  const year = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const day = parseInt(parts[2], 10);

  const date = new Date(Date.UTC(year, month - 1, day));
  // Indian day-month order, built from parts so every browser agrees
  const dayMonth = `${day} ${MONTHS[date.getUTCMonth()] ?? 'Invalid Date'}`;
  return includeWeekday ? `${WEEKDAYS[date.getUTCDay()] ?? 'Invalid Date'}, ${dayMonth}` : dayMonth;
}

/**
 * The time to show next to an entry's date, in the device's time zone: '8:34 AM' when it was
 * logged on that date, 'logged 23 Nov, 3:05 PM' when it was added on a later day. Empty when
 * no time is known, or the row is older than its date (it was planned ahead).
 * @param {{ date?: string, loggedAt?: string|null }} entry
 * @returns {string}
 */
export function formatEntryTime(entry) {
  const at = entry?.loggedAt ? new Date(entry.loggedAt) : null;
  if (!at || Number.isNaN(at.getTime()) || !entry.date) return '';
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  if (day < entry.date) return '';
  const hours = at.getHours();
  const time = `${hours % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
  return day === entry.date ? time : `logged ${formatDisplayDate(day, false)}, ${time}`;
}
