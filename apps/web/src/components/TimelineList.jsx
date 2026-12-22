import React, { useState, useMemo } from 'react';
import { formatCurrency, formatDisplayDate, formatEntryTime } from '@budget/engine';
import {
  MapPinIcon,
  CheckCircleIcon,
  CalendarIcon,
  AlertTriangleIcon,
  TargetIcon,
  BuildingLibraryIcon,
  WalletIcon,
  ArrowRightLeftIcon,
  TagIcon,
  ZapIcon,
  BanknoteIcon,
  TrendingUpIcon,
  EditIcon,
  CheckIcon
} from './Icons.jsx';
import { useGrowingList } from '../hooks/useGrowingList.jsx';

function getCategoryInfo(evt) {
  const cat = (evt.category || evt.tag || '').toLowerCase();
  const label = (evt.label || evt.name || '').toLowerCase();
  const type = (evt.itemType || evt.origin || '').toLowerCase();

  if (evt.itemType === 'transfer' || evt.isTransfer) {
    return { name: 'Transfer', Icon: ArrowRightLeftIcon, color: 'var(--text-secondary)', bg: 'var(--surface-subtle)' };
  }
  if (evt.isSalary || evt.itemType === 'salary' || cat.includes('salary') || label.includes('salary')) {
    return { name: 'Salary', Icon: TrendingUpIcon, color: 'var(--cat-green)', bg: 'color-mix(in srgb, var(--cat-green) 12%, transparent)' };
  }
  if (evt.origin === 'goal' || cat.includes('goal')) {
    return { name: 'Goal', Icon: TargetIcon, color: 'var(--cat-indigo)', bg: 'color-mix(in srgb, var(--cat-indigo) 12%, transparent)' };
  }
  if (cat.includes('food') || label.includes('food') || label.includes('grocery') || label.includes('lunch') || label.includes('dinner') || label.includes('swiggy') || label.includes('zomato') || label.includes('cafe')) {
    return { name: 'Food', Icon: TagIcon, color: 'var(--cat-amber)', bg: 'color-mix(in srgb, var(--cat-amber) 12%, transparent)' };
  }
  if (cat.includes('travel') || label.includes('travel') || label.includes('uber') || label.includes('ola') || label.includes('fuel') || label.includes('petrol') || label.includes('flight') || label.includes('metro')) {
    return { name: 'Travel', Icon: MapPinIcon, color: 'var(--cat-cyan)', bg: 'color-mix(in srgb, var(--cat-cyan) 12%, transparent)' };
  }
  if (cat.includes('util') || label.includes('bill') || label.includes('electric') || label.includes('wifi') || label.includes('rent') || label.includes('water')) {
    return { name: 'Bills', Icon: ZapIcon, color: 'var(--cat-yellow)', bg: 'color-mix(in srgb, var(--cat-yellow) 12%, transparent)' };
  }
  if (cat.includes('health') || label.includes('doctor') || label.includes('med') || label.includes('pharmacy') || label.includes('gym')) {
    return { name: 'Health', Icon: TagIcon, color: 'var(--cat-pink)', bg: 'color-mix(in srgb, var(--cat-pink) 12%, transparent)' };
  }
  if (evt.amount > 0 || type.includes('income')) {
    return { name: 'Income', Icon: BanknoteIcon, color: 'var(--cat-green)', bg: 'color-mix(in srgb, var(--cat-green) 12%, transparent)' };
  }
  const tagLabel = evt.category || evt.tag;
  return { name: tagLabel || 'Expense', Icon: TagIcon, color: 'var(--text-secondary)', bg: 'var(--surface-subtle)' };
}

