/**
 * Calendar utilities for budget calculations.
 * Pure functions with zero system clock or timezone dependencies.
 */

/**
 * Returns the number of days in a given calendar month (1-indexed month: 1 = Jan, 12 = Dec).
 * @param {number} year - Full year (e.g. 2026)
 * @param {number} month - Month (1 - 12)
 * @returns {number} Days in month (28, 29, 30, or 31)
 */
export function getDaysInMonth(year, month) {
  // Using Date.UTC to prevent any local timezone offsets
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Clamps a day of month to the valid range for that specific month.
 * Handles short months deterministically (e.g. day 31 in Feb becomes 28/29).
 * @param {number} day - Target day of month (1 - 31)
 * @param {number} daysInMonth - Number of days in the month
 * @returns {number} Clamped day (1 - daysInMonth)
 */
export function clampDayToMonth(day, daysInMonth) {
  if (day < 1) return 1;
  return Math.min(Math.floor(day), daysInMonth);
}

/**
 * Formats year, month, and day into ISO date string 'YYYY-MM-DD'.
 * @param {number} year
 * @param {number} month (1 - 12)
 * @param {number} day (1 - 31)
 * @returns {string}
 */
export function formatDate(year, month, day) {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Computes the relative day offset for a given ISO date string relative to Day 1 of the planned month.
 * If the date is in the planned month, returns the day number (1 - daysInMonth).
 * If the date is before Day 1 of the planned month, returns a negative relative offset:
 * e.g., for October 2026: '2026-09-30' -> -1, '2026-09-29' -> -2.
 * @param {string} dateStr - 'YYYY-MM-DD'
 * @param {number} year - Planned month year
 * @param {number} monthNum - Planned month number (1 - 12)
 * @returns {number} Relative day index (e.g. -2, -1, 1, 2, ... 31)
 */
export function getRelativeDay(dateStr, year, monthNum) {
  if (!dateStr || typeof dateStr !== 'string') return 1;
  const parts = dateStr.trim().split('-');
  if (parts.length < 3) return 1;
  const y = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  const d = parseInt(parts[2], 10);
  if (isNaN(y) || isNaN(m) || isNaN(d)) return 1;

  if (y === year && m === monthNum) {
    return d;
  }

  // Calculate day difference relative to Day 1 of (year, monthNum)
  const firstOfMonth = Date.UTC(year, monthNum - 1, 1);
  const targetDate = Date.UTC(y, m - 1, d);
  const diffDays = Math.round((targetDate - firstOfMonth) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) {
    return diffDays === 0 ? 1 : diffDays;
  }
  return d;
}

/**
 * Returns the ISO date string 'YYYY-MM-DD' for a relative day index.
 * e.g. for Oct 2026: relativeDay = -1 -> '2026-09-30', relativeDay = 1 -> '2026-10-01'.
 * @param {number} relativeDay
 * @param {number} year
 * @param {number} monthNum
 * @returns {string}
 */
export function getDateFromRelativeDay(relativeDay, year, monthNum) {
  if (relativeDay >= 1) {
    return formatDate(year, monthNum, relativeDay);
  }
  const d = new Date(Date.UTC(year, monthNum - 1, 1));
  d.setUTCDate(d.getUTCDate() + relativeDay);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return formatDate(y, m, day);
}

/**
 * Calculates the active 10-day salary logging window and lock status.
 * Window: 5 days before the last date of the respective month through 5 days after (inclusive).
 * 
 * @param {object} month - { year, month, incomeAmount, incomeCreditDay, salaryCreditedDate, salaryBankAccountId }
 * @param {string|Date} [currentDate] - Current date to evaluate against (defaults to now)
 * @returns {object} { isLocked, isUnconfigured, windowStartDate, windowEndDate, expectedDate, reason, tooltip }
 */
export function getSalaryWindowStatus(month, currentDate) {
  if (!month || !month.year || !month.month) {
    return { isLocked: false, isUnconfigured: true, isMidMonthSetup: false, tooltip: 'No active month' };
  }

  const year = month.year;
  const monthNum = month.month; // 1-indexed

  // Strict 10-day rollover window:
  // 5 days before Day 1 of target month through Day 5 of target month
  const windowStart = new Date(Date.UTC(year, monthNum - 1, 1 - 5, 0, 0, 0, 0));
  const windowEnd = new Date(Date.UTC(year, monthNum - 1, 5, 23, 59, 59, 999));

  // Parse comparison date
  let now;
  if (currentDate) {
    if (typeof currentDate === 'string') {
      const p = currentDate.trim().split('-');
      if (p.length === 3) {
        now = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10), 12, 0, 0));
      } else {
        now = new Date(currentDate);
      }
    } else {
      now = new Date(currentDate);
    }
  } else {
    const today = new Date();
    now = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 12, 0, 0));
  }

  const startStr = formatDate(windowStart.getUTCFullYear(), windowStart.getUTCMonth() + 1, windowStart.getUTCDate());
  const endStr = formatDate(windowEnd.getUTCFullYear(), windowEnd.getUTCMonth() + 1, windowEnd.getUTCDate());

  const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const formatFriendly = (d) => `${d.getUTCDate()} ${monthsShort[d.getUTCMonth()]}`;

  const friendlyStart = formatFriendly(windowStart);
  const friendlyEnd = formatFriendly(windowEnd);

  // Initial configuration exemption: if salary is not configured yet (or income is 0), allow setup anytime
  const isConfigured = Boolean(
    month.incomeAmount && Number(month.incomeAmount) > 0 &&
    month.salaryBankAccountId
  );

  if (!isConfigured) {
    const isMidMonthSetup = now.getTime() > windowEnd.getTime();
    const tooltip = isMidMonthSetup
      ? `Configure monthly salary (mid-month setup will lock immediately until next month-end)`
      : `Configure monthly salary`;
    return {
      isLocked: false,
      isUnconfigured: true,
      isMidMonthSetup,
      status: 'unconfigured',
      reason: tooltip,
      windowStartDate: startStr,
      windowEndDate: endStr,
      tooltip
    };
  }

  // Next month's window (5 days before its 1st) is open here too: that salary is booked into next month.
  const nextStart = new Date(Date.UTC(year, monthNum, 1 - 5, 0, 0, 0, 0));
  const nextEnd = new Date(Date.UTC(year, monthNum, 5, 23, 59, 59, 999));
  if (now.getTime() >= nextStart.getTime() && now.getTime() <= nextEnd.getTime()) {
    const tooltip = `Next salary logging open until ${formatFriendly(nextEnd)} — it pays ${monthsShort[nextEnd.getUTCMonth()]}`;
    return {
      isLocked: false,
      isUnconfigured: false,
      isMidMonthSetup: false,
      status: 'in_window',
      reason: tooltip,
      windowStartDate: formatDate(nextStart.getUTCFullYear(), nextStart.getUTCMonth() + 1, nextStart.getUTCDate()),
      windowEndDate: formatDate(nextEnd.getUTCFullYear(), nextEnd.getUTCMonth() + 1, nextEnd.getUTCDate()),
      tooltip
    };
  }

  if (now.getTime() < windowStart.getTime()) {
    const tooltip = `Unlocks on ${friendlyStart} — 5 days before month start`;
    return {
      isLocked: true,
      isUnconfigured: false,
      isMidMonthSetup: false,
      status: 'before_window',
      reason: tooltip,
      windowStartDate: startStr,
      windowEndDate: endStr,
      tooltip
    };
  }

  if (now.getTime() > windowEnd.getTime()) {
    const tooltip = `Window closed on ${friendlyEnd}`;
    return {
      isLocked: true,
      isUnconfigured: false,
      isMidMonthSetup: false,
      status: 'after_window',
      reason: tooltip,
      windowStartDate: startStr,
      windowEndDate: endStr,
      tooltip
    };
  }

  const tooltip = `Salary logging open until ${friendlyEnd}`;
  return {
    isLocked: false,
    isUnconfigured: false,
    isMidMonthSetup: false,
    status: 'in_window',
    reason: tooltip,
    windowStartDate: startStr,
    windowEndDate: endStr,
    tooltip
  };
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

