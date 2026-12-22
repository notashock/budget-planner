/** Today as YYYY-MM-DD on the user's own clock. `toISOString()` gives the UTC day, which in India is still yesterday until 5:30 AM. */
export function localTodayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
