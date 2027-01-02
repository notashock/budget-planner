import { projectCycleSpend, scoreCardPayability, daysBetween, splitCardDebt, owedBill } from '../cardPayability.js';
import { createCardMoney, listPlansAhead, spareFor } from './cardMoney.js';

export const sumAmounts = (payments) => payments.reduce((sum, p) => sum + p.amount, 0);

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
  const plannedOnCards = listPlannedOnCards({ creditCards, currentDay, events });
  const cardBalancesToday = (() => {
    if (currentDay === 0) return cardOpeningBalances;
    if (currentDay === null) return cardEndingBalances;
    const balances = { ...(cardBalancesByDay[currentDay] || cardEndingBalances) };
    // Planned for today or earlier and still not paid: it is not owed yet
    plannedOnCards.forEach((payments, id) => {
      payments.filter((p) => p.day <= currentDay).forEach((p) => { balances[id] -= p.amount; });
    });
    return balances;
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
    cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled, plannedOnCards
  };
}

/**
 * Payments planned on each card and not made yet, soonest first (ADR 0111). They are not owed until they
 * happen, so they are only reported next to what is. A closed period has none to come.
 * @returns {Map<string, Array<{ id: string|null, name: string, date: string, day: number, amount: number }>>}
 */
function listPlannedOnCards({ creditCards, currentDay, events }) {
  return new Map(creditCards.map((card) => [card.id, currentDay === null ? [] : events
    .filter((e) => e.isCardSpend && e.cardAccountId === card.id && !e.isActual && !e.isPaid && e.amount < 0)
    .map((e) => ({ id: e.transactionId || e.itemId || null, name: e.name || e.label, date: e.originalDate || e.date, day: e.day, amount: Math.abs(e.amount) }))
    .sort((a, b) => a.date.localeCompare(b.date))]));
}

/**
 * Credit cards: what is owed, this cycle, and what will pay each bill (ADR 0109).
 */
export function outlookCards({
  settings, creditCards, nextIncome, safetyFloor, currentDay, events, endingBalance, heldEnding,
  cardEndingBalances, cardBalancesToday, isCardCycleSuperseded, cardDebt, cardReserve, cardUnbilled, plannedOnCards,
  transactions, goals, ownDailyBalances, cal
}) {
  const { year, monthNum, daysInMonth, formatDate } = cal;
  // 11b. Credit cards: what you owe, this cycle, and whether the next bill is payable
  const todayIso = typeof currentDay === 'number' && currentDay >= 1 ? formatDate(year, monthNum, currentDay) : null;
  const ownByDay = {};
  ownDailyBalances.forEach((pt) => {
    ownByDay[pt.day] = pt.balance;
  });
  const ownEnding = ownDailyBalances.length > 0 ? ownDailyBalances[ownDailyBalances.length - 1].balance : (endingBalance - heldEnding);
  const dueDates = creditCards.map((c) => c.cycleDueDate || c.openBill?.dueDate).filter(Boolean).sort();
  const plansAhead = todayIso && dueDates.length > 0
    ? listPlansAhead({
        transactions, plannedAhead: settings.plannedAhead, after: formatDate(year, monthNum, daysInMonth), until: dueDates[dueDates.length - 1]
      })
    : [];
  const moneyOn = todayIso
    ? createCardMoney({
        settings, creditCards, transactions, goals, nextIncome, safetyFloor, currentDay, events, ownByDay, ownEnding, plansAhead, cal
      })
    : null;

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
        .reduce((sum, e) => sum + Math.abs(e.amount), 0)
        + plansAhead.filter((p) => !p.isIncome && String(p.accountId) === String(card.id) && p.date <= card.cycleEnd).reduce((sum, p) => sum + p.amount, 0);
      const spend = projectCycleSpend({ unbilledSoFar, daysElapsed, daysRemaining, history, plannedOnCard });
      projection = { ...spend, daysRemaining, plannedOnCard, projectedBill: billedUnpaid + spend.projected };
    }
    return { card, outstanding, limit, unbilledSoFar, billedUnpaid, history, projection };
  });

  // Every bill to come, in the order they are due: the earlier ones are paid first, out of the same money
  const bills = cardDrafts.filter((d) => d.projection).flatMap(({ card, billedUnpaid, projection }) => {
    const nextDue = card.cycleDueDate || card.openBill?.dueDate || todayIso;
    return [
      { cardId: card.id, kind: 'billed', amount: billedUnpaid, dueDate: owedBill(card)?.dueDate || nextDue },
      { cardId: card.id, kind: 'next', amount: projection.projected, dueDate: nextDue }
    ];
  }).sort((x, y) => x.dueDate.localeCompare(y.dueDate));
  bills.forEach((bill, i) => {
    bill.before = bills.slice(0, i).reduce((sum, x) => sum + x.amount, 0);
    Object.assign(bill, spareFor(moneyOn(bill.dueDate), bill.before));
  });

  const cardSummaries = cardDrafts.map((d) => {
    const { card, outstanding, limit, unbilledSoFar, billedUnpaid, history, projection } = d;
    let payability = null;
    if (projection) {
      const own = bills.filter((x) => x.cardId === card.id);
      const next = own.find((x) => x.kind === 'next');
      // The money on the next bill's due date, before this card takes any of it
      const ownBefore = own.filter((x) => x !== next && bills.indexOf(x) < bills.indexOf(next)).reduce((sum, x) => sum + x.amount, 0);
      const otherCards = next.before - ownBefore;
      const money = moneyOn(next.dueDate);
      const { free, savings } = spareFor(money, otherCards);
      payability = scoreCardPayability({
        billedUnpaid,
        unbilledSoFar,
        projectedCycleSpend: projection.projected,
        capacity: free,
        savings,
        bills: own,
        daysRemaining: projection.daysRemaining,
        plannedOnCard: projection.plannedOnCard,
        creditLimit: limit,
        outstanding,
        history,
        dueDate: next.dueDate,
        currencySymbol: settings.currencySymbol || '₹'
      });
      payability.money = { ...money, otherCards, free };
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
      // Not owed yet: kept apart from `outstanding`
      planned: sumAmounts(plannedOnCards.get(card.id)),
      plannedPayments: plannedOnCards.get(card.id).map(({ day: _day, ...payment }) => payment),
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
    const totalLimit = cardSummaries.reduce((sum, c) => sum + c.creditLimit, 0);
    const last = bills[bills.length - 1];
    const { free, savings } = spareFor(moneyOn(last.dueDate));
    return scoreCardPayability({
      billedUnpaid: cardDrafts.reduce((sum, dd) => sum + dd.billedUnpaid, 0),
      unbilledSoFar: cardDrafts.reduce((sum, dd) => sum + dd.unbilledSoFar, 0),
      projectedCycleSpend: cardDrafts.reduce((sum, dd) => sum + (dd.projection ? dd.projection.projected : 0), 0),
      capacity: free,
      savings,
      bills,
      daysRemaining: Math.min(...cardDrafts.filter((dd) => dd.projection).map((dd) => dd.projection.daysRemaining)),
      plannedOnCard: cardDrafts.reduce((sum, dd) => sum + (dd.projection ? dd.projection.plannedOnCard : 0), 0),
      creditLimit: totalLimit,
      outstanding: cardReserve + cardUnbilled,
      history: [],
      dueDate: last.dueDate,
      currencySymbol: settings.currencySymbol || '₹'
    });
  })();

  return { cardSummaries, cardPayability };
}
