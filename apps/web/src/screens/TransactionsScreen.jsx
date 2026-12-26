import React, { useState, useMemo, useEffect, useRef, useDeferredValue } from 'react';
import { matchesSearch } from '../utils/searchText.js';
import { formatCurrency, formatDisplayDate, formatEntryTime, isLinkedRefund, linkRefunds } from '@budget/engine';
import { XIcon, SearchIcon, EyeIcon, CheckIcon, EditIcon, TrashIcon, ArrowRightLeftIcon } from '../components/Icons.jsx';
import { SortFilterMenu } from '../components/SortFilterMenu.jsx';
import { ScreenHeader } from '../components/ScreenHeader.jsx';
import { AnimatedModal } from '../components/AnimatedModal.jsx';
import { ReclassifyHeldLentModal } from '../components/ReclassifyHeldLentModal.jsx';
import { SettleSheet, needsPayDetails } from '../components/SettleSheet.jsx';
import { useGrowingList } from '../hooks/useGrowingList.jsx';
import { SpendingCard } from '../components/SpendingCard.jsx';
import { RefundRows, RefundTag } from '../components/RefundRows.jsx';
import { TransactionDetails } from '../components/TransactionDetails.jsx';
import { placeRow } from '../components/PlaceLink.jsx';
import { Fold } from '../components/motion/Fold.jsx';
import { MotionList } from '../components/motion/MotionList.jsx';
import { SlidingThumb } from '../components/motion/SlidingThumb.jsx';
import { isStill } from '../components/motion/springs.js';
import { holdView, releaseView } from '../utils/viewing.js';
import { localTodayIso } from '../utils/localDate.js';

// Held & Lent money (ADR 0069): moves cash, never income or spending
const PASS_THROUGH_IN = ['held_in', 'lent_repaid'];
const PASS_THROUGH_OUT = ['held_return', 'lent_out'];
const PASS_THROUGH_TAG = { held_in: 'Held', held_return: 'Returned', lent_out: 'Lent', lent_repaid: 'Repaid' };

const STATUS_TEXT = { due: 'Planned · Due soon', overdue: 'Planned · Overdue' };
const idOf = (tx) => String(tx.id || tx._id);
/** What a row shows: when it changes, the entry was edited. */
const rowValue = (tx, amount = tx.amount) => [tx.name, amount, tx.plannedAmount, tx.category, tx.accountId, tx.note, tx.location].join('~');

const SORT_OPTIONS = [
  { value: 'recent', label: 'Most recent' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'amount-desc', label: 'Amount: high to low' },
  { value: 'amount-asc', label: 'Amount: low to high' }
];

const PLANNED_FILTERS = [
  { value: 'all', label: 'All statuses' },
  { value: 'due', label: 'Due' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'upcoming', label: 'Planned' }
];

/** Day header for a YYYY-MM-DD date: "Today · Mon 23", "Yesterday · Sun 22", else "Thu, 5 Nov". */
export function dayLabel(dateStr, todayStr) {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return 'No date';
  const diff = Math.round((d - new Date(`${todayStr}T00:00:00`)) / 86400000);
  if (Math.abs(diff) > 1) return formatDisplayDate(dateStr, true);
  const short = `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.getDate()}`;
  if (diff === 0) return `Today · ${short}`;
  if (diff === -1) return `Yesterday · ${short}`;
  return `Tomorrow · ${short}`;
}

/** Groups an already-sorted list by day, keeping its order. pinOverdue puts overdue items first under "Overdue". */
export function groupByDay(list, getDate, todayStr, { pinOverdue = false } = {}) {
  const groups = [];
  const byKey = new Map();
  for (const tx of list) {
    const overdue = pinOverdue && tx.derivedStatus === 'overdue';
    const day = (getDate(tx) || '').slice(0, 10);
    const key = overdue ? 'overdue' : (day || 'none');
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: overdue ? 'Overdue' : (day ? dayLabel(day, todayStr) : 'No date'), overdue, items: [] };
      byKey.set(key, group);
      if (overdue) groups.unshift(group); else groups.push(group);
    }
    group.items.push(tx);
  }
  return groups;
}

