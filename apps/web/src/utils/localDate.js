/** Two digits: 5 -> "05". */
export function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Today as YYYY-MM-DD on the user's own clock. `toISOString()` gives the UTC day, which in India is still yesterday until 5:30 AM. */
export function localTodayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}
