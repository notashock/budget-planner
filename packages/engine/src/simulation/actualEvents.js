import { clampDayToMonth } from '../calendar.js';
import {
  isSameTransaction, isPassThrough, passThroughCashSign, passThroughDeltas
} from '../simulatorParts.js';
import { normalizeId } from './shared.js';

/**
 * Adds the logged transactions to rawEvents and returns the unplanned spending among them.
 */
export function addActualEvents({
  transactions, isCardId, normalizedAccounts, primaryBankId, designatedSalaryBankId, rawEvents, salaryTx,
  cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate } = cal;
  // 4. Generate Events from Logged Transactions (Actuals)
  let totalUnplannedSpent = 0;
  (transactions || []).forEach((tx, txIndex) => {
    // Skip cancelled transactions and planned transactions (handled in plannedRecords)
    if (tx.status === 'cancelled' || tx.status === 'planned') {
      return;
    }
    // If this transaction was already fulfilled as the main salary event, skip to avoid double counting
    if (salaryTx && isSameTransaction(tx, salaryTx)) {
      return;
    }
    if (tx.origin === 'transfer') {
      let txDay = 1;
      let txDate = tx.date || formatDate(year, monthNum, 1);
      if (tx.date) {
        txDay = getRelativeDay(tx.date, year, monthNum);
        if (txDay > 0) txDay = clampDayToMonth(txDay, daysInMonth);
        txDate = tx.date;
      }
      const txAmount = Math.abs(Math.round(Number(tx.amount) || 0));
      if (txAmount <= 0) return;

      const sAccId = normalizeId(tx.accountId || tx.sourceAccountId || tx.sourceBankAccountId || tx.sourceWalletId);
      const dAccId = normalizeId(tx.destinationAccountId || tx.destinationBankAccountId || tx.destinationWalletId);

      const eventLabel = tx.note ? `Transfer: ${tx.note}` : (tx.name || 'Inter-Account Transfer');

      // If simulating an isolated single account, transfer is cash inflow (+txAmount) or outflow (-txAmount)
      const isSingleAccount = normalizedAccounts.length === 1;
      let eventAmount = 0;
      if (isSingleAccount) {
        const singleAccId = String(normalizedAccounts[0].id);
        const isDst = dAccId && String(dAccId) === singleAccId;
        const isSrc = sAccId && String(sAccId) === singleAccId;
        if (isDst) eventAmount = txAmount;
        else if (isSrc) eventAmount = -txAmount;
      }
      // Paying a card bill moves cash out of the bank; a cash advance moves cash in
      const srcIsCard = isCardId(sAccId);
      const dstIsCard = isCardId(dAccId);
      if (!isSingleAccount) {
        if (dstIsCard && !srcIsCard) eventAmount = -txAmount;
        else if (srcIsCard && !dstIsCard) eventAmount = txAmount;
      }

      rawEvents.push({
        day: txDay,
        date: txDate,
        label: eventLabel,
        name: tx.name || eventLabel,
        category: 'Transfer',
        tag: 'Transfer',
        description: tx.note || eventLabel,
        amount: eventAmount, // Zero-sum on aggregate, +/- for single account
        priority: 0,
        sourceIndex: 1000 + txIndex,
        itemType: 'transfer',
        isActual: true,
        transactionId: tx.id || tx._id || null,
        transferId: tx.transferId ? String(tx.transferId) : (tx.id || tx._id ? String(tx.id || tx._id) : null),
        transferAmount: txAmount,
        sourceIsCard: srcIsCard,
        destinationIsCard: dstIsCard,
        cardSourceId: srcIsCard ? sAccId : null,
        cardDestinationId: dstIsCard ? dAccId : null,
        sourceBankAccountId: sAccId,
        sourceAccountId: sAccId,
        destinationBankAccountId: dAccId,
        destinationAccountId: dAccId,
        origin: 'transfer'
      });
      return;
    }

    let txDay = 1;
    let txDate = tx.date || formatDate(year, monthNum, 1);
    if (tx.date) {
      txDay = getRelativeDay(tx.date, year, monthNum);
      if (txDay > 0) txDay = clampDayToMonth(txDay, daysInMonth);
      txDate = tx.date;
    }

    if (isPassThrough(tx)) {
      // Held & Lent: real cash movement on the account, never income or expense
      const ptAmount = Math.abs(Math.round(Number(tx.amount) || 0));
      if (ptAmount <= 0) return;
      const sign = passThroughCashSign(tx.origin);
      const deltas = passThroughDeltas(tx.origin, ptAmount);
      const ptBankRaw = normalizeId(tx.bankAccountId || tx.accountId);
      const ptWallRaw = normalizeId(tx.walletId);
      const ptKnownBank = ptBankRaw && normalizedAccounts.some((a) => a.id === ptBankRaw || a.altId === ptBankRaw);
      const ptKnownWall = ptWallRaw && normalizedAccounts.some((a) => a.id === ptWallRaw || a.altId === ptWallRaw);
      const ptBankId = ptKnownBank ? ptBankRaw : (!ptKnownWall ? (primaryBankId || designatedSalaryBankId) : null);
      const ptWallId = ptKnownWall ? ptWallRaw : null;
      const ptVerbs = {
        held_in: 'Holding for',
        held_return: 'Returned to',
        lent_out: 'Lent to',
        lent_repaid: 'Repaid by'
      };
      const who = tx.personName || '';
      const ptLabel = who ? `${ptVerbs[tx.origin]} ${who}` : (tx.name || ptVerbs[tx.origin]);
      rawEvents.push({
        day: txDay,
        date: txDate,
        label: ptLabel,
        name: tx.name || ptLabel,
        category: 'Held & Lent',
        tag: 'Held & Lent',
        description: tx.note || ptLabel,
        amount: sign * ptAmount,
        priority: sign > 0 ? -Infinity : 0,
        sourceIndex: 1000 + txIndex,
        itemType: 'pass-through',
        passThroughKind: tx.origin,
        personFundId: tx.personFundId || null,
        heldDelta: deltas.held,
        lentDelta: deltas.lent,
        isActual: true,
        transactionId: tx.id || tx._id || null,
        accountType: ptBankId ? 'bank' : (ptWallId ? 'wallet' : null),
        bankAccountId: ptBankId,
        walletId: ptWallId,
        origin: tx.origin
      });
      return;
    }

    const txAmount = Math.round(Number(tx.amount) || 0);
    const isIncomeTx = Boolean(tx.isIncome);
    let eventAmount = 0;
    let itemType = 'unplanned-transaction';

    if (isIncomeTx) {
      eventAmount = Math.abs(txAmount);
      itemType = 'actual-income';
    } else {
      eventAmount = txAmount > 0 ? -txAmount : Math.abs(txAmount);
      // A paid planned bill keeps its planned identity: either it links to a
      // budget item (plannedItemId) or it was created as a planned transaction
      // (origin 'planned') and settled in place. Neither is unplanned spending.
      const isSettledPlan = Boolean(tx.plannedItemId) || tx.origin === 'planned';
      if (!isSettledPlan) {
        totalUnplannedSpent += txAmount;
      }
      itemType = isSettledPlan
        ? (txAmount < 0 ? 'actual-refund' : 'actual-matched')
        : 'unplanned-transaction';
    }

    const labelPrefix = txAmount < 0 ? 'Refund: ' : (isIncomeTx ? 'Income: ' : '');
    // The entry's own name, as on Transactions; note and category only when it has none
    const txName = String(tx.name || tx.title || '').trim();
    const eventLabel = txName
      ? `${labelPrefix}${txName}`
      : tx.note
      ? `${labelPrefix}${tx.note} (${tx.tag || (isIncomeTx ? 'Income' : 'Expense')})`
      : `${labelPrefix}${tx.tag || (txAmount < 0 ? 'Refund' : (isIncomeTx ? 'Income' : 'Unplanned expense'))}`;

    const rawTxBankId = normalizeId(tx.bankAccountId || tx.accountId);
    const rawTxWallId = normalizeId(tx.walletId);
    const txCardId = isCardId(rawTxBankId) ? rawTxBankId : null;
    const isKnownTxBank = rawTxBankId && normalizedAccounts.some((a) => a.id === rawTxBankId || a.altId === rawTxBankId);
    const isKnownTxWall = rawTxWallId && normalizedAccounts.some((a) => a.id === rawTxWallId || a.altId === rawTxWallId);
    const bankId = txCardId ? null : (isKnownTxBank ? rawTxBankId : (!isKnownTxWall ? (primaryBankId || designatedSalaryBankId) : null));
    const wallId = txCardId ? null : (isKnownTxWall ? rawTxWallId : null);
    const acctType = tx.accountType || (bankId ? 'bank' : (wallId ? 'wallet' : null));

    rawEvents.push({
      day: txDay,
      date: txDate,
      label: eventLabel,
      name: txName || tx.note || tx.description || eventLabel,
      category: tx.category || tx.tag || (isIncomeTx ? 'Income' : 'General'),
      tag: tx.tag || tx.category || (isIncomeTx ? 'Income' : 'General'),
      description: tx.note || tx.description || tx.name || eventLabel,
      amount: eventAmount,
      priority: isIncomeTx ? -Infinity : 0,
      sourceIndex: 1000 + txIndex,
      itemType,
      isActual: true,
      transactionId: tx.id || tx._id || null,
      plannedItemId: tx.plannedItemId || null,
      // A card swipe is spending today, paid from cash only when the bill is paid
      isCardSpend: Boolean(txCardId),
      cardAccountId: txCardId,
      accountType: txCardId ? 'credit_card' : acctType,
      bankAccountId: bankId,
      walletId: wallId,
      isIncome: isIncomeTx,
      transferId: tx.transferId ? String(tx.transferId) : null
    });
  });

  return totalUnplannedSpent;
}
