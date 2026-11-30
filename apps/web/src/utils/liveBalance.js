export const isCurrentCalendarMonth = (month, now = new Date()) => {
  if (!month || month.isClosed) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (month.endDate && today > month.endDate) return false;
  if (month.startDate && today < month.startDate) return false;
  if (month.startDate && month.endDate) return true;
  return month.year === now.getFullYear() && month.month === now.getMonth() + 1;
};

// Money actually in an account. For the current month (or no month) that is the ledger balance,
// posted transactions only; the simulator's todayBalance also subtracts unpaid bills planned for
// today, so it is used only when viewing another month.
export function liveBalance(acc, simAcc, month) {
  if ((!month || isCurrentCalendarMonth(month)) && typeof acc?.currentBalance === 'number') return acc.currentBalance;
  if (simAcc) return simAcc.todayBalance;
  return acc?.currentBalance ?? acc?.openingBalance ?? 0;
}
