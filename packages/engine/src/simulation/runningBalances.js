import { normalizeId } from './shared.js';

/**
 * Walks the sorted events once and gives each the balances after it: total, per account,
 * held, lent and per card.
 */
export function runBalances({
  transactions, heldOpeningBalance, lentOpeningBalance, heldOpeningByAccountInput, creditCards,
  normalizedAccounts, primaryBankId, designatedSalaryBankId, effectiveOpeningBalance, unassignedOpening,
  rawEvents, cal
}) {
  const { year, monthNum, daysInMonth, formatDate } = cal;
  // 7. Calculate Running Balances
  let currentBalance = effectiveOpeningBalance;
  let lowestBalance = rawEvents.length > 0 ? Infinity : effectiveOpeningBalance;
  let lowestDate = formatDate(year, monthNum, 1);

  // Initialize account running balances and canonical ID resolution
  const canonicalAccountIdMap = {};
  normalizedAccounts.forEach((acc) => {
    canonicalAccountIdMap[acc.id] = acc.id;
    if (acc.altId) {
      canonicalAccountIdMap[acc.altId] = acc.id;
    }
  });
  const getCanonicalAccId = (id) => {
    const nId = normalizeId(id);
    return nId ? (canonicalAccountIdMap[nId] || nId) : null;
  };

  const accountRunningBalances = {};
  const accountLowestBalances = {};
  const accountLowestDates = {};
  const accountInitialBalances = {};

  normalizedAccounts.forEach((acc) => {
    const accId = acc.id;
    accountRunningBalances[accId] = acc.openingBalance;
    accountLowestBalances[accId] = acc.openingBalance;
    accountLowestDates[accId] = formatDate(year, monthNum, 1);
    accountInitialBalances[accId] = acc.openingBalance;
  });

  let unassignedRunningBalance = unassignedOpening;
  let unassignedLowestBalance = unassignedOpening;

  // Held & Lent running totals (aggregate and per account)
  const accountHeldOpening = {};
  normalizedAccounts.forEach((acc) => {
    const raw = heldOpeningByAccountInput[acc.id] ?? (acc.altId ? heldOpeningByAccountInput[acc.altId] : undefined);
    accountHeldOpening[acc.id] = Math.max(0, Math.round(Number(raw) || 0));
  });
  let heldRunning = heldOpeningBalance;
  let lentRunning = lentOpeningBalance;
  const accountHeldRunning = { ...accountHeldOpening };
  // Held money released from one account (a return) first clears what that account holds.
  // If the return was paid from a different account than the one the money came into,
  // the rest is released from the accounts still holding it, so per-account held always
  // adds up to the total and the account that first took the money in isn't left ring-fenced.
  const applyAccountHeldDelta = (accId, delta) => {
    if (delta >= 0) {
      accountHeldRunning[accId] = (accountHeldRunning[accId] || 0) + delta;
      return;
    }
    let remaining = -delta;
    const fromHere = Math.min(remaining, Math.max(0, accountHeldRunning[accId] || 0));
    accountHeldRunning[accId] = Math.max(0, (accountHeldRunning[accId] || 0) - fromHere);
    remaining -= fromHere;
    for (const id of Object.keys(accountHeldRunning)) {
      if (remaining <= 0) break;
      if (id === accId) continue;
      const take = Math.min(remaining, Math.max(0, accountHeldRunning[id] || 0));
      if (take > 0) {
        accountHeldRunning[id] -= take;
        remaining -= take;
      }
    }
  };
  // Opening low points measure your own money too

  normalizedAccounts.forEach((acc) => {
    accountLowestBalances[acc.id] = acc.openingBalance - (accountHeldOpening[acc.id] || 0);
  });

  // What you owe on each card, as events happen
  const cardRunning = {};
  creditCards.forEach((c) => {
    cardRunning[c.id] = Math.round(Number(c.openingOutstanding) || 0);
  });
  const totalCardLiability = () => Object.values(cardRunning).reduce((sum, v) => sum + Math.max(0, v), 0);

  const loggedAtByTx = new Map((transactions || []).map((t) => [String(t.id || t._id), t.loggedAt || null]));
  const events = rawEvents.map((evt) => {
    currentBalance += evt.isCardSpend ? 0 : evt.amount;
    const balanceAfter = currentBalance;
    if (evt.heldDelta) heldRunning = Math.max(0, heldRunning + evt.heldDelta);
    if (evt.lentDelta) lentRunning = Math.max(0, lentRunning + evt.lentDelta);
    if (evt.isCardSpend && evt.cardAccountId && cardRunning[evt.cardAccountId] !== undefined) {
      cardRunning[evt.cardAccountId] -= evt.amount; // spend is negative, a card refund positive
    }
    if (evt.itemType === 'transfer') {
      if (evt.cardDestinationId && cardRunning[evt.cardDestinationId] !== undefined) cardRunning[evt.cardDestinationId] -= evt.transferAmount;
      if (evt.cardSourceId && cardRunning[evt.cardSourceId] !== undefined) cardRunning[evt.cardSourceId] += evt.transferAmount;
    }
    if (evt.cardPaymentFor && cardRunning[evt.cardPaymentFor] !== undefined) {
      cardRunning[evt.cardPaymentFor] -= Math.abs(evt.amount);
    }

    // Floor checks use your own money: the balance minus what you hold for others
    if (balanceAfter - heldRunning < lowestBalance) {
      lowestBalance = balanceAfter - heldRunning;
      lowestDate = evt.date;
    }

    let accountBalanceAfter = null;
    let sourceAccountBalanceAfter = null;
    let destinationAccountBalanceAfter = null;
    let targetBankId = null;

    if (evt.itemType === 'transfer') {
      const trAmt = evt.transferAmount;
      const sBank = getCanonicalAccId(evt.sourceBankAccountId || evt.sourceAccountId);
      const sWall = getCanonicalAccId(evt.sourceWalletId);
      const dBank = getCanonicalAccId(evt.destinationBankAccountId || evt.destinationAccountId);
      const dWall = getCanonicalAccId(evt.destinationWalletId);

      // Debit source
      if (sBank && accountRunningBalances[sBank] !== undefined) {
        accountRunningBalances[sBank] -= trAmt;
        sourceAccountBalanceAfter = accountRunningBalances[sBank];
      } else if (sWall && accountRunningBalances[sWall] !== undefined) {
        accountRunningBalances[sWall] -= trAmt;
        sourceAccountBalanceAfter = accountRunningBalances[sWall];
      } else if (!evt.sourceIsCard) {
        unassignedRunningBalance -= trAmt;
        sourceAccountBalanceAfter = unassignedRunningBalance;
      }

      // Credit destination
      if (dBank && accountRunningBalances[dBank] !== undefined) {
        accountRunningBalances[dBank] += trAmt;
        destinationAccountBalanceAfter = accountRunningBalances[dBank];
      } else if (dWall && accountRunningBalances[dWall] !== undefined) {
        accountRunningBalances[dWall] += trAmt;
        destinationAccountBalanceAfter = accountRunningBalances[dWall];
      } else if (!evt.destinationIsCard) {
        unassignedRunningBalance += trAmt;
        destinationAccountBalanceAfter = unassignedRunningBalance;
      }
    } else if (evt.isCardSpend) {
      // Card swipe: owed on the card, no cash account moves yet
    } else {
      const bId = getCanonicalAccId(evt.bankAccountId);
      const wId = getCanonicalAccId(evt.walletId);
      const defaultBankTarget = getCanonicalAccId(primaryBankId || designatedSalaryBankId);

      targetBankId = (bId && accountRunningBalances[bId] !== undefined)
        ? bId
        : ((!wId || accountRunningBalances[wId] === undefined) ? defaultBankTarget : null);

      if (targetBankId && accountRunningBalances[targetBankId] !== undefined) {
        accountRunningBalances[targetBankId] += evt.amount;
        accountBalanceAfter = accountRunningBalances[targetBankId];
        if (evt.heldDelta) applyAccountHeldDelta(targetBankId, evt.heldDelta);
      } else if (wId && accountRunningBalances[wId] !== undefined) {
        accountRunningBalances[wId] += evt.amount;
        accountBalanceAfter = accountRunningBalances[wId];
        if (evt.heldDelta) applyAccountHeldDelta(wId, evt.heldDelta);
      } else {
        unassignedRunningBalance += evt.amount;
        accountBalanceAfter = unassignedRunningBalance;
      }
    }

    // Update lowest balances and dates per account
    normalizedAccounts.forEach((acc) => {
      const accId = acc.id;
      const accOwn = accountRunningBalances[accId] - (accountHeldRunning[accId] || 0);
      if (accOwn < accountLowestBalances[accId]) {
        accountLowestBalances[accId] = accOwn;
        accountLowestDates[accId] = evt.date;
      }
    });

    if (unassignedRunningBalance < unassignedLowestBalance) {
      unassignedLowestBalance = unassignedRunningBalance;
    }

    return {
      date: evt.date,
      day: evt.day,
      originalDay: evt.originalDay ?? evt.day,
      originalDate: evt.originalDate ?? evt.date,
      // When it was due: an overdue payment's `date` is the day the forecast expects it
      dueDate: evt.originalDate ?? evt.date,
      label: evt.label,
      name: evt.name || evt.label || '',
      description: evt.description || evt.note || evt.label || '',
      category: evt.category || evt.tag || (evt.isSalary ? 'Salary' : (evt.amount > 0 ? 'Income' : 'General')),
      tag: evt.tag || evt.category || (evt.isSalary ? 'Salary' : (evt.amount > 0 ? 'Income' : 'General')),
      amount: evt.amount,
      balanceAfter,
      accountBalanceAfter: accountBalanceAfter !== null
        ? accountBalanceAfter
        : (sourceAccountBalanceAfter !== null ? sourceAccountBalanceAfter : destinationAccountBalanceAfter),
      sourceAccountBalanceAfter,
      destinationAccountBalanceAfter,
      itemType: evt.itemType,
      isSalary: Boolean(evt.isSalary),
      isIncome: Boolean(evt.isIncome || (evt.amount > 0 && (evt.itemType === 'income' || evt.itemType === 'salary'))),
      isFixed: evt.isFixed,
      isPaid: evt.isPaid,
      isPending: evt.isPending,
      isActual: evt.isActual,
      itemId: evt.itemId || null,
      transactionId: evt.transactionId || null,
      loggedAt: loggedAtByTx.get(String(evt.transactionId)) || null,
      plannedItemId: evt.plannedItemId || null,
      accountId: evt.accountId || evt.bankAccountId || evt.walletId || (targetBankId ? targetBankId : null),
      accountType: evt.accountType || null,
      bankAccountId: evt.bankAccountId || null,
      walletId: evt.walletId || null,
      transferId: evt.transferId || null,
      transferAmount: evt.transferAmount || null,
      sourceType: evt.sourceType || null,
      sourceAccountId: evt.sourceAccountId || evt.sourceBankAccountId || null,
      sourceBankAccountId: evt.sourceBankAccountId || null,
      sourceWalletId: evt.sourceWalletId || null,
      destinationType: evt.destinationType || null,
      destinationAccountId: evt.destinationAccountId || evt.destinationBankAccountId || null,
      destinationBankAccountId: evt.destinationBankAccountId || null,
      destinationWalletId: evt.destinationWalletId || null,
      origin: evt.origin || null,
      passThroughKind: evt.passThroughKind || null,
      personFundId: evt.personFundId || null,
      heldAfter: heldRunning,
      lentAfter: lentRunning,
      isCardSpend: Boolean(evt.isCardSpend),
      cardAccountId: evt.cardAccountId || null,
      cardPaymentFor: evt.cardPaymentFor || null,
      sourceIsCard: Boolean(evt.sourceIsCard),
      destinationIsCard: Boolean(evt.destinationIsCard),
      cardSourceId: evt.cardSourceId || null,
      cardDestinationId: evt.cardDestinationId || null,
      statementId: evt.statementId || null,
      cardLiabilityAfter: totalCardLiability(),
      cardBalances: { ...cardRunning },
      accountHeld: { ...accountHeldRunning },
      accountBalances: { ...accountRunningBalances }
    };
  });

  const endingBalance = currentBalance;

  if (events.length === 0) {
    lowestBalance = endingBalance - heldOpeningBalance;
    lowestDate = formatDate(year, monthNum, daysInMonth);
  }

  return {
    lowestBalance, lowestDate, getCanonicalAccId, accountRunningBalances, accountInitialBalances,
    accountHeldOpening, events, endingBalance
  };
}
