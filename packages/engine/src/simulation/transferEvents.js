import { clampDayToMonth } from '../calendar.js';
import { owedBill } from '../cardPayability.js';
import { normalizeId } from './shared.js';

/**
 * Adds transfers between own accounts to rawEvents. They cancel out in the total.
 */
export function addTransferEvents({ isCardId, transfersInput, normalizedAccounts, rawEvents, cal }) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate } = cal;
  // 5. Generate Events from Paired Account Transfers (Zero-sum on aggregate)
  (transfersInput || []).forEach((tr, trIndex) => {
    const trId = tr.id ? String(tr.id) : (tr._id ? String(tr._id) : null);
    if (trId && rawEvents.some((e) => e.itemType === 'transfer' && (String(e.transferId) === trId || String(e.transactionId) === trId))) {
      return;
    }
    let trDay = 1;
    let trDate = tr.date || formatDate(year, monthNum, 1);
    if (tr.date) {
      trDay = getRelativeDay(tr.date, year, monthNum);
      if (trDay > 0) trDay = clampDayToMonth(trDay, daysInMonth);
      trDate = tr.date;
    }

    const trAmount = Math.round(Number(tr.amount) || 0);
    if (trAmount <= 0) return;

    const sAccId = tr.sourceAccountId
      ? String(tr.sourceAccountId._id || tr.sourceAccountId.id || tr.sourceAccountId)
      : (tr.fromAccountId ? String(tr.fromAccountId) : null);
    const dAccId = tr.destinationAccountId
      ? String(tr.destinationAccountId._id || tr.destinationAccountId.id || tr.destinationAccountId)
      : (tr.toAccountId ? String(tr.toAccountId) : null);

    const sBankId = tr.sourceBankAccountId
      ? String(tr.sourceBankAccountId._id || tr.sourceBankAccountId.id || tr.sourceBankAccountId)
      : ((tr.sourceType === 'bank' || !tr.sourceType) && sAccId ? sAccId : null);
    const sWalletId = tr.sourceWalletId
      ? String(tr.sourceWalletId._id || tr.sourceWalletId.id || tr.sourceWalletId)
      : (tr.sourceType === 'wallet' && sAccId ? sAccId : null);
    const dBankId = tr.destinationBankAccountId
      ? String(tr.destinationBankAccountId._id || tr.destinationBankAccountId.id || tr.destinationBankAccountId)
      : ((tr.destinationType === 'bank' || !tr.destinationType) && dAccId ? dAccId : null);
    const dWalletId = tr.destinationWalletId
      ? String(tr.destinationWalletId._id || tr.destinationWalletId.id || tr.destinationWalletId)
      : (tr.destinationType === 'wallet' && dAccId ? dAccId : null);

    const eventLabel = tr.note ? `Transfer: ${tr.note}` : 'Paired Account Transfer';

    // If simulating an isolated single account, transfer is an actual cash inflow (+trAmount) or outflow (-trAmount)
    const isSingleAccount = normalizedAccounts.length === 1;
    let eventAmount = 0;
    if (isSingleAccount) {
      const singleAccId = String(normalizedAccounts[0].id);
      const isDst = (dBankId && String(dBankId) === singleAccId) ||
                    (dWalletId && String(dWalletId) === singleAccId) ||
                    (dAccId && String(dAccId) === singleAccId);
      const isSrc = (sBankId && String(sBankId) === singleAccId) ||
                    (sWalletId && String(sWalletId) === singleAccId) ||
                    (sAccId && String(sAccId) === singleAccId);
      if (isDst) eventAmount = trAmount;
      else if (isSrc) eventAmount = -trAmount;
    }
    const trSrcId = sAccId || sBankId || sWalletId;
    const trDstId = dAccId || dBankId || dWalletId;
    const trSrcIsCard = isCardId(trSrcId);
    const trDstIsCard = isCardId(trDstId);
    if (!isSingleAccount) {
      if (trDstIsCard && !trSrcIsCard) eventAmount = -trAmount;
      else if (trSrcIsCard && !trDstIsCard) eventAmount = trAmount;
    }

    rawEvents.push({
      day: trDay,
      date: trDate,
      label: eventLabel,
      amount: eventAmount, // Zero-sum on aggregate, but +/- for single isolated account simulation
      priority: 0,
      sourceIndex: 2000 + trIndex,
      itemType: 'transfer',
      isActual: true,
      transferId: tr.id || tr._id || null,
      transferAmount: trAmount,
      sourceIsCard: trSrcIsCard,
      destinationIsCard: trDstIsCard,
      cardSourceId: trSrcIsCard ? trSrcId : null,
      cardDestinationId: trDstIsCard ? trDstId : null,
      sourceType: tr.sourceType,
      sourceBankAccountId: sBankId,
      sourceWalletId: sWalletId,
      destinationType: tr.destinationType,
      destinationBankAccountId: dBankId,
      destinationWalletId: dWalletId
    });
  });
}

