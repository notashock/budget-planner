import { projectCycleSpend, scoreCardPayability, daysBetween, splitCardDebt, owedBill } from '../cardPayability.js';

/**
 * What is owed on cards today. Only what is already billed is ring-fenced out of
 * Safe-to-Spend; unbilled swipes are the next bill and are only reported (ADR 0083).
 */
export function splitCardDebts({ creditCards, currentDay, events, cardOpeningBalances, cardBalancesByDay }) {
  // What you owe on cards today. Only what is already billed is ring-fenced out of
  // Safe-to-Spend; unbilled swipes are the next bill and are only reported (ADR 0083).
  // Once a cycle is superseded by a newer started cycle, unpaid card debt moves
  // to the new cycle only so it isn't shown as owed in both cycles.
  const cardEndingBalances = events.length > 0 ? events[events.length - 1].cardBalances : cardOpeningBalances;
  const cardBalancesToday = (() => {
    if (currentDay === 0) return cardOpeningBalances;
    if (currentDay === null) return cardEndingBalances;
    return cardBalancesByDay[currentDay] || cardEndingBalances;
  })();
  const isCardCycleSuperseded = creditCards.some((c) => c.superseded);
  // A generated bill planned for a later day is owed on cards, not an upcoming bill
  const reserveDay = currentDay || 1;
  const plannedBillsAhead = {};
  // Bill payments expected by today have already left the simulated card balance,
  // but not the server's open bill
  const expectedByToday = {};
  events.forEach((e) => {
    if (!e.cardPaymentFor || e.isActual) return;
    if (!e.isPaid && (currentDay === null || (currentDay >= 1 && e.day <= currentDay))) {
      expectedByToday[e.cardPaymentFor] = (expectedByToday[e.cardPaymentFor] || 0) + Math.abs(e.amount);
    }
    if (e.itemType !== 'card-bill' && e.day > reserveDay && e.amount < 0) {
      plannedBillsAhead[e.cardPaymentFor] = (plannedBillsAhead[e.cardPaymentFor] || 0) + Math.abs(e.amount);
    }
  });
  const cardDebt = creditCards.map((c) => ({
    card: c,
    ...splitCardDebt({
      owed: isCardCycleSuperseded ? 0 : (cardBalancesToday || {})[c.id],
      // A period that has not started yet is the one these swipes are billed in
      billed: currentDay === 0 ? Infinity : (Number(owedBill(c)?.remaining) || 0) - (expectedByToday[c.id] || 0),
      plannedPayments: plannedBillsAhead[c.id]
    })
  }));
  const cardReserve = cardDebt.reduce((sum, d) => sum + d.billed, 0);
  const cardUnbilled = cardDebt.reduce((sum, d) => sum + d.unbilled, 0);

  return {
    cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled
  };
}

/**
 * Credit cards: what is owed, this cycle, and whether the next bill is payable.
 */
