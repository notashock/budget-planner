import React from 'react';
import { formatCurrency } from '@budget/engine';
import { BuildingLibraryIcon, WalletIcon, CreditCardIcon } from './Icons.jsx';

const idOf = (a) => String(a?._id || a?.id || '');

/** Today's balance: the simulation's when there is one, else the stored one. */
function balanceOf(acc, simulation, accountSimulations) {
  for (const aId of [acc.id, acc._id].filter(Boolean).map(String)) {
    if (accountSimulations?.[aId]?.todayBalance !== undefined) return accountSimulations[aId].todayBalance;
    if (simulation?.accounts?.[aId]?.todayBalance !== undefined) return simulation.accounts[aId].todayBalance;
  }
  if (typeof acc.currentBalance === 'number' && acc.currentBalance !== 0) return acc.currentBalance;
  if (typeof acc.balance === 'number' && acc.balance !== 0) return acc.balance;
  return acc.openingBalance ?? acc.currentBalance ?? acc.balance ?? 0;
}

/**
 * Accounts as one-tap pills (the entry sheet's account picker on web and
 * Android). Banks, then wallets, then cards when allowed; the selected pill
 * is filled. Use it wherever someone picks an account inside a form.
 */
export function AccountChips({
  label,
  accountType = 'bank',
  accountId = '',
  onChange,
  bankAccounts = [],
  wallets = [],
  creditCards = [],
  currencySymbol = '₹',
  simulation = null,
  accountSimulations = {},
  showBalance = true,
  disabled = false,
  dataTestId,
  className = ''
}) {
  const options = [
    ...bankAccounts.map((a) => ({ type: 'bank', a, Icon: BuildingLibraryIcon })),
    ...wallets.map((a) => ({ type: 'wallet', a, Icon: WalletIcon })),
    ...creditCards.map((a) => ({ type: 'credit_card', a, Icon: CreditCardIcon }))
  ];
  const picked = options.find(({ type, a }) => type === accountType && idOf(a) === String(accountId));
  let note = null;
  if (picked && showBalance) {
    if (picked.type === 'credit_card') {
      const owed = typeof picked.a.outstanding === 'number' ? picked.a.outstanding : Math.max(0, -(picked.a.currentBalance || 0));
      note = { text: `Owes ${formatCurrency(owed, currencySymbol)}`, low: false };
    } else {
      const bal = balanceOf(picked.a, simulation, accountSimulations);
      const floor = picked.a.minimumBalance || 0;
      note = { text: formatCurrency(bal, currencySymbol), low: floor > 0 && bal < floor };
    }
  }
  return (
    <div className="entry-account-field">
    <div
      className={`entry-pill-strip entry-account-chips ${className}`}
      role="radiogroup"
      aria-label={label}
      data-testid={dataTestId}
    >
      {options.map(({ type, a, Icon }) => {
        const id = idOf(a);
        const selected = type === accountType && id === String(accountId);
        const name = a.name || a.bankName || (type === 'wallet' ? 'Wallet' : 'Account');
        return (
          <button
            key={`${type}-${id}`}
            type="button"
            role="radio"
            aria-checked={selected}
            className={`entry-choice-pill entry-account-chip ${selected ? 'is-selected' : ''}`}
            disabled={disabled}
              onClick={() => onChange?.({ accountType: type, accountId: id })}
          >
            <Icon size={14} className="entry-account-chip-icon" />
            <span>{name}</span>
          </button>
        );
      })}
    </div>
    {note && (
      <div className={`entry-account-balance ${note.low ? 'is-low' : ''}`} aria-live="polite">
        <span>{note.text}</span>
        {note.low && <span> · below minimum</span>}
      </div>
    )}
    </div>
  );
}

export default AccountChips;