export function TransactionsScreen({
  transactions = [],
  currencySymbol = '₹',
  bankAccounts = [],
  wallets = [],
  isReviewMode = false,
  onEditTransaction,
  onPayTransaction,
  onQuickPay,
  onCancelTransaction,
  onDeleteTransaction,
  onHeldLentChanged,
  // Held/lent rows: delete and open the form again with the same details
  onRelogHeldLent,
  creditCards = [],
  // Named on old entries, never offered as a choice
  archivedAccounts = [],
  simulation = null,
  month = null,
  // Given while older entries are still on the server: loads the next part
  onLoadEarlier
}) {
  // Main view segment: 'transactions' (successful) vs 'planned' (commitments)
  const [activeSegment, setActiveSegment] = useState('transactions'); // 'transactions' | 'planned'
  
  // Search & Filtering States
  const [searchQuery, setSearchQuery] = useState('');
  // From the tap on the search box until it is empty and left: its card stays at the
  // top and gives up the spending line, so the results have the room
  const [searchFocused, setSearchFocused] = useState(false);
  const searching = searchFocused || searchQuery !== '';
  const panelRef = useRef(null);
  const blurTimer = useRef(null);
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [reclassifyTx, setReclassifyTx] = useState(null);
  const [relogTx, setRelogTx] = useState(null);
  const [relogging, setRelogging] = useState(false);
  const [relogError, setRelogError] = useState('');
  const [plannedFilter, setPlannedFilter] = useState('all'); // 'all' | 'due' | 'overdue' | 'upcoming'
  const [selectedAccountFilter, setSelectedAccountFilter] = useState('all');
  const [sortBy, setSortBy] = useState('recent'); // 'recent' | 'oldest' | 'amount-desc' | 'amount-asc'
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [openId, setOpenId] = useState(null); // the card that is open, one at a time

  // Modals for Actions
  const [payingTx, setPayingTx] = useState(null);

  const now = new Date();
  const todayStr = localTodayIso(now);

  // Close modals on Escape
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (payingTx) setPayingTx(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [payingTx]);

  const searched = useRef(false);
  const resultsTop = useRef(0); // where the page is scrolled to for the first result
  useEffect(() => {
    const behavior = isStill() ? 'auto' : 'smooth';
    if (!searching) {
      if (searched.current && window.scrollY > 0) window.scrollTo({ top: 0, behavior });
      return undefined;
    }
    searched.current = true;
    holdView(panelRef, { firm: true });
    // On a phone the title makes way too
    const phone = window.matchMedia?.('(max-width: 767px)').matches;
    resultsTop.current = phone ? panelRef.current.getBoundingClientRect().top + window.scrollY - 8 : 0;
    if (phone) window.scrollTo({ top: resultsTop.current, behavior });
    return () => releaseView(panelRef);
  }, [searching]);

  // Combined accounts list
  const allAccounts = useMemo(() => {
    return [
      ...bankAccounts.map((b) => ({ ...b, accountType: 'bank' })),
      ...wallets.map((w) => ({ ...w, accountType: 'wallet' })),
      ...creditCards.map((c) => ({ ...c, accountType: 'credit_card' }))
    ];
  }, [bankAccounts, wallets, creditCards]);


  // Partition transactions
  const successfulTransactions = useMemo(() => {
    return transactions.filter((t) => t.status === 'successful');
  }, [transactions]);

  const plannedTransactions = useMemo(() => {
    return transactions.filter((t) => t.status === 'planned');
  }, [transactions]);

  // A spend shows what it came to after its refunds, which sit under it
  const links = useMemo(() => linkRefunds(successfulTransactions), [successfulTransactions]);

  const dueCount = useMemo(() => {
    return plannedTransactions.filter((t) => t.derivedStatus === 'due').length;
  }, [plannedTransactions]);

  const overdueCount = useMemo(() => {
    return plannedTransactions.filter((t) => t.derivedStatus === 'overdue').length;
  }, [plannedTransactions]);

  // One tap pays the planned amount today; App's message has Undo and Details
  const handleQuickMarkPaid = (tx) => {
    if (needsPayDetails(tx)) {
      setPayingTx(tx);
      return;
    }
    onQuickPay?.(tx.id || tx._id, {
      amount: tx.plannedAmount ?? Math.abs(tx.amount || 0),
      date: todayStr,
      accountId: tx.accountId || undefined
    });
  };

  // O(1) Indexed Account Map for lightning-fast search & filtering
  const accountLookupMap = useMemo(() => {
    const map = new Map();
    for (const acc of [...archivedAccounts.map((a) => ({ ...a, accountType: a.type })), ...allAccounts]) {
      const id = acc.id || acc._id;
      if (id) {
        map.set(String(id), {
          id: String(id),
          name: acc.name,
          nameLower: (acc.name || '').toLowerCase(),
          accountType: acc.accountType
        });
      }
    }
    return map;
  }, [allAccounts, archivedAccounts]);

  // React 18 useDeferredValue for 120fps responsive typing
  const deferredSearch = useDeferredValue(searchQuery);

  // Other words, other results: from the first one
  useEffect(() => {
    if (deferredSearch && window.scrollY > resultsTop.current) window.scrollTo({ top: resultsTop.current, behavior: 'auto' });
  }, [deferredSearch]);

  // Pre-tokenized search query (split once per search query change, not per transaction)
  const searchTokens = useMemo(() => {
    const q = deferredSearch?.trim()?.toLowerCase();
    if (!q) return null;
    return q.split(/\s+/).filter(Boolean);
  }, [deferredSearch]);

  // High-performance transaction comparator avoiding localeCompare overhead
  const compareTransactions = (a, b, sortType, isPlanned = false) => {
    if (sortType === 'amount-desc') {
      const amtA = isPlanned ? Math.abs(a.plannedAmount ?? a.amount ?? 0) : Math.abs(links.netAmount(a));
      const amtB = isPlanned ? Math.abs(b.plannedAmount ?? b.amount ?? 0) : Math.abs(links.netAmount(b));
      return amtB - amtA;
    }
    if (sortType === 'amount-asc') {
      const amtA = isPlanned ? Math.abs(a.plannedAmount ?? a.amount ?? 0) : Math.abs(links.netAmount(a));
      const amtB = isPlanned ? Math.abs(b.plannedAmount ?? b.amount ?? 0) : Math.abs(links.netAmount(b));
      return amtA - amtB;
    }
    if (sortType === 'oldest') {
      const dateA = (isPlanned ? (a.plannedDate || a.date) : a.date) || '';
      const dateB = (isPlanned ? (b.plannedDate || b.date) : b.date) || '';
      return dateA > dateB ? 1 : dateA < dateB ? -1 : (a.loggedAt || '').localeCompare(b.loggedAt || '');
    }
    // Default 'recent'
    if (isPlanned) {
      if (a.derivedStatus === 'overdue' && b.derivedStatus !== 'overdue') return -1;
      if (b.derivedStatus === 'overdue' && a.derivedStatus !== 'overdue') return 1;
      if (a.derivedStatus === 'due' && b.derivedStatus !== 'due') return -1;
      if (b.derivedStatus === 'due' && a.derivedStatus !== 'due') return 1;
      const dateA = a.plannedDate || a.date || '';
      const dateB = b.plannedDate || b.date || '';
      return dateA < dateB ? -1 : dateA > dateB ? 1 : 0;
    }
    const dateA = a.date || '';
    const dateB = b.date || '';
    // Same day: the last one logged first
    return dateB > dateA ? 1 : dateB < dateA ? -1 : (b.loggedAt || '').localeCompare(a.loggedAt || '');
  };

  // Fast single-pass filtered and sorted successful transactions
  const displayedSuccessful = useMemo(() => {
    if (!successfulTransactions.length) return [];
    const inAccount = (tx) => selectedAccountFilter === 'all' || tx.accountId === selectedAccountFilter
      || (tx.origin === 'transfer' && tx.destinationAccountId === selectedAccountFilter);
    const isFound = (tx) => {
      const acc = accountLookupMap.get(String(tx.accountId));
      const destAcc = accountLookupMap.get(String(tx.destinationAccountId));
      const haystack = `${tx.name || ''} ${tx.note || ''} ${tx.location || ''} ${tx.category || ''} ${acc?.nameLower || ''} ${destAcc?.nameLower || ''}`.toLowerCase();
      return matchesSearch(searchTokens, haystack, tx.amount) || matchesSearch(searchTokens, haystack, links.netAmount(tx));
    };
    const list = [];
    for (let i = 0; i < successfulTransactions.length; i++) {
      const tx = successfulTransactions[i];
      if (!inAccount(tx)) continue;
      // A refund comes with its spend, and finds it
      const spend = links.spendOf(tx);
      if (spend && inAccount(spend)) continue;
      if (searchTokens && !isFound(tx) && !links.refundsOf(tx).some(isFound)) continue;
      list.push(tx);
    }
    return list.sort((a, b) => compareTransactions(a, b, sortBy, false));
  }, [successfulTransactions, links, selectedAccountFilter, searchTokens, accountLookupMap, sortBy]);

  // Fast single-pass filtered and sorted planned transactions
  const displayedPlanned = useMemo(() => {
    if (!plannedTransactions.length) return [];
    const list = [];
    for (let i = 0; i < plannedTransactions.length; i++) {
      const tx = plannedTransactions[i];
      if (selectedAccountFilter !== 'all') {
        if (tx.origin === 'transfer') {
          if (tx.accountId !== selectedAccountFilter && tx.destinationAccountId !== selectedAccountFilter) continue;
        } else if (tx.accountId !== selectedAccountFilter) {
          continue;
        }
      }
      if (plannedFilter !== 'all') {
        if (plannedFilter === 'due' && tx.derivedStatus !== 'due') continue;
        if (plannedFilter === 'overdue' && tx.derivedStatus !== 'overdue') continue;
        if (plannedFilter === 'upcoming' && tx.derivedStatus !== 'planned') continue;
      }
      if (searchTokens) {
        const acc = accountLookupMap.get(String(tx.accountId));
        const destAcc = accountLookupMap.get(String(tx.destinationAccountId));
        const haystack = `${tx.name || ''} ${tx.note || ''} ${tx.location || ''} ${tx.category || ''} ${acc?.nameLower || ''} ${destAcc?.nameLower || ''}`.toLowerCase();
        if (!matchesSearch(searchTokens, haystack, tx.plannedAmount || tx.amount)) continue;
      }
      list.push(tx);
    }
    return list.sort((a, b) => compareTransactions(a, b, sortBy, true));
  }, [plannedTransactions, selectedAccountFilter, plannedFilter, searchTokens, accountLookupMap, sortBy]);

  const hasUrgentCommitments = overdueCount > 0 || dueCount > 0;

  // Only the open tab is drawn, and a long one in steps
  const listKey = [activeSegment, selectedAccountFilter, plannedFilter, sortBy, deferredSearch].join('|');
  const [shownRows, listEnd] = useGrowingList(activeSegment === 'planned' ? displayedPlanned : displayedSuccessful, listKey);

  // Without a month the list is the whole history, loaded a part at a time
  const earlierEntries = onLoadEarlier && (
    <div className="list-more">
      <button type="button" className="btn-subtle" disabled={loadingEarlier} onClick={async () => {
        setLoadingEarlier(true);
        try { await onLoadEarlier(); } finally { setLoadingEarlier(false); }
      }}>
        {loadingEarlier ? 'Loading…' : 'Show earlier entries'}
      </button>
    </div>
  );

  const accountName = (id) => accountLookupMap.get(String(id))?.name;
  // Day headers only make sense when the list is in date order
  const isGrouped = sortBy === 'recent' || sortBy === 'oldest';
  const groupsFor = (list, getDate, pinOverdue) => (isGrouped
    ? groupByDay(list, getDate, todayStr, { pinOverdue })
    : [{ key: 'all', label: null, items: list }]);

  // "Spending in November": paid spend this month less its refunds, by category
  const spendEvents = useMemo(() => successfulTransactions
    .filter((t) => !t.isIncome && t.origin !== 'transfer'
      && !PASS_THROUGH_IN.includes(t.origin) && !PASS_THROUGH_OUT.includes(t.origin) && t.amount > 0)
    .map((t) => ({ amount: -links.netAmount(t), category: t.category, origin: t.origin, isActual: true })), [successfulTransactions, links]);
  const monthName = month?.month
    ? new Date(month.year, month.month - 1, 1).toLocaleDateString('en-US', { month: 'long' })
    : 'this month';

  const listGroups = [
    { label: 'Sort', value: sortBy, onChange: setSortBy, options: SORT_OPTIONS },
    {
      label: 'Account',
      value: selectedAccountFilter,
      onChange: setSelectedAccountFilter,
      options: [{ value: 'all', label: 'All accounts' }, ...allAccounts.map((a) => ({ value: a.id || a._id, label: a.name }))],
    },
    activeSegment === 'planned' && { label: 'Status', value: plannedFilter, onChange: setPlannedFilter, options: PLANNED_FILTERS },
  ].filter(Boolean);

  const activeFilterChips = [
    sortBy !== 'recent' && {
      key: 'sort',
      label: SORT_OPTIONS.find((o) => o.value === sortBy)?.label,
      clear: () => setSortBy('recent'),
    },
    selectedAccountFilter !== 'all' && {
      key: 'account',
      label: accountName(selectedAccountFilter) || 'Account',
      clear: () => setSelectedAccountFilter('all'),
    },
    activeSegment === 'planned' && plannedFilter !== 'all' && {
      key: 'status',
      label: PLANNED_FILTERS.find((o) => o.value === plannedFilter)?.label,
      clear: () => setPlannedFilter('all'),
    },
  ].filter(Boolean);

  /** The title opens its card; its click area is the whole row (transactions-list.css). */
  const cardTitle = (tx, title) => (
    <button
      type="button"
      className="tx-card-title tx-row-open"
      aria-expanded={openId === idOf(tx)}
      onClick={() => setOpenId((v) => (v === idOf(tx) ? null : idOf(tx)))}
    >
      {title}
    </button>
  );
  const rowProps = (tx) => ({ 'data-row': idOf(tx), 'data-value': rowValue(tx, links.netAmount(tx)) });

  const paidActions = (tx) => {
    const isPassThrough = PASS_THROUGH_IN.includes(tx.origin) || PASS_THROUGH_OUT.includes(tx.origin);
    const canReclassify = !isPassThrough && tx.origin !== 'transfer' && tx.origin !== 'goal' && tx.origin !== 'salary' && !tx.goalId;
    return isReviewMode ? [] : [
      !isPassThrough && { label: 'Edit', icon: EditIcon, onClick: () => onEditTransaction?.(tx) },
      isPassThrough && onRelogHeldLent && {
        label: 'Change',
        icon: EditIcon,
        onClick: () => { setRelogError(''); setRelogTx(tx); },
      },
      canReclassify && { label: 'Move to Held & Lent', icon: ArrowRightLeftIcon, onClick: () => setReclassifyTx(tx) },
      { label: 'Delete', icon: TrashIcon, tone: 'bad', onClick: () => onDeleteTransaction?.(tx.id || tx._id) },
    ].filter(Boolean);
  };

  const renderPaidRow = (tx) => {
    const isTransfer = tx.origin === 'transfer';
    const isPassThrough = PASS_THROUGH_IN.includes(tx.origin) || PASS_THROUGH_OUT.includes(tx.origin);
    const isIncome = Boolean(tx.isIncome);
    const isRefund = tx.amount < 0 && !isIncome && !isPassThrough;
    const isCredit = isIncome || isRefund || PASS_THROUGH_IN.includes(tx.origin);

    const refunds = links.refundsOf(tx);

    const amount = formatCurrency(Math.abs(links.netAmount(tx)), currencySymbol);
    const formattedAmount = isTransfer ? amount : `${isCredit ? '+' : '−'}${amount}`;
    const amountClass = isTransfer ? 'amount-neutral' : (isCredit ? 'amount-credit' : 'amount-debit');
    // A transfer nobody named goes by its note, such as 'Visa bill'
    const name = isTransfer && tx.note && (!tx.name || tx.name === 'Inter-Account Transfer') ? tx.note : tx.name;
    const title = name || (isTransfer ? 'Inter-Account Transfer' : tx.note || tx.category || 'Transaction');
    const accountText = isTransfer
      ? `${accountName(tx.accountId) || 'Source'} → ${accountName(tx.destinationAccountId) || 'Destination'}`
      : (accountName(tx.accountId) || 'Default Account');
    const refundOriginal = links.spendOf(tx);
    const time = formatEntryTime(tx);
    // Time, category and place are inside the card
    const caption = [!isGrouped && formatDisplayDate(tx.date, true), accountText, tx.note && tx.note !== title && tx.note]
      .filter(Boolean).join(' · ');

    return (
      <div key={idOf(tx)} {...rowProps(tx)} className={`tx-row${openId === idOf(tx) ? ' is-open' : ''}`}>
        <div className="tx-row-main">
          <div className="tx-row-title">
            {cardTitle(tx, title)}
            {tx.origin === 'goal' && <span className="apple-tx-tag tag-goal tx-tag">Goal</span>}
            {isPassThrough && (
              <span className="apple-tx-tag tag-held tx-tag" title="Not income or spending">{PASS_THROUGH_TAG[tx.origin]}</span>
            )}
            <RefundTag refunds={refunds} />
            {isLinkedRefund(tx) && (
              <span className="apple-tx-tag tx-tag" data-testid="refund-for-tag">
                Refund for {refundOriginal ? (refundOriginal.title || refundOriginal.name || 'a spend') : 'an earlier spend'}
              </span>
            )}
          </div>
          <div className="tx-row-caption">{caption}</div>
        </div>
        <span className="tx-col tx-col-account">{accountText}</span>
        <span className="tx-col tx-col-date tabular-nums">{formatDisplayDate(tx.date, true)}</span>
        <span className={`tx-amount-display tabular-nums ${amountClass}`}>{formattedAmount}</span>
        <Fold open={openId === idOf(tx)} reveal className="tx-row-fold">
          <TransactionDetails
            rows={[
              ['Type', isTransfer ? 'Transfer' : isPassThrough ? `Held or lent, money ${isCredit ? 'in' : 'out'}` : isRefund ? 'Refund' : isIncome ? 'Income' : 'Spend'],
              ['Date', [formatDisplayDate(tx.date, true), time].filter(Boolean).join(', ')],
              isTransfer ? ['From', accountName(tx.accountId) || 'Source'] : ['Category', tx.category || 'Uncategorised'],
              isTransfer ? ['To', accountName(tx.destinationAccountId) || 'Destination'] : ['Account', accountText],
              placeRow(tx),
              ['Note', tx.note !== tx.name && tx.note],
              ['Status', 'Paid', 'good'],
              refunds.length > 0 && ['Amount paid', formatCurrency(tx.amount, currencySymbol)]
            ]}
            actions={paidActions(tx)}
          >
            <RefundRows
              refunds={refunds}
              accountName={(refund) => accountName(refund.accountId) || 'Default Account'}
              currencySymbol={currencySymbol}
              actionsFor={paidActions}
            />
          </TransactionDetails>
        </Fold>
      </div>
    );
  };

  const renderPlannedRow = (tx) => {
    const isOverdue = tx.derivedStatus === 'overdue';
    const isDue = tx.derivedStatus === 'due';
    const plannedAmt = tx.plannedAmount !== undefined && tx.plannedAmount !== null ? tx.plannedAmount : Math.abs(tx.amount || 0);
    const date = tx.plannedDate || tx.date;
    const title = tx.name || tx.category;
    const isSalary = tx.origin === 'salary';
    const accountText = accountName(tx.accountId) || 'Default Account';
    const caption = [accountText, (!isGrouped || isOverdue) && formatDisplayDate(date, true)]
      .filter(Boolean).join(' · ');

    return (
      <div key={idOf(tx)} {...rowProps(tx)} className={`tx-row planned${isOverdue ? ' overdue' : ''}${isDue ? ' due' : ''}${openId === idOf(tx) ? ' is-open' : ''}`}>
        {isReviewMode ? <span className="tx-mark-paid-spacer" aria-hidden="true" /> : (
          <button
            type="button"
            className="tx-mark-paid"
            onClick={() => handleQuickMarkPaid(tx)}
            title={tx.isIncome ? 'Confirm salary deposit' : 'Mark as paid'}
            aria-label="Mark Paid"
          >
            <CheckIcon size={12} />
          </button>
        )}
        <div className="tx-row-main">
          <div className="tx-row-title">
            {cardTitle(tx, title)}
            {isDue && <span className="apple-tx-tag tag-due tx-tag">Due</span>}
            {tx.origin === 'goal' && <span className="apple-tx-tag tag-goal tx-tag">Goal</span>}
          </div>
          <div className="tx-row-caption">{caption}</div>
        </div>
        <span className="tx-col tx-col-account">{accountText}</span>
        <span className="tx-col tx-col-date tabular-nums">{formatDisplayDate(date, true)}</span>
        <span className="tx-amount-display tabular-nums">
          {isSalary && plannedAmt === 0 ? '—' : formatCurrency(plannedAmt, currencySymbol)}
        </span>
        <div className="tx-row-actions">
          {/* The planned salary is not a payment to call off by a slip of the finger: only its open card can */}
          {!isReviewMode && !isSalary && (
            <button type="button" className="tx-cancel" onClick={() => onCancelTransaction?.(tx)} title="Cancel" aria-label={`Cancel ${title}`}>
              <XIcon size={13} />
            </button>
          )}
        </div>
        <Fold open={openId === idOf(tx)} reveal className="tx-row-fold">
          <TransactionDetails
            rows={[
              ['Type', tx.isIncome ? 'Income' : 'Spend'],
              ['Date', formatDisplayDate(date, true)],
              ['Category', tx.category || 'Uncategorised'],
              ['Account', accountText],
              placeRow(tx),
              ['Note', tx.note !== tx.name && tx.note],
              ['Status', STATUS_TEXT[tx.derivedStatus] || 'Planned', 'warn']
            ]}
            actions={isReviewMode ? [] : [
              { label: 'Edit', icon: EditIcon, onClick: () => onEditTransaction?.(tx) },
              { label: 'Mark as paid', icon: CheckIcon, tone: 'good', onClick: () => setPayingTx(tx) },
              { label: 'Cancel payment', icon: XIcon, tone: 'bad', onClick: () => onCancelTransaction?.(tx) }
            ]}
          />
        </Fold>
      </div>
    );
  };

  const renderList = (list, getDate, renderRow, planned) => (
    <MotionList
      version={list.map((tx) => `${idOf(tx)}:${getDate(tx)}:${rowValue(tx, links.netAmount(tx))}`).join('|')}
      still={`${listKey}|${month?.year}-${month?.month}`}
    >
    <div className={`tx-list${planned ? ' planned' : ''}`}>
      <div className="tx-col-head" aria-hidden="true">
        {planned && <span />}
        <span>Name</span><span>Account</span><span>Date</span>
        <span className="tx-col-amount">Amount</span>{planned && <span />}
      </div>
      {groupsFor(list, getDate, planned).map((group) => (
        <section key={group.key} className="tx-day" aria-label={group.label || 'Transactions'}>
          {group.label && <h3 data-row={`day-${group.key}`} className={`tx-day-header${group.overdue ? ' overdue' : ''}`}>{group.label}</h3>}
          {group.items.map(renderRow)}
        </section>
      ))}
    </div>
    </MotionList>
  );

  return (
    <div className={`transactions-screen${searching ? ' is-searching' : ''}`} style={{ paddingBottom: '90px' }}>
      <div className="apple-tx-header-row-1">
        <ScreenHeader
          className="apple-tx-title-group tx-desktop-header"
          title="Transactions"
          actions={<SortFilterMenu label="Sort and filter" groups={listGroups} />}
        />

        {isReviewMode && (
          <span className="review-badge-tag desktop-only" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 12px' }}>
            <EyeIcon size={13} /> Preview
          </span>
        )}
      </div>

      {/* One card, a line between its parts: search, Paid / Planned, the month's spending */}
      <section ref={panelRef} className="tx-panel" aria-label="Search and sections">
        <label className="tx-panel-search">
          <SearchIcon size={14} />
          <input autoComplete="off"
            type="text"
            placeholder="Search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => {
              clearTimeout(blurTimer.current);
              setSearchFocused(true);
            }}
            onBlur={() => {
              // After the tap that left the box has landed, or the row under it would move away
              blurTimer.current = setTimeout(() => setSearchFocused(false), 250);
            }}
            aria-label="Search transactions"
          />
          {searchQuery && (
            <button type="button" className="tx-panel-clear" onClick={() => setSearchQuery('')} title="Clear search">
              <XIcon size={12} />
            </button>
          )}
        </label>

        <div className="tx-panel-tabs" role="tablist" aria-label="Transaction Sections">
          <SlidingThumb />
          <button
            type="button"
            role="tab"
            id="tab-transactions"
            data-testid="tab-transactions"
            aria-selected={activeSegment === 'transactions'}
            aria-controls="panel-transactions"
            className={`tx-panel-tab${activeSegment === 'transactions' ? ' active' : ''}`}
            onClick={() => setActiveSegment('transactions')}
          >
            <span>Paid</span>
            <span className="tx-panel-count">{displayedSuccessful.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="tab-planned"
            data-testid="tab-planned"
            aria-selected={activeSegment === 'planned'}
            aria-controls="panel-planned"
            className={`tx-panel-tab${activeSegment === 'planned' ? ' active' : ''}`}
            onClick={() => setActiveSegment('planned')}
          >
            <span>Planned</span>
            {hasUrgentCommitments ? (
              <span className="tx-tab-urgent-pill">
                {overdueCount > 0 ? `${overdueCount} Overdue` : `${dueCount} Due`}
              </span>
            ) : (
              <span className="tx-panel-count">{displayedPlanned.length}</span>
            )}
          </button>
        </div>

        <SpendingCard
          title={`Spending in ${monthName}`}
          events={spendEvents}
          currencySymbol={currencySymbol}
          shown={activeSegment === 'transactions' && !searching}
          open={showBreakdown}
          onToggle={() => setShowBreakdown((v) => !v)}
        />
      </section>

      {activeFilterChips.length > 0 && (
        <div className="tx-active-filters">
          {activeFilterChips.map((chip) => (
            <button key={chip.key} type="button" className="tx-active-filter" onClick={chip.clear} aria-label={`Remove ${chip.key === 'sort' ? 'sort' : 'filter'} ${chip.label}`}>
              <span>{chip.label}</span>
              <XIcon size={11} />
            </button>
          ))}
        </div>
      )}

      {activeSegment === 'transactions' ? (
        <div id="panel-transactions" role="tabpanel" aria-labelledby="tab-transactions">
          {displayedSuccessful.length === 0 ? (
            <div className="apple-tx-empty-state tx-empty-state">
              <div className="apple-tx-empty-title tx-empty-text">Nothing here yet</div>
              <p className="apple-tx-empty-sub">No paid transactions match this filter.</p>
            </div>
          ) : renderList(shownRows, (tx) => tx.date, renderPaidRow, false)}
          {listEnd}
          {!listEnd && earlierEntries}
        </div>
      ) : (
        <div id="panel-planned" role="tabpanel" aria-labelledby="tab-planned">
          {displayedPlanned.length === 0 ? (
            <div className="apple-tx-empty-state tx-empty-state">
              <div className="apple-tx-empty-title tx-empty-text">All settled</div>
              <p className="apple-tx-empty-sub">No planned payments match this filter.</p>
            </div>
          ) : renderList(shownRows, (tx) => tx.plannedDate || tx.date, renderPlannedRow, true)}
          {listEnd}
        </div>
      )}

      <SettleSheet
        bill={payingTx}
        onClose={() => setPayingTx(null)}
        onPay={onPayTransaction}
        bankAccounts={bankAccounts}
        wallets={wallets}
        creditCards={creditCards}
        currencySymbol={currencySymbol}
        simulation={simulation}
      />

      {/* Held & Lent entries can't be edited in place: delete and log again */}
      <AnimatedModal isOpen={Boolean(relogTx)} onClose={() => setRelogTx(null)} maxWidth="440px" dataTestId="relog-held-lent" title="Change this entry">
        {relogTx && (
          <div className="form-stack">
            <p className="field-hint">
              Held and lent entries can't be edited directly, so the right amount stays owed. This deletes{' '}
              <strong>{relogTx.name || relogTx.title || 'this entry'}</strong> ({formatCurrency(Math.abs(relogTx.amount || 0), currencySymbol)})
              and opens the form with the same details so you can log it again.
            </p>
            {relogError && <div className="form-error" role="alert">{relogError}</div>}
            <div className="sheet-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={relogging}
                onClick={async () => {
                  setRelogging(true);
                  setRelogError('');
                  try {
                    await onRelogHeldLent(relogTx);
                    setRelogTx(null);
                  } catch (err) {
                    setRelogError(err?.message || 'Could not delete this entry.');
                  } finally {
                    setRelogging(false);
                  }
                }}
              >
                {relogging ? 'Deleting…' : 'Delete and log again'}
              </button>
            </div>
          </div>
        )}
      </AnimatedModal>

      <ReclassifyHeldLentModal
        transaction={reclassifyTx}
        currencySymbol={currencySymbol}
        onClose={() => setReclassifyTx(null)}
        onDone={() => {
          setReclassifyTx(null);
          onHeldLentChanged?.();
        }}
      />
    </div>
  );
}