function getRelativeDateBadge(eventDateStr, todayDateStr) {
  if (!eventDateStr || !todayDateStr) return null;
  const [y1, m1, d1] = eventDateStr.split('-').map(Number);
  const [y2, m2, d2] = todayDateStr.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return null;
  const date1 = new Date(y1, m1 - 1, d1);
  const date2 = new Date(y2, m2 - 1, d2);
  const diffDays = Math.round((date1 - date2) / (1000 * 60 * 60 * 24));

  if (diffDays === 0) return { label: 'Today', type: 'today' };
  if (diffDays === 1) return { label: 'Tomorrow', type: 'tomorrow' };
  if (diffDays === -1) return { label: 'Yesterday', type: 'yesterday' };
  if (diffDays > 1 && diffDays <= 7) return { label: `In ${diffDays} days`, type: 'upcoming' };
  if (diffDays > 7 && diffDays <= 28) return { label: `In ${Math.round(diffDays / 7)}w`, type: 'upcoming' };
  if (diffDays < -1 && diffDays >= -7) return { label: `${Math.abs(diffDays)}d ago`, type: 'past' };
  if (diffDays < -7 && diffDays >= -28) return { label: `${Math.round(Math.abs(diffDays) / 7)}w ago`, type: 'past' };
  return null;
}

