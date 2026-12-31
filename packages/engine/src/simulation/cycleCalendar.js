import {
  getDaysInMonth,
  clampDayToMonth,
  formatDate as calendarDate,
  getRelativeDay as calendarDay,
  getDateFromRelativeDay as calendarDateFromDay
} from '../calendar.js';

/** The month's calendar, or the period's own day count when it crosses into the next month. */
export function createCalendar(month) {
  const { year, month: monthNum } = month;
  const frame = cycleFrame(month);
  const daysInMonth = frame ? frame.length : getDaysInMonth(year, monthNum);
  // Within a crossing period these replace the calendar helpers: same call shape,
  // days counted from the period's start (day before it = -1, as the calendar does)
  const getRelativeDay = (dateStr, y, m) => (frame ? frame.dayOf(dateStr) : calendarDay(dateStr, y, m));
  const getDateFromRelativeDay = (d, y, m) => (frame ? frame.dateOf(d) : calendarDateFromDay(d, y, m));
  const formatDate = (y, m, d) => (frame ? frame.dateOf(d) : calendarDate(y, m, d));
  // A day-of-month (rent on the 5th) as a day of this period
  const domDay = (dom) => (frame ? frame.domDay(dom) : clampDayToMonth(dom, daysInMonth));
  // The day of a 'YYYY-MM-DD' date, clamped into the period
  const dateDay = (dateStr) => {
    if (frame) return clampDayToMonth(frame.dayOf(dateStr), daysInMonth);
    const d = parseInt(String(dateStr).split('-')[2], 10);
    return clampDayToMonth(isNaN(d) ? 1 : d, daysInMonth);
  };
  return { year, monthNum, frame, daysInMonth, getRelativeDay, getDateFromRelativeDay, formatDate, domDay, dateDay };
}

/**
 * The day frame for a period whose dates cross into the next month, or null when
 * the calendar of its named month already fits (calendar months, a clipped start).
 */
export function cycleFrame(month) {
  const { startDate, endDate } = month || {};
  if (typeof startDate !== 'string' || typeof endDate !== 'string' || startDate.slice(0, 7) === endDate.slice(0, 7)) return null;
  const DAY = 86400000;
  const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const start = utc(startDate);
  const length = Math.round((utc(endDate) - start) / DAY) + 1;
  const dayOf = (dateStr) => {
    if (typeof dateStr !== 'string' || dateStr.split('-').length < 3) return 1;
    const diff = Math.round((utc(dateStr.slice(0, 10)) - start) / DAY);
    return diff >= 0 ? diff + 1 : diff;
  };
  const dateOf = (d) => iso(start + (d >= 1 ? d - 1 : d) * DAY);
  const domDay = (dom) => {
    if (!(dom >= 1)) return 1;
    // The first date in the period with this day of month
    for (let d = 1; d <= length; d++) if (Number(dateOf(d).slice(8)) === dom) return d;
    // A day the short month lacks (the 31st): its month's last day in the period
    const s = new Date(start);
    const firstMonthEnd = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 0)).getUTCDate();
    return dom > firstMonthEnd && dom >= s.getUTCDate() ? dayOf(iso(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), firstMonthEnd))) : length;
  };
  // Today as a day of this period. A cycle waiting for its salary is longer than a month, so
  // the 30th can be in it twice: the date itself decides when it is known
  const todayDay = (dom, todayDate) => (
    typeof todayDate === 'string' && Number(todayDate.slice(8, 10)) === Math.floor(dom)
      ? clampDayToMonth(dayOf(todayDate), length)
      : domDay(Math.floor(dom))
  );
  return { length, dayOf, dateOf, domDay, todayDay };
}
