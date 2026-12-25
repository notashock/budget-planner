import React, { useMemo, useState } from 'react';
import { formatCurrency, formatDisplayDate, formatEntryTime } from '@budget/engine';
import {
  MapPinIcon,
  CalendarIcon,
  BuildingLibraryIcon,
  WalletIcon,
  EditIcon,
  XIcon,
  CheckIcon
} from './Icons.jsx';
import { useGrowingList } from '../hooks/useGrowingList.jsx';
import { TransactionDetails } from './TransactionDetails.jsx';
import { Fold } from './motion/Fold.jsx';
import { MotionList } from './motion/MotionList.jsx';

export function TimelineList({
  events = [],
  items = [],
  transactions = [],
  safetyFloor = 0,
  currencySymbol = '₹',
  currentDay = null,
  month = null,
  selectedAccountId = 'all',
  selectedAccount = null,
  bankAccounts = [],
  wallets = [],
  creditCards = [],
  archivedAccounts = [],
  onCreditSalary = null,
  onTogglePaid = null,
  onPayTransaction = null,
  onEditTransaction = null,
  onCancelTransaction = null,
  todayOnly = false
}) {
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

  // Fast lookup map for account names; old entries keep the name of an archived account
  const accountMap = useMemo(() => {
    const map = new Map();
    (archivedAccounts || []).forEach((a) => map.set(String(a.id || a._id), a.name));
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
  }, [bankAccounts, wallets, creditCards, archivedAccounts]);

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
          transferDetail = `transfer • ${srcName} → ${dstName}`;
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

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // The month that holds today lists only today's entries; other months list every day
  const filteredEvents = todayOnly ? processedEvents.filter((evt) => evt.date === todayStr) : processedEvents;

  const [shownEvents, listEnd] = useGrowingList(filteredEvents, `${normSelectedId}|${todayOnly}`);

  const [openId, setOpenId] = useState(null); // the card that is open, one at a time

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
        </div>
      </div>
    );
  }

  // Today's entries are for viewing; they are edited on Transactions
  const canEdit = Boolean(onEditTransaction) && !todayOnly;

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

  // The same entry across reloads; two alike on one day are told apart by their order
  const seen = new Map();
  const rowIds = shownEvents.map((evt) => {
    const id = `${evt.date}-${evt.transactionId || evt.itemId || evt.label}`;
    seen.set(id, (seen.get(id) || 0) + 1);
    return seen.get(id) > 1 ? `${id}-${seen.get(id)}` : id;
  });
  const rowValue = (evt) => [evt.label, evt.displayAmount, evt.category].join('~');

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
      {isFilteringAccount && selectedAccount && (
        <div className="apple-timeline-header">
          <span className="apple-timeline-meta-chip">
            {selectedAccount.accountType === 'wallet' ? <WalletIcon size={11} /> : <BuildingLibraryIcon size={11} />}
            <span>{selectedAccount.name}</span>
            {safetyFloor > 0 && (
              <span className="apple-timeline-meta-muted">• Minimum {formatCurrency(safetyFloor, currencySymbol)}</span>
            )}
          </span>
        </div>
      )}

      {filteredEvents.length === 0 ? (
        <p className="timeline-quiet-day">Nothing today</p>
      ) : (
        <MotionList
          version={shownEvents.map((evt, i) => `${rowIds[i]}:${rowValue(evt)}`).join('|')}
          still={`${normSelectedId}|${month?.year}-${month?.month}`}
        >
        <div className="timeline-list apple-tx-group tx-cards-container timeline-grouped">
          {shownEvents.map((evt, idx) => {
            const isPreMonth = evt.day < 0;
            const isToday = currentDay !== null && evt.day === currentDay;

            const isTransfer = evt.itemType === 'transfer';
            const isSalary = Boolean(evt.isSalary || evt.itemType === 'salary');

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
            const cancelTarget = onCancelTransaction && isPlanned && !isSalary ? resolveTargetItem(evt) : null;
            // An event with no saved entry behind it has nothing to cancel
            const canCancel = Boolean(cancelTarget && cancelTarget !== evt);

            // Account attribution & icon
            const bId = evt.bankAccountId ? String(evt.bankAccountId._id || evt.bankAccountId.id || evt.bankAccountId) : '';
            const wId = evt.walletId ? String(evt.walletId._id || evt.walletId.id || evt.walletId) : '';
            const isWallet = Boolean(wId || evt.walletId || evt.accountType === 'wallet' || evt.sourceType === 'wallet');
            const accountName = isFilteringAccount && selectedAccount
              ? selectedAccount.name
              : evt.isCardSpend
                ? (accountMap.get(String(evt.cardAccountId || '')) || 'Credit card')
                : (accountMap.get(bId || wId) || (isWallet ? 'Wallet' : 'Bank Account'));

            // Amount formatting & classes
            let formattedAmount = '';
            let amountClass = 'amount-neutral';
            if (evt.itemType === 'transfer' && !isFilteringAccount) {
              formattedAmount = formatCurrency(evt.transferAmount, currencySymbol);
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
              evt.date !== todayStr && // today's own day line already says so
              currentDay !== null &&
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

            const isOpen = openId === rowIds[idx];
            const target = isOpen ? resolveTargetItem(evt) : null;
            const entryTime = formatEntryTime(evt);
            const floorVal = safetyFloor || 0;
            const isBreached = evt.isBreach || (floorVal > 0 && evt.displayBalance < floorVal);
            const isNearFloor = !isBreached && floorVal > 0 && evt.displayBalance <= floorVal * 1.15;
            const healthClass = isBreached ? 'balance-breached' : (isNearFloor ? 'balance-warning' : 'balance-healthy');

            return (
              <React.Fragment key={rowIds[idx]}>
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
                  <div className="timeline-day-header" data-row={`day-${evt.date}`} role="heading" aria-level={4}>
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
                  data-row={rowIds[idx]}
                  data-value={rowValue(evt)}
                  className={`apple-tx-row tx-card timeline-card timeline-event-row ${isOpen ? 'is-open ' : ''}${isBreached ? 'row-breached' : ''} ${isPlanned ? 'planned' : 'settled'} ${cardTypeClass}`}
                >
                  {/* Same round button as the Planned list on Transactions */}
                  {isPlanned && (
                    <button
                      type="button"
                      className={`tx-mark-paid timeline-mark-paid ${isOverdue ? 'overdue' : ''}`}
                      onClick={(e) => { e.stopPropagation(); handleQuickPay(evt); }}
                      title="Mark as paid"
                      aria-label="Mark paid"
                    >
                      <CheckIcon size={12} />
                    </button>
                  )}

                  {/* Left Zone: Title, Status Tags & Account Attribution */}
                  <div className="tx-card-left timeline-event-info">
                    <div className="tx-card-headline">
                      <button
                        type="button"
                        className="tx-card-title timeline-event-label tx-row-open"
                        title={evt.label}
                        aria-expanded={isOpen}
                        onClick={() => setOpenId(isOpen ? null : rowIds[idx])}
                      >
                        {evt.label}
                      </button>

                      {/* Status / Type Tags */}
                      {isTransfer && <span className="apple-tx-tag tx-tag tag-transfer">Transfer</span>}
                      {evt.origin === 'goal' && <span className="apple-tx-tag tx-tag tag-goal">Goal</span>}
                      {evt.isPaid && evt.originalDay && evt.originalDay !== evt.day && !evt.isPending && (
                        <span className="apple-tx-tag tx-tag tag-settled" title={`Paid on day ${evt.day}, planned for day ${evt.originalDay}`}>
                          Was day {evt.originalDay}
                        </span>
                      )}
                      {/* One status word per row: Overdue, Due, Planned or Paid */}
                      {isOverdue && (
                        <span
                          className="apple-tx-tag tx-tag tag-overdue"
                          title={evt.isPending ? `Planned for day ${evt.originalDay} and not paid yet; the money is still in today's balance.` : undefined}
                        >
                          Overdue
                        </span>
                      )}
                      {isDue && <span className="apple-tx-tag tx-tag tag-due">Due</span>}
                      {isUpcoming && <span className="apple-tx-tag tx-tag tag-upcoming">Planned</span>}
                      {!isPlanned && !isTransfer && (evt.isActual || evt.isPaid || evt.status === 'successful') && (
                        <span className="apple-tx-tag tx-tag tag-settled">{evt.displayAmount > 0 ? 'Received' : 'Paid'}</span>
                      )}
                    </div>

                    {/* Metadata Row: Only account and date */}
                    <div className="tx-card-account">
                      <span className="tx-account-name">
                        <span className="timeline-event-type">
                          {isTransfer ? String(evt.transferDetail || 'Transfer').replace(/^transfer • /, '') : accountName}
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
                        {isBreached && 'below minimum · '}
                        bal {formatCurrency(evt.displayBalance, currencySymbol)}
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

                    {(canEdit || canCancel) && (
                      <div className="tx-card-actions" onClick={(e) => e.stopPropagation()}>
                          {canCancel && (
                            <button
                              type="button"
                              className="apple-tx-btn-action tx-btn-action delete"
                              onClick={() => onCancelTransaction(cancelTarget)}
                              title="Cancel"
                              aria-label={`Cancel ${evt.label}`}
                            >
                              <XIcon size={13} />
                            </button>
                          )}
                          {canEdit && <button
                            type="button"
                            className="apple-tx-btn-action tx-btn-action"
                            onClick={() => onEditTransaction(resolveTargetItem(evt))}
                            title="Edit entry"
                            aria-label="Edit entry"
                          >
                            <EditIcon size={13} />
                          </button>}
                      </div>
                    )}
                  </div>
                  <Fold open={isOpen} reveal className="tx-row-fold">
                    <TransactionDetails
                      rows={[
                        ['Type', isTransfer ? 'Transfer' : isCredit ? 'Income' : 'Spend'],
                        ['Date', [formatDisplayDate(evt.date, true), entryTime].filter(Boolean).join(', ')],
                        !isTransfer && ['Category', evt.category || target?.category],
                        ['Account', isTransfer ? String(evt.transferDetail || '').replace(/^transfer • /, '') : accountName],
                        ['Place', target?.location],
                        ['Note', target?.note !== evt.label && target?.note],
                        ['Status', isOverdue ? 'Planned · Overdue' : isDue ? 'Planned · Due soon' : isPlanned ? 'Planned' : 'Paid', isPlanned ? 'warn' : 'good'],
                        evt.displayBalance != null && ['Balance after', formatCurrency(evt.displayBalance, currencySymbol)]
                      ]}
                      // Today's list is for viewing; its planned rows can still be paid or cancelled
                      actions={[
                        onEditTransaction && !isTransfer && target !== evt && (canEdit || canCancel) && { label: 'Edit', onClick: () => onEditTransaction(target) },
                        isPlanned && { label: 'Mark as paid', tone: 'good', onClick: () => handleQuickPay(evt) },
                        canCancel && { label: 'Cancel payment', tone: 'bad', onClick: () => onCancelTransaction(cancelTarget) }
                      ].filter(Boolean)}
                    />
                  </Fold>
                </div>
              </React.Fragment>
            );
          })}
          {listEnd}
        </div>
        </MotionList>
      )}
    </div>
  );
}