export function TimelineList({
  events = [],
  items = [],
  transactions = [],
  safetyFloor = 0,
  currencySymbol = '₹',
  selectedDay = null,
  onSelectDay = null,
  currentDay = null,
  month = null,
  selectedAccountId = 'all',
  selectedAccount = null,
  bankAccounts = [],
  wallets = [],
  creditCards = [],
  onCreditSalary = null,
  onTogglePaid = null,
  onPayTransaction = null,
  onEditTransaction = null
}) {
  const [filterType, setFilterType] = useState('all');

  const resolveTargetItem = (evt) => {
    if (evt.transaction) return evt.transaction;
    if (evt.item) return evt.item;
    if (evt.raw) return evt.raw;
    if (evt.transactionId) {
      const match = (transactions || []).find((t) => String(t._id || t.id) === String(evt.transactionId));
      if (match) return match;
    }
    if (evt.itemId) {
      const match = (items || []).find((i) => String(i._id || i.id) === String(evt.itemId));
      if (match) return match;
    }
    return evt;
  };

  // Fast lookup map for account names (banks and wallets)
  const accountMap = useMemo(() => {
    const map = new Map();
    (bankAccounts || []).forEach((b) => {
      if (b._id) map.set(String(b._id), b.name);
      if (b.id) map.set(String(b.id), b.name);
    });
    (wallets || []).forEach((w) => {
      if (w._id) map.set(String(w._id), w.name);
      if (w.id) map.set(String(w.id), w.name);
    });
    (creditCards || []).forEach((c) => {
      if (c.id || c._id) map.set(String(c.id || c._id), c.name);
    });
    return map;
  }, [bankAccounts, wallets, creditCards]);

  const normSelectedId = String(selectedAccountId || '');
  const isFilteringAccount = Boolean(normSelectedId && normSelectedId !== 'all');

  // Enriched events with account-specific amounts, running balances, transfer details, and breaches
  const processedEvents = useMemo(() => {
    if (!events || events.length === 0) return [];

    let runningBal = Number(selectedAccount?.openingBalance) || 0;

    return events.map((evt, idx) => {
      let displayAmount = evt.amount;
      let displayBalance = evt.balanceAfter;
      let transferDetail = null;
      let isTransferOut = false;
      let isTransferIn = false;

      if (isFilteringAccount) {
        if (evt.itemType === 'transfer') {
          const sBank = evt.sourceBankAccountId
            ? String(evt.sourceBankAccountId._id || evt.sourceBankAccountId.id || evt.sourceBankAccountId)
            : '';
          const sWall = evt.sourceWalletId
            ? String(evt.sourceWalletId._id || evt.sourceWalletId.id || evt.sourceWalletId)
            : '';
          const dBank = evt.destinationBankAccountId
            ? String(evt.destinationBankAccountId._id || evt.destinationBankAccountId.id || evt.destinationBankAccountId)
            : '';
          const dWall = evt.destinationWalletId
            ? String(evt.destinationWalletId._id || evt.destinationWalletId.id || evt.destinationWalletId)
            : '';

          const isSource = Boolean((sBank && sBank === normSelectedId) || (sWall && sWall === normSelectedId));
          const isDest = Boolean((dBank && dBank === normSelectedId) || (dWall && dWall === normSelectedId));
          const trAmt = Math.abs(Number(evt.transferAmount) || 0);

          if (isSource) {
            isTransferOut = true;
            displayAmount = -trAmt;
            const destName = accountMap.get(dBank || dWall) || (evt.destinationType === 'wallet' ? 'Wallet' : 'Bank Account');
            transferDetail = `transfer • sent to ${destName}`;
            displayBalance = evt.sourceAccountBalanceAfter;
          } else if (isDest) {
            isTransferIn = true;
            displayAmount = trAmt;
            const srcName = accountMap.get(sBank || sWall) || (evt.sourceType === 'wallet' ? 'Wallet' : 'Bank Account');
            transferDetail = `transfer • received from ${srcName}`;
            displayBalance = evt.destinationAccountBalanceAfter;
          } else {
            displayAmount = evt.amount;
            transferDetail = 'transfer';
            displayBalance = evt.accountBalanceAfter;
          }
        } else {
          displayAmount = evt.amount;
          displayBalance = evt.accountBalances?.[normSelectedId] ?? evt.accountBalanceAfter;
          const bId = evt.bankAccountId ? String(evt.bankAccountId._id || evt.bankAccountId.id || evt.bankAccountId) : '';
          const wId = evt.walletId ? String(evt.walletId._id || evt.walletId.id || evt.walletId) : '';
          const acctName = accountMap.get(bId || wId) || selectedAccount?.name || 'Account';
          const isSalaryEvt = Boolean(evt.isSalary || evt.itemType === 'salary');
          const salaryTypeDesc = evt.isActual ? 'salary • credited' : 'salary • planned';
          const rawType = evt.itemType || evt.origin || 'planned';
          const typeLabel = String(rawType).replace('-', ' ');
          const baseType = evt.itemType === 'actual-income'
            ? 'income • actual credited'
            : isSalaryEvt
              ? salaryTypeDesc
              : `${typeLabel} ${evt.isActual ? '• actual' : evt.isPending ? `• pending (orig. Day ${evt.originalDay})` : (evt.isPaid ? (evt.originalDay && evt.originalDay !== evt.day ? `• paid (orig. Day ${evt.originalDay})` : '• paid') : '• planned')}${evt.isFixed ? ' • fixed' : ''}`;
          transferDetail = acctName ? `${baseType} • ${acctName}` : baseType;
        }

        // Sequential running balance reconstruction for isolated account view
        runningBal += (Number(displayAmount) || 0);
        if (displayBalance === undefined || displayBalance === null || isNaN(displayBalance)) {
          displayBalance = runningBal;
        }
      } else {
        // Unified mode
        displayAmount = evt.amount;
        displayBalance = evt.balanceAfter;

        if (evt.itemType === 'transfer') {
          const sBank = evt.sourceBankAccountId ? String(evt.sourceBankAccountId._id || evt.sourceBankAccountId.id || evt.sourceBankAccountId) : '';
          const sWall = evt.sourceWalletId ? String(evt.sourceWalletId._id || evt.sourceWalletId.id || evt.sourceWalletId) : '';
          const dBank = evt.destinationBankAccountId ? String(evt.destinationBankAccountId._id || evt.destinationBankAccountId.id || evt.destinationBankAccountId) : '';
          const dWall = evt.destinationWalletId ? String(evt.destinationWalletId._id || evt.destinationWalletId.id || evt.destinationWalletId) : '';
          const srcName = accountMap.get(sBank || sWall) || 'Account';
          const dstName = accountMap.get(dBank || dWall) || 'Account';
          transferDetail = `transfer • ${srcName} → ${dstName} (net ${currencySymbol}0)`;
        } else {
          const bId = evt.bankAccountId ? String(evt.bankAccountId._id || evt.bankAccountId.id || evt.bankAccountId) : '';
          const wId = evt.walletId ? String(evt.walletId._id || evt.walletId.id || evt.walletId) : '';
          const acctName = accountMap.get(bId || wId);
          const isSalaryEvt = Boolean(evt.isSalary || evt.itemType === 'salary');
          const salaryTypeDesc = evt.isActual ? 'salary • credited' : 'salary • planned';
          const rawType = evt.itemType || evt.origin || 'planned';
          const typeLabel = String(rawType).replace('-', ' ');
          const baseType = evt.itemType === 'actual-income'
            ? 'income • actual credited'
            : isSalaryEvt
              ? salaryTypeDesc
              : `${typeLabel} ${evt.isActual ? '• actual' : evt.isPending ? `• pending (orig. Day ${evt.originalDay})` : (evt.isPaid ? (evt.originalDay && evt.originalDay !== evt.day ? `• paid (orig. Day ${evt.originalDay})` : '• paid') : '• planned')}${evt.isFixed ? ' • fixed' : ''}`;
          transferDetail = acctName ? `${baseType} • ${acctName}` : baseType;
        }
      }

      // Check breach against active safety floor (account minimum balance in account mode, unified floor in unified mode)
      const isBreach = typeof displayBalance === 'number' && !isNaN(displayBalance) && displayBalance < safetyFloor;

      return {
        ...evt,
        displayAmount,
        displayBalance,
        transferDetail,
        isTransferOut,
        isTransferIn,
        isBreach
      };
    });
  }, [events, isFilteringAccount, normSelectedId, selectedAccount, accountMap, safetyFloor, currencySymbol]);

  // Apply filters
  let filteredEvents = processedEvents.filter((evt) => {
    // 1. Day selection from chart
    if (selectedDay !== null && evt.day !== selectedDay) {
      return false;
    }

    // 2. Type filter pill
    if (filterType === 'incomes') return evt.displayAmount > 0;
    if (filterType === 'planned') return !evt.isActual && evt.displayAmount < 0;
    if (filterType === 'pending') return Boolean(evt.isPending);
    if (filterType === 'actuals') return evt.isActual;
    if (filterType === 'breaches') return evt.isBreach;
    return true;
  });

  const [shownEvents, listEnd] = useGrowingList(filteredEvents, `${normSelectedId}|${filterType}|${selectedDay}`);

  if (!processedEvents || processedEvents.length === 0) {
    return (
      <div className="apple-timeline-section">
        <div className="apple-tx-empty-state tx-empty-state">
          <div className="apple-tx-empty-icon">
            <CalendarIcon size={24} />
          </div>
          <div className="apple-tx-empty-title tx-empty-text">No Timeline Events</div>
          <p className="apple-tx-empty-sub">
            {isFilteringAccount ? (
              <>No timeline events recorded for <strong>{selectedAccount?.name || 'this account'}</strong> this month.</>
            ) : (
              'No timeline events generated for this month.'
            )}
          </p>
          {isFilteringAccount && onSelectDay && selectedDay !== null && (
            <button
              type="button"
              className="filter-pill apple-chip"
              onClick={() => onSelectDay(null)}
            >
              Reset day filter
            </button>
          )}
        </div>
      </div>
    );
  }

  // Count filter items using account-specific display values
  const counts = {
    all: processedEvents.length,
    incomes: processedEvents.filter((e) => e.displayAmount > 0).length,
    planned: processedEvents.filter((e) => !e.isActual && e.displayAmount < 0).length,
    pending: processedEvents.filter((e) => e.isPending).length,
    actuals: processedEvents.filter((e) => e.isActual).length,
    breaches: processedEvents.filter((e) => e.isBreach).length
  };

  // Per-date totals for the statement-style day headers (net = sum of signed amounts;
  // in unified mode transfers net to zero, in account mode they count as in/out)
  const dayGroups = new Map();
  filteredEvents.forEach((evt) => {
    const g = dayGroups.get(evt.date) || { net: 0, count: 0 };
    const amt = Number(evt.displayAmount);
    g.net += Number.isFinite(amt) ? amt : 0;
    g.count += 1;
    dayGroups.set(evt.date, g);
  });

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  const handleQuickPay = (evt) => {
    const targetId = evt.transactionId || evt.itemId || evt._id || evt.id;
    if (!targetId) return;
    const rawAcc = evt.bankAccountId || evt.walletId || evt.accountId || (selectedAccount?.id || selectedAccount?._id);
    const resolvedAccountId = rawAcc ? (rawAcc.id || rawAcc._id || rawAcc) : null;
    const payData = {
      amount: Math.abs(evt.amount || 0),
      date: todayStr,
      accountId: resolvedAccountId ? String(resolvedAccountId) : undefined
    };
    if (onPayTransaction) {
      onPayTransaction(targetId, payData);
    } else if (onTogglePaid) {
      onTogglePaid(targetId, true);
    }
  };

  return (
    <div className="apple-timeline-section">
      {/* Section header — mirrors the Transactions page: title left, contextual chips right */}
      <div className="apple-timeline-header">
        <div className="apple-timeline-title-group">
          <h2 className="apple-timeline-title">Timeline</h2>
          {isFilteringAccount && selectedAccount && (
            <span className="apple-timeline-meta-chip">
              {selectedAccount.accountType === 'wallet' ? <WalletIcon size={11} /> : <BuildingLibraryIcon size={11} />}
              <span>{selectedAccount.name}</span>
              {safetyFloor > 0 && (
                <span className="apple-timeline-meta-muted">• Min Floor {formatCurrency(safetyFloor, currencySymbol)}</span>
              )}
            </span>
          )}
        </div>

        {selectedDay !== null && (
          <div className="apple-timeline-day-filter">
            <span className="apple-timeline-day-chip">Day {selectedDay} filtered</span>
            <button
              type="button"
              className="filter-pill apple-chip"
              onClick={() => onSelectDay?.(null)}
            >
              Show all days
            </button>
          </div>
        )}
      </div>

      {/* Filter Tabs / Pills */}
      <div className="timeline-filters-row apple-segmented-bar timeline-segmented-bar" role="tablist" aria-label="Timeline Filters">
        {[
          { id: 'all', label: 'All', count: counts.all },
          { id: 'incomes', label: 'Income', count: counts.incomes },
          { id: 'planned', label: 'Planned', count: counts.planned },
          ...(counts.pending > 0 ? [{ id: 'pending', label: 'Pending', count: counts.pending }] : []),
          { id: 'actuals', label: 'Paid', count: counts.actuals },
          { id: 'breaches', label: 'Below minimum', count: counts.breaches }
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filterType === tab.id}
            className={`apple-segmented-tab timeline-filter-btn ${filterType === tab.id ? 'active' : ''}`}
            onClick={() => setFilterType(tab.id)}
          >
            <span>{tab.label}</span>
            <span className="apple-segmented-count filter-count tabular-nums">{tab.count}</span>
          </button>
        ))}
      </div>

      {filteredEvents.length === 0 ? (
        <div className="apple-tx-empty-state tx-empty-state">
          <div className="apple-tx-empty-icon">
            <CheckCircleIcon size={24} />
          </div>
          <p className="apple-tx-empty-sub">No events match the selected filter.</p>
          <button
            type="button"
            className="filter-pill apple-chip"
            onClick={() => {
              setFilterType('all');
              onSelectDay?.(null);
            }}
          >
            Reset all filters
          </button>
        </div>
      ) : (
        <div className="timeline-list apple-tx-group tx-cards-container timeline-grouped">
          {shownEvents.map((evt, idx) => {
            const isPreMonth = evt.day < 0;
            const isSelected = selectedDay === evt.day;
            const isToday = currentDay !== null && evt.day === currentDay;

            const isTransfer = evt.itemType === 'transfer';
            const isSalary = Boolean(evt.isSalary || evt.itemType === 'salary');
            const isIncome = isSalary || evt.itemType === 'actual-income' || evt.type === 'income' || evt.itemType === 'income';

            // Planned identification:
            // Settled items, actuals, transfers, or paid items are NOT planned.
            const isPlanned = !isTransfer && !evt.isActual && !evt.isPaid && (
              evt.itemType === 'planned-item' ||
              evt.itemType === 'planned-transaction' ||
              evt.isPlanned ||
              evt.isPending ||
              evt.status === 'planned' ||
              (evt.displayAmount < 0 && !evt.isActual)
            );

            // Due vs Overdue status
            const targetDay = currentDay !== null ? currentDay : (month?.daysInMonth || 30);
            const isOverdue = isPlanned && (
              evt.isPending ||
              (evt.date && todayStr ? evt.date < todayStr : Number(evt.day) < Number(targetDay))
            );
            const isDue = isPlanned && !isOverdue && (
              (evt.date && todayStr ? evt.date === todayStr : Number(evt.day) === Number(targetDay))
            );
            const isUpcoming = isPlanned && !isOverdue && !isDue;

            // Account attribution & icon
            const bId = evt.bankAccountId ? String(evt.bankAccountId._id || evt.bankAccountId.id || evt.bankAccountId) : '';
            const wId = evt.walletId ? String(evt.walletId._id || evt.walletId.id || evt.walletId) : '';
            const isWallet = Boolean(wId || evt.walletId || evt.accountType === 'wallet' || evt.sourceType === 'wallet');
            const accountName = isFilteringAccount && selectedAccount
              ? selectedAccount.name
              : evt.isCardSpend
                ? (accountMap.get(String(evt.cardAccountId || '')) || 'Credit card')
                : (accountMap.get(bId || wId) || (isWallet ? 'Wallet' : 'Bank Account'));

            // Category detection & relative date badge
            const categoryInfo = getCategoryInfo(evt);
            const CategoryIcon = categoryInfo.Icon;
            const relativeDate = getRelativeDateBadge(evt.date, todayStr);

            // Amount formatting & classes
            let formattedAmount = '';
            let amountClass = 'amount-neutral';
            if (evt.itemType === 'transfer' && !isFilteringAccount) {
              formattedAmount = `⇄ ${formatCurrency(evt.transferAmount, currencySymbol)}`;
              amountClass = 'amount-neutral';
            } else if (evt.displayAmount > 0) {
              formattedAmount = `+${formatCurrency(evt.displayAmount, currencySymbol)}`;
              amountClass = 'amount-credit positive';
            } else {
              formattedAmount = formatCurrency(evt.displayAmount, currencySymbol);
              amountClass = 'amount-debit';
            }

            // Description / transfer detail text for audit & backwards test compatibility
            const rawType = evt.itemType || evt.origin || 'planned';
            const typeLabel = String(rawType).replace('-', ' ');
            const metaDescription = evt.transferDetail || (
              evt.itemType === 'actual-income'
                ? 'income • actual credited'
                : isSalary
                  ? (evt.isActual ? 'salary • credited' : 'salary • planned')
                  : `${typeLabel} ${evt.isActual ? '• actual' : evt.isPending ? `• pending (orig. Day ${evt.originalDay})` : (evt.isPaid ? (evt.originalDay && evt.originalDay !== evt.day ? `• paid (orig. Day ${evt.originalDay})` : '• paid') : '• planned')}${evt.isFixed ? ' • fixed' : ''}`
            );

            // Check if we should insert the "Today" marker right before this event
            // when this is the first event on or after currentDay
            const showTodayMarker =
              currentDay !== null &&
              selectedDay === null &&
              evt.day >= currentDay &&
              (idx === 0 || filteredEvents[idx - 1].day < currentDay);

            // Statement-style day header: first row of each date
            const showDayHeader = idx === 0 || filteredEvents[idx - 1].date !== evt.date;
            const dayGroup = showDayHeader ? dayGroups.get(evt.date) : null;

            const isCredit = evt.displayAmount > 0 || isSalary;
            const cardTypeClass = isOverdue
              ? 'row-overdue has-overdue'
              : isDue
                ? 'row-due has-due'
                : isCredit
                  ? 'row-income has-credit'
                  : isTransfer
                    ? 'row-transfer'
                    : evt.origin === 'goal'
                      ? 'row-goal'
                      : isPlanned
                        ? 'row-planned'
                        : 'row-settled';

            const entryTime = formatEntryTime(evt);
            const floorVal = safetyFloor || 0;
            const isBreached = evt.isBreach || (floorVal > 0 && evt.displayBalance < floorVal);
            const isNearFloor = !isBreached && floorVal > 0 && evt.displayBalance <= floorVal * 1.15;
            const healthClass = isBreached ? 'balance-breached' : (isNearFloor ? 'balance-warning' : 'balance-healthy');

            // Leading glyph tone — same palette as the Transactions page rows
            const glyphClass = isTransfer
              ? 'transfer'
              : evt.origin === 'goal'
                ? 'goal'
                : isCredit
                  ? 'credit'
                  : isOverdue
                    ? 'overdue'
                    : isDue
                      ? 'due'
                      : isWallet
                        ? 'wallet'
                        : isPlanned
                          ? 'upcoming'
                          : 'debit';

            return (
              <React.Fragment key={`${evt.date}-${evt.sourceIndex || idx}`}>
                {showTodayMarker && (
                  <div className="timeline-today-divider">
                    <div className="today-line" />
                    <span className="today-badge">
                      <MapPinIcon size={12} color="currentColor" />
                      Today ({formatDisplayDate(todayStr, true)})
                    </span>
                    <div className="today-line" />
                  </div>
                )}

                {showDayHeader && dayGroup && (
                  <div className="timeline-day-header" role="heading" aria-level={4}>
                    <span className="tdh-date">
                      {formatDisplayDate(evt.date, true)}
                      {evt.date === todayStr && <span className="tdh-today">Today</span>}
                    </span>
                    <span className="tdh-meta">
                      <span className="tdh-count">{dayGroup.count} {dayGroup.count === 1 ? 'entry' : 'entries'}</span>
                      <span className={`tdh-net tabular-nums ${dayGroup.net > 0 ? 'net-in' : dayGroup.net < 0 ? 'net-out' : ''}`}>
                        {dayGroup.net > 0 ? '+' : ''}{formatCurrency(dayGroup.net, currencySymbol)}
                      </span>
                    </span>
                  </div>
                )}

                <div
                  className={`apple-tx-row tx-card timeline-card timeline-event-row ${isSelected ? 'selected' : ''} ${isBreached ? 'row-breached' : ''} ${isPlanned ? 'planned' : 'settled'} ${cardTypeClass}`}
                  onClick={() => onSelectDay?.(isSelected ? null : evt.day)}
                  title="Click to focus this day on the balance chart"
                >
                  {/* Left Glyph Badge */}
                  <div className={`apple-tx-icon-box ${glyphClass}`}>
                    <CategoryIcon size={16} />
                  </div>

                  {/* Left Zone: Title, Status Tags & Account Attribution */}
                  <div className="tx-card-left timeline-event-info">
                    <div className="tx-card-headline">
                      <span className="tx-card-title timeline-event-label" title={evt.label}>{evt.label}</span>

                      {/* Status / Type Tags */}
                      {isTransfer && (
                        <span className="apple-tx-tag tx-tag tag-transfer">
                          <ArrowRightLeftIcon size={10} />
                          <span>Transfer</span>
                        </span>
                      )}
                      {evt.origin === 'goal' && (
                        <span className="apple-tx-tag tx-tag tag-goal">
                          <TargetIcon size={10} />
                          <span>Goal</span>
                        </span>
                      )}
                      {isSalary && evt.isActual && (
                        <span className="apple-tx-tag tx-tag tag-settled tag-credited">
                          <CheckIcon size={11} strokeWidth={2.6} /> Credited
                        </span>
                      )}
                      {evt.isPaid && evt.originalDay && evt.originalDay !== evt.day && !evt.isPending && (
                        <span
                          className="apple-tx-tag tx-tag tag-settled"
                          title={`Paid on Day ${evt.day} (originally scheduled for Day ${evt.originalDay})`}
                        >
                          Orig Day {evt.originalDay}
                        </span>
                      )}
                      {isPlanned && isOverdue && (
                        <span
                          className="apple-tx-tag tx-tag tag-overdue"
                          title="Past its date and unpaid; the cash is still in today's balance."
                        >
                          <AlertTriangleIcon size={10} />
                          <span>Overdue</span>
                        </span>
                      )}
                      {isPlanned && isDue && (
                        <span className="apple-tx-tag tx-tag tag-due">
                          <CalendarIcon size={10} />
                          <span>Due</span>
                        </span>
                      )}
                      {isPlanned && isUpcoming && (
                        <span className="apple-tx-tag tx-tag tag-upcoming">
                          Upcoming
                        </span>
                      )}
                      {!isPlanned && !isTransfer && !isSalary && (evt.isActual || evt.isPaid || evt.status === 'successful') && (
                        <span className="apple-tx-tag tx-tag tag-settled">
                          Settled
                        </span>
                      )}
                    </div>

                    {/* Metadata Row: Only account and date */}
                    <div className="tx-card-account">
                      <span className="tx-account-name">
                        {isTransfer ? (
                          <ArrowRightLeftIcon size={11} />
                        ) : isWallet ? (
                          <WalletIcon size={11} />
                        ) : (
                          <BuildingLibraryIcon size={11} />
                        )}
                        <span className="timeline-event-type">
                          {isTransfer ? (evt.transferDetail || 'Transfer') : (isIncome ? (evt.transferDetail || accountName) : accountName)}
                        </span>
                      </span>
                      {/* An overdue payment sits on the day the forecast expects it: say when it was due */}
                      {evt.isPending && evt.dueDate && (
                        <span className="tabular-nums">• due {formatDisplayDate(evt.dueDate, false)}</span>
                      )}
                      <span className="tx-date-inline tabular-nums">
                        <span className="tx-meta-dot">•</span>
                        {formatDisplayDate(evt.date, true)}
                      </span>
                      {entryTime && (
                        <span className="event-time-text tabular-nums">
                          <span className="tx-meta-dot">•</span>
                          {entryTime}
                        </span>
                      )}
                    </div>
                    {/* Running balance: compact status-colored chip as a trailing third line (left zone) */}
                    {evt.displayBalance !== undefined && evt.displayBalance !== null && (
                      <div
                        className={`tx-balance-chip timeline-event-balance ${healthClass} tabular-nums`}
                      >
                        {isBreached && <span className="inline-breach-glyph">▲ </span>}
                        bal: {formatCurrency(evt.displayBalance, currencySymbol)}
                      </div>
                    )}
                  </div>

                  {/* Center Zone: Date Badge */}
                  <div className="tx-card-center timeline-event-date">
                    <span className={`tx-date-badge event-date-text tabular-nums ${isOverdue ? 'date-overdue' : (isDue ? 'date-due' : '')}`}>
                      {formatDisplayDate(evt.date, true)}
                    </span>
                  </div>

                  {/* Right Zone: Amounts & Settle/Edit Action */}
                  <div className="tx-card-right timeline-event-numbers">
                    <div className="tx-card-amount-col">
                      <span className={`tx-amount-display timeline-event-amount tabular-nums ${amountClass}`}>
                        {formattedAmount}
                      </span>
                    </div>

                    {/* Action buttons: Mark as Paid for planned, Edit button */}
                    {(Boolean(onEditTransaction) || isPlanned) && (
                      <div className="tx-card-actions" onClick={(e) => e.stopPropagation()}>
                        {isPlanned && (
                          <button
                            type="button"
                            className="apple-tx-btn-settle tx-btn-settle"
                            onClick={() => handleQuickPay(evt)}
                            title="Mark as paid (confirm actual amount and date)"
                            aria-label="Mark as Paid (Settle)"
                          >
                            <CheckCircleIcon size={12} strokeWidth={2.4} />
                            <span>Mark as Paid</span>
                          </button>
                        )}
                        {onEditTransaction && (
                          <button
                            type="button"
                            className="apple-tx-btn-action tx-btn-action"
                            onClick={() => onEditTransaction(resolveTargetItem(evt))}
                            title="Edit entry"
                            aria-label="Edit entry"
                          >
                            <EditIcon size={13} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
          {listEnd}
        </div>
      )}
    </div>
  );
}

