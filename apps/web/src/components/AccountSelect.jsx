import React, { useRef, useState } from 'react';
import { formatCurrency } from '@budget/engine';
import { BuildingLibraryIcon, WalletIcon, CreditCardIcon } from './Icons.jsx';
import { MenuChevron, MenuHeading, MenuItem, MenuPanel, openWithArrows } from './ui/Menu.jsx';

/**
 * Unified Grouped Account Selector.
 * Merges Bank Accounts and Wallets into a single accessible selector with
 * live balances, account masking, and safety floor indicators.
 */
export function AccountSelect({
  accountType = 'bank',
  accountId = '',
  onChange,
  bankAccounts = [],
  wallets = [],
  creditCards = [], // shown only where spending can go on a card
  currencySymbol = '₹',
  simulation = null,
  accountSimulations = {},
  disabled = false,
  id,
  dataTestId,
  className = ''
}) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef(null);

  // Find active selected account
  const selectedAccount = accountType === 'credit_card'
    ? creditCards.find((c) => String(c._id || c.id) === String(accountId))
    : (accountType === 'bank'
      ? bankAccounts.find((b) => String(b._id || b.id) === String(accountId))
      : wallets.find((w) => String(w._id || w.id) === String(accountId)));
  // What is owed on a card (positive)
  const cardOwed = (c) => (typeof c?.outstanding === 'number' ? c.outstanding : Math.max(0, -(c?.currentBalance || 0)));

  // Determine fallback if not found
  const activeAccount = selectedAccount || (
    accountType === 'bank'
      ? (bankAccounts.find((b) => b.isPrimary) || bankAccounts[0] || wallets[0])
      : (wallets.find((w) => w.isPrimary) || wallets[0] || bankAccounts[0])
  );

  const activeType = selectedAccount
    ? accountType
    : (bankAccounts.some((b) => String(b._id || b.id) === String(activeAccount?._id || activeAccount?.id)) ? 'bank' : 'wallet');

  const getAccountBalance = (acc) => {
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
  };

  const handleSelect = (type, targetId) => {
    onChange?.({ accountType: type, accountId: targetId });
    setIsOpen(false);
  };

  const hasAnyAccount = bankAccounts.length > 0 || wallets.length > 0;

  if (!hasAnyAccount) {
    return (
      <div
        className={`app-select-trigger disabled ${className}`}
        style={{ opacity: 0.6, cursor: 'not-allowed' }}
      >
        <span className="app-select-placeholder">No Accounts Available</span>
      </div>
    );
  }

  const isCardActive = activeType === 'credit_card';
  const activeBalance = isCardActive ? cardOwed(activeAccount) : getAccountBalance(activeAccount);
  const activeMinBal = activeAccount?.minimumBalance || 0;
  const isFloorBreached = activeMinBal > 0 && activeBalance < activeMinBal;

  const nameOf = (a) => `${a.name}${a.accountNumberMasked ? ` (••••${a.accountNumberMasked})` : ''}`;
  const iconOf = { bank: BuildingLibraryIcon, wallet: WalletIcon, credit_card: CreditCardIcon };
  const ActiveIcon = iconOf[activeType];
  const sections = [
    ['bank', 'Bank accounts', bankAccounts],
    ['wallet', 'Wallets', wallets],
    ['credit_card', 'Credit cards', creditCards]
  ].filter(([, , list]) => list.length > 0);

  return (
    <div className={`custom-select-container ${className}`.trim()}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        data-testid={dataTestId}
        className={`app-select-trigger ${isOpen ? 'active' : ''}`}
        onClick={() => setIsOpen((v) => !v)}
        onKeyDown={openWithArrows(() => setIsOpen(true))}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
      >
        <span className="app-dropdown-icon"><ActiveIcon size={14} /></span>
        <span className="app-select-value">{activeAccount ? nameOf(activeAccount) : 'Select Account'}</span>
        {activeAccount?.isPrimary && <span className="app-dropdown-tag">Primary</span>}
        <span className={`app-dropdown-detail tabular-nums${isFloorBreached ? ' is-bad' : ''}`}>
          {isCardActive ? `owes ${formatCurrency(activeBalance, currencySymbol)}` : formatCurrency(activeBalance, currencySymbol)}
        </span>
        <MenuChevron />
      </button>

      <MenuPanel open={isOpen} onClose={() => setIsOpen(false)} anchorRef={triggerRef} matchWidth role="listbox">
        {sections.map(([type, title, list]) => {
          const Icon = iconOf[type];
          return (
            <React.Fragment key={type}>
              <MenuHeading>{title}</MenuHeading>
              {list.map((a) => {
                const aId = a._id || a.id;
                const isCard = type === 'credit_card';
                const bal = isCard ? cardOwed(a) : getAccountBalance(a);
                const breached = type === 'bank' && (a.minimumBalance || 0) > 0 && bal < a.minimumBalance;
                return (
                  <MenuItem
                    key={aId}
                    role="option"
                    checked={activeType === type && String(activeAccount?._id || activeAccount?.id) === String(aId)}
                    icon={<Icon size={14} />}
                    tag={a.isPrimary ? 'Primary' : null}
                    detail={(
                      <span className={breached ? 'is-bad' : undefined}>
                        {isCard ? 'owes ' : ''}{formatCurrency(bal, currencySymbol)}
                      </span>
                    )}
                    onClick={() => handleSelect(type, aId)}
                  >
                    {nameOf(a)}
                  </MenuItem>
                );
              })}
            </React.Fragment>
          );
        })}
      </MenuPanel>
    </div>
  );
}
export default AccountSelect;
