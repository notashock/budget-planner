import { getRefundableRemaining, formatCurrency, formatDisplayDate } from '@budget/engine';

const PASS_THROUGH_ORIGINS = ['held_in', 'held_return', 'lent_out', 'lent_repaid'];

/** Spends a refund can point at (not income, transfers, held/lent or other refunds), newest first. */
export function listRefundTargets(transactions, initialItem) {
  const editingId = initialItem ? String(initialItem.id || initialItem._id) : null;
  return (transactions || [])
    .filter((t) => {
      if (!t) return false;
      const id = String(t.id || t._id || '');
      if (!id || id === editingId) return false;
      const isSpent = t.status === 'successful' || (!t.status && t.origin === 'spot');
      return isSpent
        && Number(t.amount) > 0
        && !t.isIncome
        && t.direction !== 'income'
        && t.origin !== 'transfer'
        && !t.isTransfer
        && t.origin !== 'salary'
        && !t.holdingId
        && !PASS_THROUGH_ORIGINS.includes(t.origin);
    })
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 100)
    .map((t) => {
      // What is left after the refunds already linked to this spend (not counting the one being edited)
      const remaining = getRefundableRemaining(t, transactions, { excludeId: editingId });
      return {
        _id: String(t.id || t._id),
        name: t.title || t.name || t.description || t.category || 'Spend',
        paid: Math.abs(Number(t.amount) || 0),
        remaining,
        amount: remaining,
        date: t.date,
        category: t.category || t.tag,
        accountId: t.accountId || t.bankAccountId?._id || t.bankAccountId || t.walletId?._id || t.walletId || ''
      };
    });
}

/** What an edit changes, for the summary line ("Amount ₹500 → ₹450 · Date 12 Nov → 11 Nov"). */
export function describeChanges({
  initialItem, bankAccounts, wallets, currencySymbol, creditCards, mode, amount, accountId, destAccountId,
  description, date, place, isRefund, tag, incomeTag, itemType, dayOfMonth, isFixed, editSnapshot
}) {
  if (!initialItem || !editSnapshot) return [];
  const money = (v) => (v === '' || v === null || v === undefined ? '' : formatCurrency(Math.round(Number(v) * 100), currencySymbol));
  const day = (d) => (d ? formatDisplayDate(d, false) : '');
  const accountName = (id) => {
    const all = [...bankAccounts, ...wallets, ...creditCards];
    return all.find((a) => String(a._id || a.id) === String(id))?.name || '';
  };
  const out = [];
  const push = (label, from, to) => { if (String(from) !== String(to)) out.push({ label, from, to }); };
  push('Amount', money(editSnapshot.amount), money(amount));
  if (mode === 'plan' && itemType === 'recurring') push('Day', editSnapshot.dayOfMonth, Number(dayOfMonth) || 1);
  else push('Date', day(editSnapshot.date), day(date));
  push(mode === 'transfer' ? 'From' : 'Account', accountName(editSnapshot.accountId), accountName(accountId));
  if (mode === 'transfer') push('To', accountName(editSnapshot.destAccountId), accountName(destAccountId));
  push(mode === 'plan' ? 'Name' : 'Note', editSnapshot.description.trim(), description.trim());
  if (mode === 'log' || mode === 'plan') push('Category', editSnapshot.tag, tag);
  if (mode === 'income') push('Source', editSnapshot.incomeTag, incomeTag);
  if (mode === 'log' || mode === 'income') push('Place', editSnapshot.place || '', place.name.trim());
  if (mode === 'log') push('Type', editSnapshot.isRefund ? 'Refund' : 'Spend', isRefund ? 'Refund' : 'Spend');
  if (mode === 'plan') {
    push('Repeat', editSnapshot.itemType === 'recurring' ? 'Monthly' : 'Once', itemType === 'recurring' ? 'Monthly' : 'Once');
    if (itemType === 'recurring') push('Rollover', editSnapshot.isFixed ? 'Fixed' : 'Variable', isFixed ? 'Fixed' : 'Variable');
  }
  return out;
}

/** Would this spend or move leave the account under its minimum balance? */
export function findFloorBreach({
  initialItem, bankAccounts, wallets, mode, amount, accountType, accountId, isRefund, moveTarget,
  settleItem, simulation, accountSimulations
}) {
  if (settleItem || !(mode === 'log' || mode === 'transfer')) return null;
  if (mode === 'log' && isRefund) return null;
  if (mode === 'transfer' && moveTarget === 'person') return null;
  const amt = Math.round(Math.abs(Number(amount) || 0) * 100);
  if (!amt) return null;
  const pool = accountType === 'bank' ? bankAccounts : accountType === 'wallet' ? wallets : [];
  const acc = pool.find((a) => String(a.id || a._id) === String(accountId));
  if (!acc) return null;
  const minBal = getAccountMinimumBalance(acc, simulation, accountSimulations);
  if (!(minBal > 0)) return null;
  // Editing a spend only moves the balance by the difference
  const existing = mode === 'log' && initialItem ? Math.abs(Number(initialItem.amount || 0)) : 0;
  const projected = getAccountLiveBalance(acc, simulation, accountSimulations) - (amt - existing);
  return projected < minBal ? { accountName: acc.name, minimumBalance: minBal, projectedBalance: projected } : null;
}

/** The title at the top of the sheet. */
export function entrySheetTitle({ initialItem, mode, isRefund, itemType, moveTarget, settleItem }) {
  return settleItem ? 'Mark paid'
    : (mode === 'transfer' && moveTarget === 'person') ? 'Held & Lent'
    : mode === 'invest' ? 'Investment or asset'
    : mode === 'log' ? `${initialItem ? 'Edit' : 'New'} ${isRefund ? 'refund' : 'spend'}`
    : mode === 'income' ? `${initialItem ? 'Edit' : 'New'} income`
    : mode === 'plan' ? (initialItem ? 'Edit plan' : (itemType === 'recurring' ? 'New recurring bill' : 'New plan'))
    : initialItem ? 'Edit transfer' : (moveTarget === 'card' ? 'Pay a card' : 'Move money');
}

/** The account's balance today from the simulation, or its stored balance. */
function getAccountLiveBalance(acc, simulation, accountSimulations) {
  if (!acc) return 0;
  const idCandidates = [acc.id, acc._id].filter(Boolean).map(String);
  for (const aId of idCandidates) {
    if (accountSimulations?.[aId]?.todayBalance !== undefined) {
      return accountSimulations[aId].todayBalance;
    }
    if (simulation?.accounts?.[aId]?.todayBalance !== undefined) {
      return simulation.accounts[aId].todayBalance;
    }
  }
  if (typeof acc.currentBalance === 'number' && acc.currentBalance !== 0) {
    return acc.currentBalance;
  }
  if (typeof acc.balance === 'number' && acc.balance !== 0) {
    return acc.balance;
  }
  return acc.openingBalance ?? acc.currentBalance ?? acc.balance ?? 0;
}

/** The account's minimum balance from the simulation, or its stored one. */
function getAccountMinimumBalance(acc, simulation, accountSimulations) {
  if (!acc) return 0;
  const idCandidates = [acc.id, acc._id].filter(Boolean).map(String);
  for (const aId of idCandidates) {
    if (accountSimulations?.[aId]?.minimumBalance !== undefined) {
      return Number(accountSimulations[aId].minimumBalance) || 0;
    }
    if (simulation?.accounts?.[aId]?.minimumBalance !== undefined) {
      return Number(simulation.accounts[aId].minimumBalance) || 0;
    }
  }
  return Number(acc.minimumBalance || acc.safetyFloor || 0);
}