const LONG_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/**
 * Formats a budget period's display label.
 * When `startDate` and `endDate` span two calendar months (salary-to-salary cycle),
 * formats as "Nov - Dec 2026" (same year) or "Dec 2026 - Jan 2027" (cross-year).
 * @param {{ year?: number, month?: number, startDate?: string|null, endDate?: string|null, name?: string|null }} period
 * @param {{ style?: 'short' | 'long' }} [options]
 * @returns {string}
 */
export function formatPeriodLabel(period, options = {}) {
  if (!period) return '';
  const { style = 'short' } = options || {};
  const names = style === 'long' ? LONG_MONTHS : SHORT_MONTHS;
  const parseYm = (iso) => {
    if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return null;
    const [y, m] = iso.trim().split('-').map(Number);
    if (!y || m < 1 || m > 12) return null;
    return { y, m };
  };

  const s = parseYm(period.startDate);
  // A cycle still waiting for its salary keeps its name (ADR 0099)
  const e = parseYm(period.plannedEndDate || period.endDate);
  if (s && e) {
    if (s.y === e.y && s.m === e.m) {
      return `${LONG_MONTHS[s.m - 1]} ${s.y}`;
    }
    if (s.y === e.y) {
      return `${names[s.m - 1]} - ${names[e.m - 1]} ${s.y}`;
    }
    return `${names[s.m - 1]} ${s.y} - ${names[e.m - 1]} ${e.y}`;
  }

  if (period.name) return period.name;
  const m = Number(period.month);
  const y = Number(period.year);
  if (m >= 1 && m <= 12 && y) {
    return `${LONG_MONTHS[m - 1]} ${y}`;
  }
  return '';
}
