/**
 * The closing balance of every day: total, per account, held for others and per card.
 */
export function fillDailyBalances({
  heldOpeningBalance, creditCards, normalizedAccounts, primaryBankId, designatedSalaryBankId,
  effectiveOpeningBalance, unassignedOpening, rawEvents, getCanonicalAccId, accountInitialBalances,
  accountHeldOpening, events, cal
}) {
  const { year, monthNum, daysInMonth, getDateFromRelativeDay } = cal;
  // 8. Daily balance points (minNegativeDay to daysInMonth)
  const minNegativeDay = rawEvents.length > 0 && rawEvents[0].day < 0
    ? rawEvents[0].day
    : 1;

  const dailyBalances = [];
  const accountDailyBalances = {};
  normalizedAccounts.forEach((acc) => {
    accountDailyBalances[acc.id] = [];
  });
  accountDailyBalances['unassigned'] = [];

  let dayBalance = effectiveOpeningBalance;
  const currentDayAccBalances = {};
  normalizedAccounts.forEach((acc) => {
    currentDayAccBalances[acc.id] = accountInitialBalances[acc.id];
  });
  let currentUnassignedDayBalance = unassignedOpening;

  // Held-for-others amount at the close of each day (aggregate and per account)
  const heldByDay = {};
  const accountHeldByDay = {};
  normalizedAccounts.forEach((acc) => {
    accountHeldByDay[acc.id] = {};
  });
  let dayHeld = heldOpeningBalance;
  let dayAccHeld = { ...accountHeldOpening };
  const cardOpeningBalances = {};
  creditCards.forEach((c) => {
    cardOpeningBalances[c.id] = Math.round(Number(c.openingOutstanding) || 0);
  });
  const cardBalancesByDay = {};
  let dayCardBalances = { ...cardOpeningBalances };

  let eventIdx = 0;
  for (let d = minNegativeDay; d <= daysInMonth; d++) {
    if (d === 0) continue; // Calendar skips Day 0 between Day -1 and Day 1

    const dateStr = getDateFromRelativeDay(d, year, monthNum);
    const dayEventsList = [];
    const dayAccountEvents = {};
    normalizedAccounts.forEach((acc) => {
      dayAccountEvents[acc.id] = [];
    });
    dayAccountEvents['unassigned'] = [];

    while (eventIdx < events.length && events[eventIdx].day === d) {
      const e = events[eventIdx];
      dayBalance = e.balanceAfter;
      dayHeld = e.heldAfter;
      dayAccHeld = e.accountHeld;
      dayCardBalances = e.cardBalances;
      dayEventsList.push(e);

      if (e.itemType === 'transfer') {
        const trAmt = e.transferAmount;
        const sBank = getCanonicalAccId(e.sourceBankAccountId);
        const sWall = getCanonicalAccId(e.sourceWalletId);
        const dBank = getCanonicalAccId(e.destinationBankAccountId);
        const dWall = getCanonicalAccId(e.destinationWalletId);

        if (sBank && currentDayAccBalances[sBank] !== undefined) {
          currentDayAccBalances[sBank] -= trAmt;
          if (dayAccountEvents[sBank]) {
            dayAccountEvents[sBank].push({
              ...e,
              amount: -trAmt,
              balanceAfter: currentDayAccBalances[sBank],
              accountBalanceAfter: currentDayAccBalances[sBank]
            });
          }
        } else if (sWall && currentDayAccBalances[sWall] !== undefined) {
          currentDayAccBalances[sWall] -= trAmt;
          if (dayAccountEvents[sWall]) {
            dayAccountEvents[sWall].push({
              ...e,
              amount: -trAmt,
              balanceAfter: currentDayAccBalances[sWall],
              accountBalanceAfter: currentDayAccBalances[sWall]
            });
          }
        } else if (!e.sourceIsCard) {
          currentUnassignedDayBalance -= trAmt;
          dayAccountEvents['unassigned'].push({
            ...e,
            amount: -trAmt,
            balanceAfter: currentUnassignedDayBalance,
            accountBalanceAfter: currentUnassignedDayBalance
          });
        }

        if (dBank && currentDayAccBalances[dBank] !== undefined) {
          currentDayAccBalances[dBank] += trAmt;
          if (dayAccountEvents[dBank]) {
            dayAccountEvents[dBank].push({
              ...e,
              amount: trAmt,
              balanceAfter: currentDayAccBalances[dBank],
              accountBalanceAfter: currentDayAccBalances[dBank]
            });
          }
        } else if (dWall && currentDayAccBalances[dWall] !== undefined) {
          currentDayAccBalances[dWall] += trAmt;
          if (dayAccountEvents[dWall]) {
            dayAccountEvents[dWall].push({
              ...e,
              amount: trAmt,
              balanceAfter: currentDayAccBalances[dWall],
              accountBalanceAfter: currentDayAccBalances[dWall]
            });
          }
        } else if (!e.destinationIsCard) {
          currentUnassignedDayBalance += trAmt;
          dayAccountEvents['unassigned'].push({
            ...e,
            amount: trAmt,
            balanceAfter: currentUnassignedDayBalance,
            accountBalanceAfter: currentUnassignedDayBalance
          });
        }
      } else if (e.isCardSpend) {
        // Card swipe: no cash account moves
      } else {
        const bId = getCanonicalAccId(e.bankAccountId);
        const wId = getCanonicalAccId(e.walletId);
        const defaultBankTarget = getCanonicalAccId(primaryBankId || designatedSalaryBankId);

        const targetBankId = (bId && currentDayAccBalances[bId] !== undefined)
          ? bId
          : ((!wId || currentDayAccBalances[wId] === undefined) ? defaultBankTarget : null);

        if (targetBankId && currentDayAccBalances[targetBankId] !== undefined) {
          currentDayAccBalances[targetBankId] += e.amount;
          if (dayAccountEvents[targetBankId]) {
            dayAccountEvents[targetBankId].push({
              ...e,
              balanceAfter: currentDayAccBalances[targetBankId],
              accountBalanceAfter: currentDayAccBalances[targetBankId]
            });
          }
        } else if (wId && currentDayAccBalances[wId] !== undefined) {
          currentDayAccBalances[wId] += e.amount;
          if (dayAccountEvents[wId]) {
            dayAccountEvents[wId].push({
              ...e,
              balanceAfter: currentDayAccBalances[wId],
              accountBalanceAfter: currentDayAccBalances[wId]
            });
          }
        } else {
          currentUnassignedDayBalance += e.amount;
          dayAccountEvents['unassigned'].push({
            ...e,
            balanceAfter: currentUnassignedDayBalance,
            accountBalanceAfter: currentUnassignedDayBalance
          });
        }
      }

      eventIdx++;
    }

    heldByDay[d] = dayHeld;
    cardBalancesByDay[d] = dayCardBalances;
    normalizedAccounts.forEach((acc) => {
      accountHeldByDay[acc.id][d] = dayAccHeld[acc.id] || 0;
    });

    dailyBalances.push({
      day: d,
      date: dateStr,
      balance: dayBalance,
      heldForOthers: dayHeld,
      intradayEvents: dayEventsList
    });

    normalizedAccounts.forEach((acc) => {
      accountDailyBalances[acc.id].push({
        day: d,
        date: dateStr,
        balance: currentDayAccBalances[acc.id],
        heldForOthers: dayAccHeld[acc.id] || 0,
        intradayEvents: dayAccountEvents[acc.id] || []
      });
    });

    accountDailyBalances['unassigned'].push({
      day: d,
      date: dateStr,
      balance: currentUnassignedDayBalance,
      intradayEvents: dayAccountEvents['unassigned'] || []
    });
  }

  return {
    dailyBalances, accountDailyBalances, heldByDay, accountHeldByDay, cardOpeningBalances, cardBalancesByDay
  };
}