/**
 * Adds confirmed card bills not yet paid to rawEvents, on their due dates.
 */
export function addCardBillEvents({
  transactions, creditCards, normalizedAccounts, primaryBankId, designatedSalaryBankId, currentDay,
  rawEvents, cal
}) {
  const { year, monthNum, daysInMonth, getRelativeDay, formatDate } = cal;
  // 5b. Confirmed card bills not yet paid: a projected cash outflow on the due date
  // (skip if a planned card-bill transaction already represents this statement)
  creditCards.forEach((card, cardIndex) => {
    const bill = owedBill(card);
    const remaining = Math.max(0, Math.round(Number(bill?.remaining) || 0));
    if (!bill || remaining <= 0 || !bill.dueDate) return;
    const hasPlannedBill = (transactions || []).some((tx) => (
      tx && tx.status === 'planned' && (
        String(tx.destinationAccountId || '') === String(card.id)
        || (bill.statementId && String(tx.note || '').includes(`card_statement:${bill.statementId}`))
      )
    ));
    if (hasPlannedBill) return;
    if (bill.dueDate > formatDate(year, monthNum, daysInMonth)) return; // due in a later month
    let billDay = getRelativeDay(bill.dueDate, year, monthNum);
    const isOverdue = typeof currentDay === 'number' && currentDay >= 1 && billDay < currentDay;
    if (billDay < 1 || isOverdue) {
      if (!(typeof currentDay === 'number' && currentDay >= 1)) return;
      billDay = currentDay;
    }
    const payFrom = normalizeId(card.payFromAccountId);
    const payFromKnown = payFrom && normalizedAccounts.some((a) => a.id === payFrom || a.altId === payFrom);
    const payFromAcc = payFromKnown ? normalizedAccounts.find((a) => a.id === payFrom || a.altId === payFrom) : null;
    const isWalletPayer = payFromAcc && payFromAcc.type === 'wallet';
    rawEvents.push({
      day: billDay,
      date: formatDate(year, monthNum, billDay),
      originalDate: bill.dueDate,
      label: `${card.name || 'Card'} bill`,
      name: `${card.name || 'Card'} bill`,
      category: 'Card bill',
      tag: 'Card bill',
      description: isOverdue ? `${card.name || 'Card'} bill (overdue)` : `${card.name || 'Card'} bill`,
      amount: -remaining,
      priority: 0,
      sourceIndex: 3000 + cardIndex,
      itemType: 'card-bill',
      isActual: false,
      isPending: isOverdue,
      cardPaymentFor: card.id,
      statementId: bill.statementId || null,
      accountType: isWalletPayer ? 'wallet' : 'bank',
      bankAccountId: isWalletPayer ? null : (payFromKnown ? payFrom : (primaryBankId || designatedSalaryBankId)),
      walletId: isWalletPayer ? payFrom : null
    });
  });
}
