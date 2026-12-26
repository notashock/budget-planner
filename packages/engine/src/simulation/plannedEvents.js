import { clampDayToMonth } from '../calendar.js';
import { isPassThrough, passThroughCashSign, passThroughDeltas } from '../simulatorParts.js';
import { normalizeId } from './shared.js';

/**
 * Adds the planned items not yet paid to rawEvents, moving late ones onto coming days.
 */
export function addPlannedEvents({
  items, transactions, isCardId, normalizedAccounts, primaryBankId, designatedSalaryBankId, currentDay,
  rawEvents, cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, getDateFromRelativeDay, formatDate, domDay, dateDay } = cal;
  // 2. Identify planned items fulfilled by logged transactions
  const fulfilledItemIds = new Set();
  const itemRefundMap = {};

  (transactions || []).forEach((tx) => {
    // Only successful transactions fulfill planned items; planned transactions are unfulfilled commitments
    if (tx.status === 'planned') return;

    if (tx.plannedItemId) {
      const pIdStr = String(tx.plannedItemId);
      const txAmount = Math.round(Number(tx.amount) || 0);

      if (txAmount > 0) {
        fulfilledItemIds.add(pIdStr);
      } else if (txAmount < 0) {
        const refundAmt = Math.abs(txAmount);
        itemRefundMap[pIdStr] = (itemRefundMap[pIdStr] || 0) + refundAmt;
      }
    }
  });

  // Combine items and planned transactions (excluding cancelled and strictly deduplicating against transactions)
  const plannedRecords = [
    ...(transactions || []).filter((tx) => tx.status === 'planned'),
    ...(items || []).filter((it) => {
      if (it.status === 'cancelled') return false;
      const itId = it.id ? String(it.id) : (it._id ? String(it._id) : null);
      // Skip if this item is already represented as a planned or successful transaction
      if (itId && (transactions || []).some((tx) => {
        const txId = tx.id ? String(tx.id) : (tx._id ? String(tx._id) : null);
        const legId = tx.legacyItemId ? String(tx.legacyItemId) : null;
        const planId = tx.plannedItemId ? String(tx.plannedItemId) : null;
        return txId === itId || legId === itId || planId === itId;
      })) {
        return false;
      }
      // If it is marked paid and already has a matching transaction by name/amount, skip
      if (it.isPaid && (transactions || []).some((tx) => tx.name === it.name && Math.abs(Number(tx.amount)) === Math.abs(Number(it.amount)))) {
        return false;
      }
      return true;
    })
  ];

  // 3. Generate Expense Events from Unfulfilled Planned Records
  // Pre-calculate future scheduled load per day for forward-rolling overdue pending items
  const forwardRollDayMap = {};
  const rollStartDay = typeof currentDay === 'number' && currentDay >= 1 ? Math.min(daysInMonth, currentDay + 1) : 1;
  for (let d = rollStartDay; d <= daysInMonth; d++) {
    forwardRollDayMap[d] = 0;
  }
  plannedRecords.forEach((it) => {
    let td = 1;
    if (it.date || it.plannedDate) {
      if ((it.plannedDate || it.date).split('-').length === 3) td = dateDay(it.plannedDate || it.date);
    } else if (it.type === 'recurring' || it.dayOfMonth) td = domDay(it.dayOfMonth ?? 1);
    else if (it.type === 'one-time' || it.day) td = domDay(it.day ?? 1);
    if (td >= rollStartDay) {
      if (!it.isIncome && it.origin !== 'salary' && passThroughCashSign(it.origin) <= 0) {
        forwardRollDayMap[td] = (forwardRollDayMap[td] || 0) + Math.abs(Math.round(it.plannedAmount ?? it.amount ?? 0));
      }
    }
  });

  const getNextRecommendedDayForPending = (itemAmt) => {
    let chosenDay = rollStartDay;
    let minLoad = Infinity;
    for (let d = rollStartDay; d <= daysInMonth; d++) {
      const load = forwardRollDayMap[d] ?? 0;
      if (load < minLoad) {
        minLoad = load;
        chosenDay = d;
      }
    }
    forwardRollDayMap[chosenDay] = (forwardRollDayMap[chosenDay] || 0) + itemAmt;
    return chosenDay;
  };

  plannedRecords.forEach((item, index) => {
    const itemIdStr = String(item.id || item._id || '');
    if (fulfilledItemIds.has(itemIdStr)) {
      return;
    }

    const priority = typeof item.priority === 'number' ? item.priority : 0;
    const rawBankId = normalizeId(item.bankAccountId || item.accountId);
    const rawWallId = normalizeId(item.walletId);
    const plannedCardId = isCardId(rawBankId) ? rawBankId : null;
    // A planned card bill (cash → card) pays the card down on its day
    const rawDestId = normalizeId(item.destinationAccountId);
    const plannedBillCardId = !plannedCardId && isCardId(rawDestId) ? rawDestId : null;
    const isKnownBank = rawBankId && normalizedAccounts.some((a) => a.id === rawBankId || a.altId === rawBankId);
    const isKnownWall = rawWallId && normalizedAccounts.some((a) => a.id === rawWallId || a.altId === rawWallId);
    const bankId = plannedCardId ? null : (isKnownBank ? rawBankId : (!isKnownWall ? (primaryBankId || designatedSalaryBankId) : null));
    const wallId = plannedCardId ? null : (isKnownWall ? rawWallId : null);
    const acctType = item.accountType || (bankId ? 'bank' : (wallId ? 'wallet' : null));

    if (item.type === 'one-time' || item.status === 'planned') {
      const isPlannedTx = item.status === 'planned';
      const dateVal = isPlannedTx ? (item.plannedDate || item.date) : item.date;
      let targetDay = 1;
      let targetDate = '';
      // A plan carried over from an earlier cycle is overdue, not due on that day of this one
      const isCarriedOver = isPlannedTx && dateVal?.split('-').length === 3 && getRelativeDay(dateVal, year, monthNum) < 1;
      if (typeof item.day === 'number' && !isCarriedOver) {
        if (item.day < 0) {
          targetDay = item.day;
          targetDate = dateVal || getDateFromRelativeDay(item.day, year, monthNum);
        } else {
          targetDay = domDay(item.day);
          targetDate = dateVal || formatDate(year, monthNum, targetDay);
        }
      } else if (dateVal) {
        targetDay = getRelativeDay(dateVal, year, monthNum);
        if (targetDay > 0) targetDay = clampDayToMonth(targetDay, daysInMonth);
        targetDate = dateVal;
      } else {
        targetDay = 1;
        targetDate = formatDate(year, monthNum, 1);
      }

      const passThroughKind = isPassThrough(item) ? item.origin : null;
      const isIncomePlanned = Boolean(item.isIncome || item.origin === 'salary' || passThroughCashSign(item.origin) > 0);
      const rawAmount = isPlannedTx && item.plannedAmount !== undefined && item.plannedAmount !== null
        ? item.plannedAmount
        : (item.amount ?? 0);
      const amount = isIncomePlanned ? Math.max(0, Math.round(rawAmount)) : Math.round(rawAmount);

      let effectiveDay = targetDay;
      if (item.isPaid === true) {
        if (currentDay !== null && currentDay !== undefined && currentDay >= 1) {
          effectiveDay = Math.min(targetDay, currentDay);
        }
      } else if (item.isPaid === false || isPlannedTx) {
        if (currentDay !== null && currentDay !== undefined && targetDay < currentDay) {
          effectiveDay = getNextRecommendedDayForPending(Math.abs(amount));
        }
      }
      const isPastDueUnpaid = (item.isPaid === false || isPlannedTx) && currentDay !== null && currentDay !== undefined && targetDay < currentDay;
      const effectiveDate = effectiveDay < 0
        ? (dateVal || getDateFromRelativeDay(effectiveDay, year, monthNum))
        : formatDate(year, monthNum, effectiveDay);

      rawEvents.push({
        day: effectiveDay,
        date: effectiveDate,
        originalDay: (typeof item.originalDay === 'number') ? item.originalDay : targetDay,
        originalDate: item.originalDate || targetDate,
        label: item.name,
        name: item.name,
        category: item.category || item.tag || 'General',
        description: item.name,
        amount: isIncomePlanned ? amount : -Math.abs(amount),
        priority,
        sourceIndex: index,
        itemType: passThroughKind ? 'pass-through' : (isPlannedTx ? 'planned-transaction' : 'one-time'),
        isPlannedTransaction: isPlannedTx,
        isCardSpend: Boolean(plannedCardId),
        cardAccountId: plannedCardId,
        cardPaymentFor: isPlannedTx && !isIncomePlanned ? plannedBillCardId : null,
        passThroughKind,
        personFundId: item.personFundId || null,
        origin: item.origin || null,
        heldDelta: passThroughKind ? passThroughDeltas(passThroughKind, amount).held : 0,
        lentDelta: passThroughKind ? passThroughDeltas(passThroughKind, amount).lent : 0,
        isPaid: Boolean(item.isPaid),
        isPending: Boolean(isPastDueUnpaid),
        isActual: false,
        itemId: item.id || item._id || null,
        transactionId: isPlannedTx ? (item.id || item._id || null) : null,
        accountType: acctType,
        bankAccountId: bankId,
        walletId: wallId
      });
    } else if (item.type === 'recurring') {
      const targetDay = domDay(item.dayOfMonth ?? 1);
      const targetDate = formatDate(year, monthNum, targetDay);
      const amount = Math.round(item.amount ?? 0);
      let effectiveDay = targetDay;
      if (item.isPaid === true) {
        if (currentDay !== null && currentDay !== undefined && currentDay >= 1) {
          effectiveDay = Math.min(targetDay, currentDay);
        }
      } else if (item.isPaid === false) {
        if (currentDay !== null && currentDay !== undefined && targetDay < currentDay) {
          effectiveDay = getNextRecommendedDayForPending(Math.abs(amount));
        }
      }
      const isPastDueUnpaid = item.isPaid === false && currentDay !== null && currentDay !== undefined && targetDay < currentDay;
      const effectiveDate = effectiveDay < 0
        ? getDateFromRelativeDay(effectiveDay, year, monthNum)
        : formatDate(year, monthNum, effectiveDay);

      rawEvents.push({
        day: effectiveDay,
        date: effectiveDate,
        originalDay: (typeof item.originalDay === 'number') ? item.originalDay : targetDay,
        originalDate: item.originalDate || targetDate,
        label: item.name,
        name: item.name,
        category: item.category || item.tag || 'General',
        description: item.name,
        amount: -Math.abs(amount),
        priority,
        sourceIndex: index,
        itemType: 'recurring',
        isCardSpend: Boolean(plannedCardId),
        cardAccountId: plannedCardId,
        isFixed: Boolean(item.isFixed),
        isPaid: Boolean(item.isPaid),
        isPending: Boolean(isPastDueUnpaid),
        isActual: false,
        itemId: item.id || item._id || null,
        accountType: acctType,
        bankAccountId: bankId,
        walletId: wallId
      });
    } else if (item.type === 'fuel-log') {
      const stops = Array.isArray(item.fuelStops) ? item.fuelStops : [];
      stops.forEach((stop, sIdx) => {
        if (stop.fuelCost && stop.fuelCost > 0) {
          let stopDay = 1;
          let stopDate = stop.date || formatDate(year, monthNum, 1);
          if (stop.date) {
            stopDay = getRelativeDay(stop.date, year, monthNum);
            if (stopDay > 0) stopDay = clampDayToMonth(stopDay, daysInMonth);
            stopDate = stop.date;
          }
          rawEvents.push({
            day: stopDay,
            date: stopDate,
            label: `${item.name} (${stop.fuelVolume || 0}L)`,
            amount: -Math.abs(Math.round(stop.fuelCost)),
            priority,
            sourceIndex: index * 100 + sIdx,
            itemType: 'fuel-log',
            isActual: true,
            itemId: item.id || item._id || null,
            accountType: acctType,
            bankAccountId: bankId,
            walletId: wallId
          });
        }
      });
    }
  });

  return itemRefundMap;
}