export function outlookCards({
  settings, creditCards, nextIncome, safetyFloor, currentDay, events, endingBalance, heldEnding,
  cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled,
  activeGoalsCost, ownDailyBalances, cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate } = cal;
  // 11b. Credit cards: what you owe, this cycle, and whether the next bill is payable
  const todayIso = typeof currentDay === 'number' && currentDay >= 1 ? formatDate(year, monthNum, currentDay) : null;
  const ownByDay = {};
  ownDailyBalances.forEach((pt) => {
    ownByDay[pt.day] = pt.balance;
  });
  const ownEnding = ownDailyBalances.length > 0 ? ownDailyBalances[ownDailyBalances.length - 1].balance : (endingBalance - heldEnding);
  const cardBillsUpTo = (day) => events
    .filter((e) => e.itemType === 'card-bill' && (day === null || e.day <= day))
    .reduce((sum, e) => sum + Math.abs(e.amount), 0);
  // Cash you could put toward card bills on a date, before paying any of them
  const capacityAt = (dueDate) => {
    if (!dueDate || !todayIso) return 0;
    let base;
    if (dueDate > formatDate(year, monthNum, daysInMonth)) {
      const incomeBefore = nextIncome && (!nextIncome.date || nextIncome.date <= dueDate) ? Math.round(Number(nextIncome.amount) || 0) : 0;
      base = ownEnding + cardBillsUpTo(null) + incomeBefore;
    } else {
      const day = Math.max(getRelativeDay(dueDate, year, monthNum), currentDay);
      base = (ownByDay[day] !== undefined ? ownByDay[day] : ownEnding) + cardBillsUpTo(day);
    }
    return base - safetyFloor - activeGoalsCost;
  };

  const cardDrafts = creditCards.map((card) => {
    const outstanding = Math.max(0, Math.round(Number((cardBalancesToday || {})[card.id]) || 0));
    const limit = Math.max(0, Math.round(Number(card.creditLimit) || 0));
    const unbilledSoFar = Math.max(0, Math.round(Number(card.unbilledSoFar) || 0));
    const billedUnpaid = Math.max(0, Math.round(Number(owedBill(card)?.remaining) || 0));
    const history = Array.isArray(card.history) ? card.history : [];
    let projection = null;
    if (todayIso && card.cycleStart && card.cycleEnd) {
      const daysElapsed = Math.max(1, daysBetween(card.cycleStart, todayIso) + 1);
      const daysRemaining = Math.max(0, daysBetween(todayIso, card.cycleEnd));
      const plannedOnCard = events
        .filter((e) => e.isCardSpend && e.cardAccountId === card.id && !e.isActual && e.amount < 0 && e.date > todayIso && e.date <= card.cycleEnd)
        .reduce((sum, e) => sum + Math.abs(e.amount), 0);
      const spend = projectCycleSpend({ unbilledSoFar, daysElapsed, daysRemaining, history, plannedOnCard });
      projection = { ...spend, daysRemaining, plannedOnCard, projectedBill: billedUnpaid + spend.projected };
    }
    return { card, outstanding, limit, unbilledSoFar, billedUnpaid, history, projection };
  });
  const totalProjected = cardDrafts.reduce((sum, d) => sum + (d.projection ? d.projection.projectedBill : 0), 0);

  const cardSummaries = cardDrafts.map((d) => {
    const { card, outstanding, limit, unbilledSoFar, billedUnpaid, history, projection } = d;
    let payability = null;
    if (projection) {
      // Other cards' bills come out of the same cash
      const othersProjected = totalProjected - projection.projectedBill;
      const dueDate = card.cycleDueDate || card.openBill?.dueDate || null;
      payability = scoreCardPayability({
        billedUnpaid,
        unbilledSoFar,
        projectedCycleSpend: projection.projected,
        capacity: capacityAt(dueDate) - othersProjected,
        daysRemaining: projection.daysRemaining,
        plannedOnCard: projection.plannedOnCard,
        creditLimit: limit,
        outstanding,
        history,
        dueDate,
        currencySymbol: settings.currencySymbol || '₹'
      });
      payability.rate = projection.rate;
      payability.currentRate = projection.currentRate;
      payability.historicalRate = projection.historicalRate;
    }
    return {
      id: card.id,
      name: card.name || 'Card',
      creditLimit: limit,
      outstanding,
      openingOutstanding: Math.round(Number(card.openingOutstanding) || 0),
      endingOutstanding: Math.max(0, Math.round(Number((cardEndingBalances || {})[card.id]) || 0)),
      paidInCycle: Math.round(Number(card.paidInCycle) || 0),
      unbilledSoFar,
      // Not on a bill yet, the card's part of cardUnbilled; a closed or coming month has no split of its own
      unbilled: isCardCycleSuperseded || currentDay === 0 ? unbilledSoFar : cardDebt.find((x) => x.card === card).unbilled,
      billedUnpaid,
      utilization: limit > 0 ? Math.round((outstanding / limit) * 1000) / 1000 : null,
      availableCredit: limit > 0 ? Math.max(0, limit - outstanding) : null,
      cycleStart: card.cycleStart || null,
      nextStatementDate: card.cycleEnd || null,
      nextDueDate: card.cycleDueDate || null,
      openBill: card.openBill || null,
      payFromAccountId: card.payFromAccountId || null,
      payability
    };
  });

  const cardPayability = (() => {
    const scored = cardSummaries.filter((c) => c.payability);
    if (scored.length === 0) return null;
    const dueDates = scored.map((c) => c.nextDueDate || c.openBill?.dueDate).filter(Boolean).sort();
    const totalLimit = cardSummaries.reduce((sum, c) => sum + c.creditLimit, 0);
    return scoreCardPayability({
      billedUnpaid: cardDrafts.reduce((sum, dd) => sum + dd.billedUnpaid, 0),
      unbilledSoFar: cardDrafts.reduce((sum, dd) => sum + dd.unbilledSoFar, 0),
      projectedCycleSpend: cardDrafts.reduce((sum, dd) => sum + (dd.projection ? dd.projection.projected : 0), 0),
      capacity: capacityAt(dueDates[0] || null),
      daysRemaining: Math.min(...cardDrafts.filter((dd) => dd.projection).map((dd) => dd.projection.daysRemaining)),
      plannedOnCard: cardDrafts.reduce((sum, dd) => sum + (dd.projection ? dd.projection.plannedOnCard : 0), 0),
      creditLimit: totalLimit,
      outstanding: cardReserve + cardUnbilled,
      history: [],
      dueDate: dueDates[0] || null,
      currencySymbol: settings.currencySymbol || '₹'
    });
  })();

  return { cardSummaries, cardPayability };
}
