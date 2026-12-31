/** Two digits: 5 -> "05". */
export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Today as YYYY-MM-DD on the user's own clock. `toISOString()` gives the UTC day, which in India is still yesterday until 5:30 AM. */
export function localTodayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** When a plan has no date: tomorrow, kept inside the month or salary cycle it is added to. */
export function defaultPlanDate(month, now = new Date()) {
  const tomorrow = localTodayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  if (!month) return tomorrow;
  const { year, month: m } = month;
  const start = month.startDate || `${year}-${pad2(m)}-01`;
  const end = month.endDate || `${year}-${pad2(m)}-${pad2(new Date(year, m, 0).getDate())}`;
  if (tomorrow < start || localTodayIso(now) > end) return start;
  return tomorrow > end ? end : tomorrow;
}
