import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { CycleButton, nextOption } from './ui/CycleButton.jsx';
import {
  formatCurrency,
  formatDate,
  formatDisplayDate,
  getRelativeDay,
  getDateFromRelativeDay
} from '@budget/engine';
import { HeldLentForm } from './HeldLentForm.jsx';
import { InvestForm } from './InvestForm.jsx';
import { SettleForm } from './SettleForm.jsx';
import { suggestCategory, suggestIncomeSource } from '../utils/categorySuggest.js';
import { learnedIncomeUses, learnedUses, refreshCategoryModel, teachCategory, teachIncome } from '../utils/categoryLearner.js';
import { recommendationNotes } from '../utils/recommendationNotes.js';
import { findBillMatch } from '../utils/entryAssists.js';
import {
  lastAccountFor,
  rememberAccount,
  lastTransferPair,
  rememberTransferPair,
  rememberCategory
} from '../utils/entryMemory.js';
import {
  rankCategories,
  usesFromTransactions,
  localCategoryUses,
  rememberCategoryUse,
  favouriteChoice,
  rememberChoice
} from '../utils/categoryBook.js';
import { recentPlaces } from '../utils/places.js';
import { clearEntryDraft, readEntryDraft, rememberEntryDraft } from '../utils/entryDraft.js';
import { useBackLayer } from '../hooks/useBackLayer.js';
import { api } from '../api.js';
import { localTodayIso, pad2 } from '../utils/localDate.js';
import { ENTRY_TABS, EntryTypeTabs } from './entry/EntryTypeTabs.jsx';
import { AmountSection } from './entry/AmountSection.jsx';
import { CategorySection } from './entry/CategorySection.jsx';
import { DetailsSection } from './entry/DetailsSection.jsx';
import { MoveSection } from './entry/MoveSection.jsx';
import { SpendLinkSection } from './entry/SpendLinkSection.jsx';
import { EditSummary, ConvertMenu, DeleteConfirm } from './entry/EditActions.jsx';
import { SmartAssists } from './entry/SmartAssists.jsx';
import { EntryFooter } from './entry/EntryFooter.jsx';
import { listRefundTargets, describeChanges, findFloorBreach, entrySheetTitle } from './entry/entryLogic.js';
import {
  SPEND_CATEGORIES,
  INCOME_CATEGORIES,
  DEFAULT_INCOME_TAG,
  PLACE_REQUIRED,
  placePayload,
  isMonthlyPlan,
  isSalaryName
} from './entry/entryConstants.js';
import { haptics } from '../utils/haptics.js';
import { useEntrySheetMotion } from '../hooks/useEntrySheetMotion.js';
import { useSheetDrag } from '../hooks/useSheetDrag.js';

// Re-exported so existing imports from './UnifiedEntryModal.jsx' keep working
export { SPEND_CATEGORIES, INCOME_CATEGORIES, DEFAULT_INCOME_TAG, PLACE_REQUIRED, placePayload };

/**
 * Unified Entry Modal with Universal 6-Slot Form Geometry
 * and Zero-Loss Shared State Continuity.
 */
export function UnifiedEntryModal({
  isOpen,
  onClose,
  onLogTransaction,
  onSaveItem,
  onCreateTransfer,
  onOpenAddBank,
  initialItem = null,
  initialMode = 'log', // 'log' | 'income' | 'plan' | 'transfer' | 'invest'
  plannedItems = [],
  // Recorded transactions: a refund can be linked to the spend it reverses (ADR 0062)
  transactions = [],
  bankAccounts = [],
  wallets = [],
  currencySymbol = '₹',
  month,
  simulation = null,
  accountSimulations = {},
  onHeldLentSaved,
  // An investment or asset was bought, sold, added or changed: (wealth page, { action, amount, name, entryId })
  onHoldingSaved,
  // Settle a planned bill (mark as paid): (billId, { amount, date, accountId, remainder })
  onSettleTransaction,
  // Optional starting point, e.g. { sourceAccountId } from an account's "Transfer" button,
  // { invest: { action, holdingId, kind } } from Wealth, { moveTarget: 'card', cardId } from a card's "Pay bill", or { heldLent: {...} } to log
  // a held/lent entry again with the same details
  initialPreset = null,
  // Delete the record being edited: (initialItem) => Promise
  onDeleteEntry,
  // Change the type of the record being edited: (initialItem, targetMode, carriedValues)
  onConvertEntry,
  // Open the salary schedule (the duplicate-salary guard points there)
  onOpenSalarySchedule,
  creditCards = []
}) {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExpanded, setIsExpanded] = useState(false);
  const [mode, setMode] = useState(initialMode); // 'log' | 'income' | 'plan' | 'transfer'

  // Primary accounts precalculation
  const primaryBank = useMemo(
    () => bankAccounts.find((b) => b.isPrimary) || bankAccounts[0],
    [bankAccounts]
  );
  const primaryWallet = useMemo(
    () => wallets.find((w) => w.isPrimary) || wallets[0],
    [wallets]
  );

  // Today & yesterday strings for date defaults / quick chips
  const now = new Date();
  const todayStr = useMemo(() => {
    return localTodayIso(now);
  }, []);
  const yesterdayStr = useMemo(() => {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    return localTodayIso(y);
  }, []);

  // =========================================================================
  // CONTINUOUS SHARED STATE ENGINE
  // All 4 forms bind directly to this shared state model so switching tabs
  // preserves 100% of user input with zero loss ("zero input fetching").
  // =========================================================================
  const [amount, setAmount] = useState('');
  const [accountType, setAccountType] = useState('bank');
  const [accountId, setAccountId] = useState('');
  const [destAccountType, setDestAccountType] = useState('wallet');
  const [destAccountId, setDestAccountId] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayStr);
  // Optional place tag: { name, lat, lng } (lat/lng only when it came from GPS)
  const [place, setPlace] = useState({ name: '', lat: null, lng: null });
  const placeChips = useMemo(() => recentPlaces(transactions, 50), [transactions]);

  // Contextual Modifiers & Classifications
  const [isRefund, setIsRefund] = useState(false);
  const [tag, setTag] = useState('Food');
  const [incomeTag, setIncomeTag] = useState(DEFAULT_INCOME_TAG);
  // "Other": the person names the category; it is learned once saved
  const [otherOpen, setOtherOpen] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  // The same for the income source
  const [sourceOpen, setSourceOpen] = useState(false);
  const [customSource, setCustomSource] = useState('');
  const [sourceTouched, setSourceTouched] = useState(false);
  const [sourceSuggested, setSourceSuggested] = useState(false);
  const [itemType, setItemType] = useState('one-time'); // 'one-time' | 'recurring'
  const [dayOfMonth, setDayOfMonth] = useState(now.getDate() || 1);
  const [priority, setPriority] = useState(0);
  const [isFixed, setIsFixed] = useState(true);
  // Paying is done from the list or the details, never by editing the plan
  const isPaid = Boolean(initialItem?.isPaid);
  const [matchedItemId, setMatchedItemId] = useState('');
  // Refund: the spent transaction it gives money back for
  const [refundTargetId, setRefundTargetId] = useState('');
  const [cascadeScope, setCascadeScope] = useState('single'); // 'single' | 'all_future'
  const [updateSalaryTemplate, setUpdateSalaryTemplate] = useState(false);
  // Category suggestion: stops once the user picks a category themselves
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [tagSuggested, setTagSuggested] = useState(false);
  // "Discard this entry?" before closing a half-filled form
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [showMoreSpendOptions, setShowMoreSpendOptions] = useState(false);
  // Editing: the values the record opened with, to show what is changing
  const [editSnapshot, setEditSnapshot] = useState(null);
  const [snapshotPending, setSnapshotPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Smart assists
  const [personFunds, setPersonFunds] = useState([]);
  const [dismissedAssists, setDismissedAssists] = useState({});
  const [personPreset, setPersonPreset] = useState(null);
  const [showConvert, setShowConvert] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // Entries saved with "Save & add another" since the sheet opened
  const [session, setSession] = useState({ count: 0, total: 0 });
  const againRef = useRef(false);
  const amountInputRef = useRef(null);

  // UI status states
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [recommending, setRecommending] = useState(false);
  const [recNotes, setRecNotes] = useState([]);
  const [transferError, setTransferError] = useState('');
  // Move tab: where the money goes ('account' = between my accounts, 'card' = pay a card bill, 'person' = held/lent)
  const [moveTarget, setMoveTarget] = useState('account');
  const [cardId, setCardId] = useState('');
  // Settle view: the planned bill a new spend turned out to be
  const [settleItem, setSettleItem] = useState(null);
  const [settleSubmitting, setSettleSubmitting] = useState(false);
  const [settleError, setSettleError] = useState('');
  // Inline form error (replaces alert())
  const [formError, setFormError] = useState('');
  // A required field left empty: { id, text }, shown right under that field
  const [fieldError, setFieldError] = useState(null);

  const goToField = (el) => {
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus?.({ preventScroll: true });
  };

  // Our own message under the field instead of the browser's bubble
  const handleInvalid = (e) => {
    e.preventDefault();
    const el = e.target;
    // Only the first empty field speaks; the rest wait their turn
    const first = Array.from(formRef.current?.elements || []).find((f) => f.willValidate && !f.validity.valid);
    if (el !== first) return;
    againRef.current = false;
    const text = el.id === 'entry-amount'
      ? (el.value ? 'Enter a valid amount.' : 'Enter an amount.')
      : el.id === 'entry-what-for' ? 'Give the plan a name.' : 'Check this field.';
    setFieldError({ id: el.id, text });
    goToField(el);
  };

  const askForPlace = () => {
    setFormError(PLACE_REQUIRED);
    goToField(document.getElementById('entry-place'));
  };

  // Earliest date a planned item may use: today, or the 1st of a later month being planned
  const planMonthStart = month?.year && month?.month
    ? `${month.year}-${pad2(month.month)}-01`
    : `${todayStr.slice(0, 7)}-01`;
  const planMinDate = isPaid ? null : (planMonthStart > todayStr ? planMonthStart : todayStr);
  const futureDateError = (d) => (d && d > todayStr ? "A spend or income can't be dated in the future." : '');

  const selectedCard = (creditCards || []).find((c) => String(c.id || c._id) === String(cardId)) || null;

  const refundTargets = useMemo(() => listRefundTargets(transactions, initialItem), [transactions, initialItem]);
  const refundTarget = refundTargets.find((t) => t._id === String(refundTargetId)) || null;
  // Fully refunded spends can't take another refund, so the picker leaves them out
  const refundPickerItems = useMemo(
    () => refundTargets.filter((t) => t.remaining > 0 || t._id === String(refundTargetId)),
    [refundTargets, refundTargetId]
  );

  // Eligible planned items for matching
  const eligiblePlannedItems = useMemo(
    () => (plannedItems || []).filter((item) => item.type === 'one-time' || item.type === 'recurring'),
    [plannedItems]
  );

  // Candidate match based on entered amount
  // A new spend that looks like a planned bill: amount within 10% or the bill's
  // name in the description, and the bill overdue or due within 7 days
  const candidateMatch = useMemo(() => {
    if (matchedItemId || isRefund) return null;
    const match = findBillMatch(eligiblePlannedItems, {
      amount: Math.round(Math.abs(Number(amount) || 0) * 100),
      description,
      today: todayStr,
      year: month?.year,
      month: month?.month
    });
    return match ? match.item : null;
  }, [amount, description, isRefund, matchedItemId, eligiblePlannedItems, todayStr, month]);
  const formRef = useRef(null);
  const isSubmittingRef = useRef(false);

  // What is typed survives signing in again and data arriving while the sheet is open
  const draftKey = `${initialItem ? (initialItem.id || initialItem._id) : 'new'}|${initialMode}`;
  const typed = Boolean(initialItem) || String(amount || '').trim() !== '' || description.trim() !== '' || place.name.trim() !== '';
  const skipRememberRef = useRef(false);
  const restoreDraft = () => {
    const d = readEntryDraft(draftKey);
    if (!d) return;
    setMode(d.mode);
    setMoveTarget(d.moveTarget);
    setAmount(d.amount);
    setDescription(d.description);
    setDate(d.date);
    setPlace(d.place);
    if (d.accountId) { setAccountType(d.accountType); setAccountId(d.accountId); }
    if (d.destAccountId) { setDestAccountType(d.destAccountType); setDestAccountId(d.destAccountId); }
    if (d.cardId) setCardId(d.cardId);
    setTag(d.tag);
    setIncomeTag(d.incomeTag);
    setOtherOpen(d.otherOpen);
    setCustomCategory(d.customCategory);
    setCategoryTouched(d.categoryTouched);
    setSourceOpen(d.sourceOpen);
    setCustomSource(d.customSource);
    setSourceTouched(d.sourceTouched);
    setIsRefund(d.isRefund);
    setRefundTargetId(d.refundTargetId);
    setMatchedItemId(d.matchedItemId);
    setItemType(d.itemType);
    setDayOfMonth(d.dayOfMonth);
    setPriority(d.priority);
    setIsFixed(d.isFixed);
  };

  // Initialize or reset state on open / initialItem change
  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      isClosingRef.current = false;
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      setFormError('');
      setConfirmDiscard(false);
      setShowMoreSpendOptions(Boolean(initialItem && (Number(initialItem.amount) < 0 || initialItem.plannedItemId || initialItem.legacyItemId || initialItem.refundTargetTransactionId)));
      setConfirmDelete(false);
      setDismissedAssists({});
      setPersonPreset(null);
      setShowConvert(false);
      setEditSnapshot(null);
      setSnapshotPending(Boolean(initialItem));
      setSession({ count: 0, total: 0 });
      setCategoryTouched(Boolean(initialItem));
      setTagSuggested(false);
      setSourceOpen(false);
      setCustomSource('');
      setSourceTouched(Boolean(initialItem));
      setSourceSuggested(false);
      setSettleItem(null);
      setSettleError('');
      setMoveTarget('account');
      setTransferError('');
      setCascadeScope('single');
      setUpdateSalaryTemplate(false);
      setPlace({
        name: initialItem?.location || '',
        lat: initialItem?.locationLat ?? null,
        lng: initialItem?.locationLng ?? null
      });

      if (initialItem) {
        const isIncomeItem = initialItem.type === 'income' || initialItem.direction === 'income' || Boolean(initialItem.isIncome);
        const isTransferItem = initialItem.origin === 'transfer' || Boolean(initialItem.isTransfer);
        const isExpenseTx = initialItem.origin === 'spot' || initialItem.direction === 'expense';

        const resolvedMode = initialItem.holdingId && initialItem.holdingRole && !initialItem.refundTargetTransactionId
          ? 'invest'
          : isIncomeItem
          ? 'income'
          : (isTransferItem
            ? 'transfer'
            : (isExpenseTx
              ? 'log'
              : (initialMode || 'plan')));
        setMode(resolvedMode);

        // Deduce account attribution without hardcoding to primaryBank
        const targetAccountId = initialItem.accountId || initialItem.bankAccountId?._id || initialItem.bankAccountId || initialItem.walletId?._id || initialItem.walletId;
        if (targetAccountId) {
          const isWallet = (wallets || []).some((w) => (w._id || w.id) === targetAccountId);
          const isCard = !isWallet && (creditCards || []).some((c) => String(c._id || c.id) === String(targetAccountId));
          setAccountType(isCard ? 'credit_card' : (isWallet ? 'wallet' : 'bank'));
          setAccountId(targetAccountId);
        } else {
          const initAcctType = (initialItem.accountType === 'wallet' || initialItem.walletId) ? 'wallet' : 'bank';
          setAccountType(initAcctType);
          const bId = (initAcctType === 'bank' ? (primaryBank?._id || primaryBank?.id || '') : '');
          const wId = (initAcctType === 'wallet' ? (primaryWallet?._id || primaryWallet?.id || '') : '');
          setAccountId(initAcctType === 'bank' ? bId : wId);
        }

        if (resolvedMode === 'income') {
          setAmount(initialItem.amount ? (Math.abs(initialItem.amount) / 100).toString() : '');
          setDescription(initialItem.title || initialItem.name || initialItem.description || '');
          setIncomeTag(initialItem.category || initialItem.tag || 'Salary');
          setDate(initialItem.date || todayStr);
        } else if (resolvedMode === 'transfer') {
          setAmount(initialItem.amount ? (Math.abs(initialItem.amount) / 100).toString() : '');
          setDescription(initialItem.note || initialItem.description || '');
          setDate(initialItem.date || todayStr);
          if (initialItem.destinationAccountId && creditCards.some((c) => String(c.id || c._id) === String(initialItem.destinationAccountId))) {
            // A transfer into a card is a bill payment
            setMoveTarget('card');
            setCardId(initialItem.destinationAccountId);
          } else if (initialItem.destinationAccountId) {
            const destIsWallet = (wallets || []).some((w) => (w._id || w.id) === initialItem.destinationAccountId);
            setDestAccountType(destIsWallet ? 'wallet' : 'bank');
            setDestAccountId(initialItem.destinationAccountId);
          }
        } else if (resolvedMode === 'log') {
          setAmount(initialItem.amount ? (Math.abs(initialItem.amount) / 100).toString() : '');
          setDescription(initialItem.title || initialItem.name || initialItem.description || '');
          setTag(initialItem.category || initialItem.tag || 'Food');
          setDate(initialItem.date || todayStr);
          setIsRefund(Number(initialItem.amount) < 0);
          setMatchedItemId(Number(initialItem.amount) < 0 ? '' : (initialItem.plannedItemId || initialItem.legacyItemId || ''));
          setRefundTargetId(initialItem.refundTargetTransactionId || '');
        } else {
          // Plan mode
          setItemType(isMonthlyPlan(initialItem) ? 'recurring' : 'one-time');
          setDescription(initialItem.name || initialItem.title || '');
          // Load the stored category; otherwise saving an edit overwrites it with stale state
          setTag(initialItem.category || initialItem.tag || 'Other');
          setPriority(initialItem.priority ?? 0);
          setIsFixed(Boolean(initialItem.isFixed));

          const year = month?.year || now.getFullYear();
          const monthNum = month?.month || (now.getMonth() + 1);

          if (isMonthlyPlan(initialItem)) {
            setAmount(initialItem.amount ? (Math.abs(initialItem.amount) / 100).toString() : '');
            setDayOfMonth(initialItem.dayOfMonth || initialItem.recurrenceDay || 1);
          } else {
            setAmount(initialItem.amount ? (Math.abs(initialItem.amount) / 100).toString() : '');
            if (typeof initialItem.day === 'number' && initialItem.day < 0) {
              setDate(initialItem.date || getDateFromRelativeDay(initialItem.day, year, monthNum));
            } else {
              setDate(initialItem.date || formatDate(year, monthNum, initialItem.day || 1));
            }
          }
        }
      } else {
        // 'held' is the Move tab's "With a person" (Held & Lent is a move, not a separate tab)
        setMode(initialMode === 'held' ? 'transfer' : (initialMode || 'log'));
        setMoveTarget(initialMode === 'held' ? 'person' : (initialPreset?.moveTarget || 'account'));
        setCardId(initialPreset?.cardId || creditCards[0]?.id || creditCards[0]?._id || '');
        setAmount('');
        setIsRefund(false);
        setTag(firstSpendCategory);
        setOtherOpen(false);
        setCustomCategory('');
        setIncomeTag(firstSource);
        setDescription('');
        setMatchedItemId('');
        setRefundTargetId('');
        setDate(todayStr);

        // Account attribution defaults
        if (primaryBank) {
          setAccountType('bank');
          setAccountId(primaryBank._id || primaryBank.id || '');
        } else if (primaryWallet) {
          setAccountType('wallet');
          setAccountId(primaryWallet._id || primaryWallet.id || '');
        } else {
          setAccountType('bank');
          setAccountId('');
        }

        // Transfer destination defaults
        if (primaryWallet) {
          setDestAccountType('wallet');
          setDestAccountId(primaryWallet._id || primaryWallet.id || '');
        } else if (bankAccounts[1]) {
          setDestAccountType('bank');
          setDestAccountId(bankAccounts[1]._id || bankAccounts[1].id || '');
        } else {
          setDestAccountType('wallet');
          setDestAccountId(wallets[0]?._id || wallets[0]?.id || '');
        }

        // Remembered accounts: the last one used for this kind of entry
        const startMode = initialMode === 'held' ? 'transfer' : (initialMode || 'log');
        const usable = (entry, allowCards) => {
          if (!entry) return false;
          const pool = entry.accountType === 'wallet' ? wallets
            : (entry.accountType === 'credit_card' ? (allowCards ? creditCards : []) : bankAccounts);
          return (pool || []).some((a) => String(a._id || a.id) === String(entry.accountId));
        };
        if (startMode === 'transfer') {
          const pair = lastTransferPair();
          if (pair && usable(pair.source, false) && usable(pair.destination, false)
            && String(pair.source.accountId) !== String(pair.destination.accountId)) {
            setAccountType(pair.source.accountType);
            setAccountId(pair.source.accountId);
            setDestAccountType(pair.destination.accountType);
            setDestAccountId(pair.destination.accountId);
          }
        } else {
          const remembered = lastAccountFor(startMode);
          if (usable(remembered, startMode === 'log' || startMode === 'plan')) {
            setAccountType(remembered.accountType);
            setAccountId(remembered.accountId);
          }
        }

        // Preset: logging a held/lent entry again, or changing an entry's type, with the details it had
        if (initialPreset?.heldLent || initialPreset?.carry) {
          const hl = initialPreset.heldLent || initialPreset.carry;
          if (hl.amount) setAmount(String(Math.abs(Number(hl.amount)) / 100));
          if (hl.date) setDate(hl.date);
          if (hl.note) setDescription(hl.note);
          if (hl.place) setPlace(hl.place);
          if (hl.category && SPEND_CATEGORIES.includes(hl.category)) {
            setTag(hl.category);
            setCategoryTouched(true);
          }
          if (hl.accountId) {
            const hlIsWallet = (wallets || []).some((w) => String(w._id || w.id) === String(hl.accountId));
            setAccountType(hlIsWallet ? 'wallet' : 'bank');
            setAccountId(hl.accountId);
          }
        }

        // Preset source (an account's own "Transfer" button)
        if (initialPreset?.sourceAccountId) {
          const sid = String(initialPreset.sourceAccountId);
          const srcIsWallet = (wallets || []).some((w) => String(w._id || w.id) === sid);
          setAccountType(srcIsWallet ? 'wallet' : 'bank');
          setAccountId(sid);
          if (initialPreset.amount > 0) setAmount((initialPreset.amount / 100).toString());
          const other = [...bankAccounts.map((b) => ({ t: 'bank', id: b._id || b.id })), ...wallets.map((w) => ({ t: 'wallet', id: w._id || w.id }))]
            .find((a) => String(a.id) !== sid && (srcIsWallet ? a.t === 'bank' : a.t === 'wallet'))
            || [...bankAccounts.map((b) => ({ t: 'bank', id: b._id || b.id })), ...wallets.map((w) => ({ t: 'wallet', id: w._id || w.id }))]
              .find((a) => String(a.id) !== sid);
          if (other) {
            setDestAccountType(other.t);
            setDestAccountId(other.id);
          }
        }

        // Plan defaults
        // Tap-to-cycle controls start on what this person picks most
        setItemType(favouriteChoice('repeat', ['one-time', 'recurring'], 'one-time'));
        setPriority(0);
        setIsFixed(favouriteChoice('rollover', [true, false], true));
        setDayOfMonth(now.getDate() || 1);
        restoreDraft();
      }
      skipRememberRef.current = true; // this render still holds the values from before
    } else {
      clearEntryDraft();
      triggerExit();
    }
  }, [isOpen, initialItem, initialMode, initialPreset, month, bankAccounts, wallets, todayStr]);

  useEffect(() => {
    if (!isOpen || initialItem || typeof api.getPersonFunds !== 'function') return undefined;
    let alive = true;
    Promise.resolve(api.getPersonFunds())
      .then((res) => { if (alive) setPersonFunds(Array.isArray(res?.funds) ? res.funds : []); })
      .catch(() => {});
    return () => { alive = false; };
  }, [isOpen, initialItem]);

  // Take the snapshot on the render after the init effect has applied the record's values
  useEffect(() => {
    if (!snapshotPending) return;
    setEditSnapshot({
      amount: String(amount || ''), date, accountId: String(accountId || ''), destAccountId: String(destAccountId || ''),
      description, tag, incomeTag, itemType, dayOfMonth: Number(dayOfMonth) || 1, priority: Number(priority) || 0,
      isFixed, isRefund, place: place.name.trim()
    });
    setSnapshotPending(false);
    restoreDraft();
    skipRememberRef.current = true;
  }, [snapshotPending]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (skipRememberRef.current) {
      skipRememberRef.current = false;
      return;
    }
    if (!isOpen || isClosingRef.current || snapshotPending) return;
    if (!typed) {
      clearEntryDraft();
      return;
    }
    rememberEntryDraft(draftKey, {
      mode, moveTarget, amount, description, date, place, accountType, accountId, destAccountType, destAccountId, cardId,
      tag, incomeTag, otherOpen, customCategory, categoryTouched, sourceOpen, customSource, sourceTouched, isRefund, refundTargetId, matchedItemId,
      itemType, dayOfMonth, priority, isFixed
    });
  });

  const {
    containerRef, overlayRef, contentRef, isClosingRef, contextSafe, triggerExit, rememberForm
  } = useEntrySheetMotion({
    onClose, shouldRender, setShouldRender, setIsExpanded,
    // Which form is shown, in the tabs' order: a higher one comes in from the right
    page: ENTRY_TABS.indexOf(mode) * 10 + (mode === 'transfer' ? ['account', 'card', 'person'].indexOf(moveTarget) : 0)
  });

  // User-initiated close (backdrop, Esc, X, Cancel, swipe): ask first if a new entry has content
  const isDirty = !initialItem && !settleItem && (String(amount || '').trim() !== '' || description.trim() !== '');
  const { handleScroll, handleTouchStart, handleTouchMove, handleTouchEnd } = useSheetDrag({
    isExpanded, setIsExpanded, overlayRef, contentRef, isDirty, setConfirmDiscard, triggerExit
  });
  const requestClose = () => {
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    triggerExit();
  };

  // Back asks about unsaved input, then closes
  useBackLayer(isOpen && shouldRender, () => {
    const asks = isDirty && !confirmDiscard;
    requestClose();
    return !asks;
  });

  // Keyboard Escape listener
  useEffect(() => {
    if (!shouldRender) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (confirmDiscard) {
          setConfirmDiscard(false);
          return;
        }
        requestClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  // Mode switch without wiping shared input state
  // Move cycles on each tap: between my accounts -> pay a card -> a person -> …
  const moveOptions = useMemo(() => [
    { value: 'account', label: 'Transfer' },
    ...(creditCards.length > 0 ? [{ value: 'card', label: 'Pay card' }] : []),
    { value: 'person', label: 'Person' }
  ], [creditCards.length]);
  const currentMoveOption = moveOptions.find((o) => o.value === moveTarget) || moveOptions[0];

  // Learned categories: most used first (recent uses count more), the rest under Other
  const spendCategories = useMemo(() => rankCategories({
    // The whole history once it has loaded, else this month and what this browser saw
    uses: learnedUses() || [...usesFromTransactions(transactions, 'expense'), ...localCategoryUses('spend')],
    defaults: SPEND_CATEGORIES
  }), [transactions, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstSpendCategory = spendCategories.top[0] || 'Food';

  // Rises when the learned model has loaded
  const [modelLoads, setModelLoads] = useState(0);
  // Income sources the same way: only the ones in use, or a few to start with
  const incomeSources = useMemo(() => {
    const uses = [...(learnedIncomeUses() || usesFromTransactions(transactions, 'income')), ...localCategoryUses('income')]
      .filter((u) => !isSalaryName(u.name));
    return rankCategories({ uses, defaults: uses.length > 0 ? [] : INCOME_CATEGORIES });
  }, [transactions, isOpen, modelLoads]); // eslint-disable-line react-hooks/exhaustive-deps
  // Until a source is in use, nothing is chosen for them
  const isSourceUsed = localCategoryUses('income').length + (learnedIncomeUses()?.length || 0) > 0;
  const firstSource = (isSourceUsed && incomeSources.top[0]) || DEFAULT_INCOME_TAG;

  useEffect(() => {
    if (!isOpen) return undefined;
    let alive = true;
    refreshCategoryModel().then((loaded) => { if (alive && loaded) setModelLoads((n) => n + 1); });
    return () => { alive = false; };
  }, [isOpen]);
  useEffect(() => {
    if (modelLoads > 0 && !initialItem && !sourceTouched && !sourceSuggested) setIncomeTag(firstSource);
  }, [modelLoads]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSwitchMode = contextSafe((newMode) => {
    if (newMode === mode) return;
    rememberForm();
    haptics.select();
    setMode(newMode);
    setTransferError('');
    setFormError('');
    // A card can pay for spending and planned bills only; elsewhere fall back
    if (accountType === 'credit_card' && newMode !== 'log' && newMode !== 'plan') {
      const fallback = lastAccountFor(newMode);
      const pool = fallback?.accountType === 'wallet' ? wallets : bankAccounts;
      if (fallback && fallback.accountType !== 'credit_card' && pool.some((a) => String(a._id || a.id) === String(fallback.accountId))) {
        setAccountType(fallback.accountType);
        setAccountId(fallback.accountId);
      } else if (primaryBank) {
        setAccountType('bank');
        setAccountId(primaryBank._id || primaryBank.id || '');
      } else if (primaryWallet) {
        setAccountType('wallet');
        setAccountId(primaryWallet._id || primaryWallet.id || '');
      }
    }
  });

  const handleMoveTab = () => {
    if (mode !== 'transfer') {
      handleSwitchMode('transfer');
      setMoveTarget(favouriteChoice('move', moveOptions.map((o) => o.value), 'account'));
      return;
    }
    if (initialItem || settleItem) return; // an edit keeps its kind
    if (moveOptions.length > 1) {
      rememberForm();
      haptics.select();
    }
    setMoveTarget(nextOption(moveOptions, moveTarget).value);
    setTransferError('');
  };

  // Quick Amount Presets
  const handleQuickIncrement = (value) => {
    setFieldError(null);
    setAmount(String(value));
    amountInputRef.current?.focus?.();
  };

  // Description typed: suggest a category until the user picks one
  const handleDescriptionChange = (value) => {
    setDescription(value);
    if (mode === 'income' && !sourceTouched) {
      const suggested = suggestIncomeSource(value);
      setIncomeTag(suggested || firstSource);
      setSourceSuggested(Boolean(suggested));
    }
    if ((mode === 'log' || mode === 'plan') && !categoryTouched) {
      const suggested = suggestCategory(value);
      if (suggested) {
        setTag(suggested);
        setTagSuggested(true);
      }
    }
  };

  // After a successful save: remember choices for next time
  const rememberEntry = (entryMode) => {
    if (entryMode === 'transfer') {
      if (moveTarget === 'account') {
        rememberTransferPair({ accountType, accountId }, { accountType: destAccountType, accountId: destAccountId });
      }
      rememberChoice('move', moveTarget);
      return;
    }
    rememberAccount(entryMode, accountType, accountId);
    if (entryMode === 'log' || entryMode === 'plan') {
      rememberCategoryUse('spend', tag);
      if (description.trim()) {
        rememberCategory(description, tag);
        if (!isRefund) teachCategory(description, tag);
      }
    }
    if (entryMode === 'income') {
      rememberCategoryUse('income', incomeTag);
      if (description.trim()) teachIncome(description, incomeTag);
    }
    if (entryMode === 'plan') {
      rememberChoice('repeat', itemType);
      if (itemType === 'recurring') rememberChoice('rollover', isFixed);
    }
  };

  // "Save & add another": keep the mode, date and account; clear the rest
  const resetForNextEntry = (savedMinor) => {
    setSession((prev) => ({ count: prev.count + 1, total: prev.total + Math.abs(savedMinor || 0) }));
    setAmount('');
    setDescription('');
    setPlace({ name: '', lat: null, lng: null });
    setMatchedItemId('');
    setIsRefund(false);
    setCategoryTouched(false);
    setTagSuggested(false);
    setTag(firstSpendCategory);
    setOtherOpen(false);
    setCustomCategory('');
    setSourceTouched(false);
    setSourceSuggested(false);
    setSourceOpen(false);
    setCustomSource('');
    setFormError('');
    requestAnimationFrame?.(() => amountInputRef.current?.focus?.());
  };

  const canAddAnother = !initialItem && (mode === 'log' || mode === 'income' || mode === 'plan');

  const editChanges = describeChanges({
    initialItem, bankAccounts, wallets, currencySymbol, creditCards, mode, amount, accountId, destAccountId,
    description, date, place, isRefund, tag, incomeTag, itemType, dayOfMonth, isFixed, editSnapshot
  });

  const submitAndAddAnother = () => {
    if (!canAddAnother || !formRef.current) return;
    againRef.current = true;
    if (typeof formRef.current.requestSubmit === 'function') formRef.current.requestSubmit();
    else formRef.current.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  };

  const handleQuickClear = () => {
    setAmount('');
  };

  // From picked the account in To: To becomes the first other account, a bank when the
  // money leaves a wallet
  useEffect(() => {
    if (mode !== 'transfer' || moveTarget === 'card' || !accountId || String(destAccountId) !== String(accountId)) return;
    const banks = bankAccounts.map((b) => ({ type: 'bank', id: b._id || b.id }));
    const cash = wallets.map((w) => ({ type: 'wallet', id: w._id || w.id }));
    const other = [...(accountType === 'wallet' ? banks : cash), ...banks, ...cash].find((a) => String(a.id) !== String(accountId));
    setDestAccountType(other?.type || 'bank');
    setDestAccountId(other?.id || '');
  }, [mode, moveTarget, accountId, accountType, destAccountId, bankAccounts, wallets]);

  // Invert transfer accounts
  const handleInvertTransferAccounts = () => {
    const prevSourceType = accountType;
    const prevSourceId = accountId;
    setAccountType(destAccountType);
    setAccountId(destAccountId);
    setDestAccountType(prevSourceType);
    setDestAccountId(prevSourceId);
  };

  // Matched planned item selection
  const handleSelectMatchedItem = (id) => {
    const linked = id ? eligiblePlannedItems.find((i) => (i._id || i.id) === id) : null;
    // A new spend that pays a planned bill is a settlement: one flow, the Settle form
    if (linked && !initialItem && !isRefund && onSettleTransaction) {
      setSettleError('');
      setSettleItem(linked);
      return;
    }
    setMatchedItemId(id);
    if (id) {
      const selectedItem = linked;
      if (selectedItem && selectedItem.accountType && selectedItem.accountType !== 'unassigned') {
        setAccountType(selectedItem.accountType);
        if (selectedItem.accountType === 'bank') {
          const bankId = selectedItem.bankAccountId?._id || selectedItem.bankAccountId || '';
          if (bankId) setAccountId(bankId);
        } else if (selectedItem.accountType === 'wallet') {
          const walletId = selectedItem.walletId?._id || selectedItem.walletId || '';
          if (walletId) setAccountId(walletId);
        }
      }
    }
  };

  const handleSettleSubmit = async (payment) => {
    if (!settleItem || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSettleSubmitting(true);
    setSettleError('');
    try {
      await onSettleTransaction(settleItem._id || settleItem.id, payment);
      triggerExit();
    } catch (err) {
      setSettleError(err?.message || 'Could not mark this bill as paid.');
    } finally {
      isSubmittingRef.current = false;
      setSettleSubmitting(false);
    }
  };

  // Smart date recommendation for planned item
  const handleRecommendDate = async () => {
    const amt = Math.round(Number(amount || 0) * 100);
    const year = month?.year || new Date().getFullYear();
    const monthNum = month?.month || (new Date().getMonth() + 1);
    setRecommending(true);
    setFormError('');
    setRecNotes([]);
    try {
      const rec = await api.recommendPurchaseDate(year, monthNum, amt > 0 ? amt : 1000);
      setRecNotes(recommendationNotes(rec, {
        money: (v) => formatCurrency(v, month?.currencySymbol || '₹'),
        date: (d) => formatDisplayDate(d, true)
      }));
      if (rec?.recommendedDate) {
        setDate(rec.recommendedDate);
      } else {
        setFormError(rec?.explanation || 'No safe date this month keeps you above your minimum balance.');
      }
    } catch {
      setFormError('Could not work out a date just now, so the date is unchanged. Try again or pick one.');
    } finally {
      setRecommending(false);
    }
  };

  // Mode 1: Log Spending Submission
  const handleTransactionSubmit = async (e, again = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubmittingRef.current) return;
    setFormError('');
    // A refund is chosen with its own switch, never with a minus sign
    if (!(Math.round(Number(amount) * 100) > 0)) {
      setFormError('Enter an amount above zero.');
      return;
    }

    if (!accountId) {
      setFormError('Choose the account you paid from.');
      return;
    }
    if (!place.name.trim()) {
      askForPlace();
      return;
    }

    if (futureDateError(date)) {
      setFormError(futureDateError(date));
      return;
    }

    const baseAmount = Math.round(Math.abs(Number(amount)) * 100);
    const finalAmount = isRefund ? -baseAmount : baseAmount;

    // Refunds linked to one spend can't add up to more than was paid
    if (isRefund && refundTarget && baseAmount > refundTarget.remaining) {
      setFormError(refundTarget.remaining > 0
        ? `Only ${formatCurrency(refundTarget.remaining, currencySymbol)} of ${refundTarget.name} is left to refund.`
        : `${refundTarget.name} is already fully refunded.`);
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const txPayload = {
        amount: finalAmount,
        tag,
        category: tag,
        note: description.trim(),
        title: description.trim() || tag || 'Expense',
        name: description.trim() || tag || 'Expense',
        date,
        plannedItemId: isRefund ? null : (matchedItemId || null),
        accountType,
        accountId,
        bankAccountId: accountType === 'bank' ? accountId : null,
        walletId: accountType === 'wallet' ? accountId : null,
        ...placePayload(place),
        cascadeScope
      };
      // A new refund can say which spend it gives money back for (the server only sets this on create)
      if (isRefund && refundTargetId && !initialItem) txPayload.refundTargetTransactionId = refundTargetId;
      // Only "Save & add another" passes options, so normal saves call the handler as before
      if (again) await onLogTransaction(txPayload, { keepOpen: true });
      else await onLogTransaction(txPayload);
      rememberEntry('log');
      if (again) resetForNextEntry(finalAmount);
    } catch (err) {
      setFormError(err?.message || 'Could not save this spend. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Mode 2: Log Direct Income Submission
  const handleIncomeSubmit = async (e, again = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubmittingRef.current) return;
    setFormError('');
    if (!(Math.round(Number(amount) * 100) > 0)) {
      setFormError('Enter an amount above zero.');
      return;
    }

    if (isSalaryName(incomeTag) && !initialItem) {
      setFormError('Salary is logged from its own schedule. Name another source.');
      return;
    }
    if (!accountId) {
      setFormError('Choose the account the money came into.');
      return;
    }
    if (!place.name.trim()) {
      askForPlace();
      return;
    }
    if (futureDateError(date)) {
      setFormError(futureDateError(date));
      return;
    }

    const baseAmount = Math.round(Math.abs(Number(amount)) * 100);

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const incomePayload = {
        amount: baseAmount,
        isIncome: true,
        tag: incomeTag,
        category: incomeTag,
        note: description.trim(),
        title: description.trim() || incomeTag || 'Income',
        name: description.trim() || incomeTag || 'Income',
        date,
        plannedItemId: null,
        accountType,
        accountId,
        bankAccountId: accountType === 'bank' ? accountId : null,
        walletId: accountType === 'wallet' ? accountId : null,
        ...placePayload(place),
        updateSalaryTemplate
      };
      if (again) await onLogTransaction(incomePayload, { keepOpen: true });
      else await onLogTransaction(incomePayload);
      rememberEntry('income');
      if (again) resetForNextEntry(baseAmount);
      else triggerExit();
    } catch (err) {
      setFormError(err?.message || 'Could not save this income. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Mode 3: Plan Item Submission
  const handlePlanSubmit = async (e, again = false) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubmittingRef.current) return;
    if (!description.trim()) return;
    setFormError('');

    if (!accountId) {
      setFormError('Choose the account this bill is paid from.');
      return;
    }
    if (itemType === 'one-time' && !isPaid && date && date < todayStr && date !== String(initialItem?.date || '').slice(0, 10)) {
      setFormError("A planned payment can't be dated in the past.");
      return;
    }

    let finalDate = date;
    const year = month?.year || new Date().getFullYear();
    const monthNum = month?.month || (new Date().getMonth() + 1);

    if (itemType === 'one-time' && !finalDate && !isPaid) {
      try {
        const amt = Math.round(Number(amount || 0) * 100);
        const rec = await api.recommendPurchaseDate(year, monthNum, amt > 0 ? amt : 1000);
        if (rec?.recommendedDate) {
          finalDate = rec.recommendedDate;
        } else {
          const nowObj = new Date();
          const isCurrentMonth = Number(year) === nowObj.getFullYear() && Number(monthNum) === (nowObj.getMonth() + 1);
          const safeFutureDay = isCurrentMonth ? Math.min(nowObj.getDate() + 1, 28) : 1;
          finalDate = `${year}-${pad2(monthNum)}-${pad2(safeFutureDay)}`;
        }
      } catch {
        const nowObj = new Date();
        const isCurrentMonth = Number(year) === nowObj.getFullYear() && Number(monthNum) === (nowObj.getMonth() + 1);
        const safeFutureDay = isCurrentMonth ? Math.min(nowObj.getDate() + 1, 28) : 1;
        finalDate = `${year}-${pad2(monthNum)}-${pad2(safeFutureDay)}`;
      }
    }

    const payload = {
      type: itemType,
      name: description.trim(),
      priority: Number(priority) || 0,
      // Fixed or Variable is a choice for monthly plans only
      isFixed: itemType === 'recurring' ? isFixed : true,
      accountType,
      accountId,
      bankAccountId: accountType === 'bank' ? accountId : null,
      walletId: accountType === 'wallet' ? accountId : null,
      cascadeScope,
      category: tag,
      tag
    };

    if (itemType === 'one-time') {
      payload.amount = Math.round(Number(amount || 0) * 100);
      const relativeDay = finalDate ? getRelativeDay(finalDate, year, monthNum) : 1;
      payload.day = relativeDay;
      payload.date = finalDate;
    } else if (itemType === 'recurring') {
      payload.amount = Math.round(Number(amount || 0) * 100);
      payload.dayOfMonth = Number(dayOfMonth) || 1;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      if (again) await onSaveItem(payload, { keepOpen: true });
      else await onSaveItem(payload);
      rememberEntry('plan');
      if (again) resetForNextEntry(payload.amount);
    } catch (err) {
      setFormError(err?.message || 'Could not save this bill. Please try again.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  // Mode 4: Transfer Submission
  const handleTransferSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubmittingRef.current) return;
    setTransferError('');

    if (!(Math.round(Number(amount) * 100) > 0)) {
      setTransferError('Please enter a valid transfer amount.');
      return;
    }
    if (date > todayStr) {
      setTransferError("A transfer can't be dated in the future.");
      return;
    }

    // Paying a card is a transfer into the card (ADR 0070)
    const toCard = moveTarget === 'card';
    const destType = toCard ? 'credit_card' : destAccountType;
    const destId = toCard ? cardId : destAccountId;

    if (toCard && !destId) {
      setTransferError('Choose the card to pay.');
      return;
    }

    if (!accountId || !destId) {
      setTransferError('Both source and destination accounts are required.');
      return;
    }

    if (accountType === destType && String(accountId) === String(destId)) {
      setTransferError('Source and destination accounts must be different.');
      return;
    }

    const xferAmt = Math.round(Number(amount) * 100);

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const payload = {
        date,
        amount: xferAmt,
        sourceType: accountType,
        sourceBankAccountId: accountType === 'bank' ? accountId : null,
        sourceWalletId: accountType === 'wallet' ? accountId : null,
        sourceAccountId: accountId,
        destinationType: destType,
        destinationBankAccountId: destType === 'bank' ? destId : null,
        destinationWalletId: destType === 'wallet' ? destId : null,
        destinationAccountId: destId,
        note: description.trim() || (toCard ? `${selectedCard?.name || 'Card'} bill` : ''),
        description: description.trim() || (toCard ? `${selectedCard?.name || 'Card'} bill` : '')
      };

      if (initialItem) {
        payload.id = initialItem.transferId || initialItem.id || initialItem._id;
      }

      if (onCreateTransfer) {
        await onCreateTransfer(payload);
      }
      rememberEntry('transfer');
      triggerExit();
    } catch (err) {
      setTransferError(err.message || 'Failed to record transfer.');
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (!shouldRender) return null;

  const hasZeroAccounts = bankAccounts.length === 0 && wallets.length === 0;

  // Active form submit router
  const handleSubmitRouter = (e) => {
    setFieldError(null);
    const again = againRef.current && canAddAnother;
    againRef.current = false;
    if (mode === 'log') handleTransactionSubmit(e, again);
    else if (mode === 'income') handleIncomeSubmit(e, again);
    else if (mode === 'plan') handlePlanSubmit(e, again);
    else if (mode === 'transfer') handleTransferSubmit(e);
  };

  const floorBreach = findFloorBreach({
    initialItem, bankAccounts, wallets, mode, amount, accountType, accountId, isRefund, moveTarget,
    settleItem, simulation, accountSimulations
  });

  const accountRowLabel = mode === 'log' ? 'Paid from' : mode === 'income' ? 'Into' : (mode === 'plan' || moveTarget === 'card') ? 'Pay from' : 'From';
  const sheetTitle = entrySheetTitle({ initialItem, mode, isRefund, itemType, moveTarget, settleItem });
  const sheetAction = isSubmitting
    ? (initialItem ? 'Saving…' : 'Adding…')
    : floorBreach ? (initialItem ? 'Save anyway' : 'Add anyway')
    : (initialItem ? 'Save' : (mode === 'transfer' && moveTarget === 'card' ? `Pay ${selectedCard?.name || 'card'}` : 'Add'));

  // Rendered on <body> so no parent stacking context can put it under the
  // header or bottom nav; its order comes from --z-modal.
  const modal = (
    <div ref={containerRef}>
      <div
        ref={overlayRef}
        className="modal-overlay"
        onClick={() => requestClose()}
      >
        <div
          ref={contentRef}
          className={`modal-content ui-sheet-glass ${isExpanded ? 'is-expanded' : ''} entry-box`}
          onClick={(e) => e.stopPropagation()}
          onScroll={handleScroll}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          {/* Mobile bottom-sheet grab zone & handle */}
          <div className="modal-drag-zone">
            <div className="modal-drag-handle" />
          </div>

          {/* Sheet top bar: Cancel and title */}
          <div className="sheet-topbar">
            <button type="button" className="sheet-topbar-btn" onClick={() => requestClose()}>Cancel</button>
            <h2 className="sheet-topbar-title">{sheetTitle}</h2>
            <span className="sheet-topbar-btn" aria-hidden="true" />
          </div>

          {/* Modal Header & Symmetrical Mode Switcher */}
          <EntryTypeTabs
            initialItem={initialItem}
            mode={mode}
            isRefund={isRefund}
            moveTarget={moveTarget}
            moveOptions={moveOptions}
            currentMoveOption={currentMoveOption}
            handleSwitchMode={handleSwitchMode}
            handleMoveTab={handleMoveTab}
          />

          {confirmDiscard && (
            <div className="discard-confirm" role="alertdialog" aria-label="Discard this entry?" data-testid="discard-confirm">
              <span>Discard this entry?</span>
              <div className="discard-confirm-actions">
                <button type="button" className="btn-subtle" onClick={() => setConfirmDiscard(false)} autoFocus>Keep editing</button>
                <button type="button" className="btn-primary discard-confirm-discard" onClick={() => { setConfirmDiscard(false); triggerExit(); }}>Discard</button>
              </div>
            </div>
          )}

          {session.count > 0 && (
            <p className="entry-session" data-testid="entry-session">
              {session.count} added · {formatCurrency(session.total, currencySymbol)}
            </p>
          )}

          {/* =========================================================================
              THE UNIVERSAL 6-SLOT FORM VIEW
              Identical spatial sequence across all 4 modes.
             ========================================================================= */}
          {settleItem ? (
            <div className="modal-form-scroll-body">
              <p className="field-hint settle-intro">This pays a planned bill, so it is marked paid instead of logged as new spending.</p>
              <SettleForm
                bill={settleItem}
                bankAccounts={bankAccounts}
                wallets={wallets}
                creditCards={creditCards}
                currencySymbol={currencySymbol}
                simulation={simulation}
                initialAmount={amount}
                initialAccountId={accountId}
                onSubmit={handleSettleSubmit}
                onCancel={() => {
                  setSettleItem(null);
                  setMatchedItemId('');
                }}
                cancelLabel="Log as new spend"
                submitting={settleSubmitting}
                error={settleError}
                submitLabel="Mark paid"
              />
            </div>
          ) : mode === 'transfer' && moveTarget === 'person' ? (
              <HeldLentForm
                inEntrySheet
                initialAction={personPreset?.action || initialPreset?.heldLent?.action}
                initialFundId={personPreset?.fundId || initialPreset?.heldLent?.fundId || ''}
                initialPersonName={personPreset?.personName || ''}
                bankAccounts={bankAccounts}
                wallets={wallets}
                currencySymbol={currencySymbol}
                month={month}
                simulation={simulation}
                accountSimulations={accountSimulations}
                transactions={transactions}
                initialValues={{ amount, date, note: description, accountId }}
                onValuesChange={(values) => {
                  setAmount(values.amount);
                  setDate(values.date);
                  setDescription(values.note);
                  setAccountType(values.accountType);
                  setAccountId(values.accountId);
                }}
                onSaved={(saved) => {
                  onHeldLentSaved?.(saved);
                  triggerExit();
                }}
              />
          ) : mode === 'invest' ? (
            <InvestForm
              key={initialItem ? initialItem.id || initialItem._id : 'new'}
              preset={initialPreset?.invest}
              entry={initialItem}
              bankAccounts={bankAccounts}
              wallets={wallets}
              creditCards={creditCards}
              currencySymbol={currencySymbol}
              month={month}
              simulation={simulation}
              accountSimulations={accountSimulations}
              initialValues={{ amount, date, note: initialItem ? initialItem.note || '' : description, accountType, accountId }}
              onValuesChange={(values) => {
                setAmount(values.amount);
                setDate(values.date);
                if (!initialItem) setDescription(values.note);
                setAccountType(values.accountType);
                setAccountId(values.accountId);
              }}
              onSaved={(page, saved) => {
                onHoldingSaved?.(page, saved);
                triggerExit();
              }}
              onDelete={onDeleteEntry && (async () => { await onDeleteEntry(initialItem); triggerExit(); })}
            />
          ) : (
          <form autoComplete="off" className="entry-stack"
            id="entry-sheet-form"
            ref={formRef}
            onSubmit={handleSubmitRouter}
            onInvalidCapture={handleInvalid}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canAddAnother) {
                e.preventDefault();
                submitAndAddAnother();
              }
            }}
          >
            <div className="modal-form-scroll-body">
              <div className="entry-single-col">
                {/* 1. HERO AMOUNT + QUICK CHIPS */}
                <AmountSection
                  currencySymbol={currencySymbol}
                  mode={mode}
                  amount={amount}
                  setAmount={setAmount}
                  isRefund={isRefund}
                  setIsRefund={setIsRefund}
                  itemType={itemType}
                  setItemType={setItemType}
                  setMatchedItemId={setMatchedItemId}
                  setRefundTargetId={setRefundTargetId}
                  amountInputRef={amountInputRef}
                  fieldError={fieldError}
                  setFieldError={setFieldError}
                  handleQuickIncrement={handleQuickIncrement}
                  handleQuickClear={handleQuickClear}
                />

                {/* 2. INLINE 1-TAP CATEGORY / SOURCE PILLS */}
                {mode !== 'transfer' && (
                  <CategorySection
                    key={mode === 'income' ? 'source' : 'category'}
                    {...(mode === 'income' ? {
                      label: 'Source', hint: 'Name it: Tuition, Cashback…', ranked: incomeSources,
                      tag: incomeTag, setTag: setIncomeTag, otherOpen: sourceOpen, setOtherOpen: setSourceOpen,
                      customCategory: customSource, setCustomCategory: setCustomSource, setCategoryTouched: setSourceTouched,
                      tagSuggested: sourceSuggested, setTagSuggested: setSourceSuggested
                    } : {
                      label: 'Category', hint: 'Name it: Rent, Pets, Gifts…', ranked: spendCategories,
                      tag, setTag, otherOpen, setOtherOpen, customCategory, setCustomCategory, setCategoryTouched, tagSuggested, setTagSuggested
                    })}
                  />
                )}

                {/* 3. GROUPED COMMON DETAILS CARD (WHAT FOR, ACCOUNT, WHEN) */}
                <DetailsSection
                  onOpenAddBank={onOpenAddBank}
                  initialItem={initialItem}
                  bankAccounts={bankAccounts}
                  wallets={wallets}
                  currencySymbol={currencySymbol}
                  month={month}
                  simulation={simulation}
                  accountSimulations={accountSimulations}
                  creditCards={creditCards}
                  mode={mode}
                  todayStr={todayStr}
                  yesterdayStr={yesterdayStr}
                  accountType={accountType}
                  setAccountType={setAccountType}
                  accountId={accountId}
                  setAccountId={setAccountId}
                  description={description}
                  date={date}
                  setDate={setDate}
                  place={place}
                  setPlace={setPlace}
                  placeChips={placeChips}
                  itemType={itemType}
                  dayOfMonth={dayOfMonth}
                  setDayOfMonth={setDayOfMonth}
                  isPaid={isPaid}
                  recommending={recommending}
                  recNotes={recNotes}
                  setRecNotes={setRecNotes}
                  formError={formError}
                  setFormError={setFormError}
                  planMinDate={planMinDate}
                  triggerExit={triggerExit}
                  handleDescriptionChange={handleDescriptionChange}
                  handleRecommendDate={handleRecommendDate}
                  hasZeroAccounts={hasZeroAccounts}
                  accountRowLabel={accountRowLabel}
                />

                {mode === 'transfer' && (
                  <MoveSection
                    bankAccounts={bankAccounts}
                    wallets={wallets}
                    currencySymbol={currencySymbol}
                    creditCards={creditCards}
                    setAmount={setAmount}
                    accountId={accountId}
                    destAccountType={destAccountType}
                    setDestAccountType={setDestAccountType}
                    destAccountId={destAccountId}
                    setDestAccountId={setDestAccountId}
                    moveTarget={moveTarget}
                    cardId={cardId}
                    setCardId={setCardId}
                    selectedCard={selectedCard}
                    handleInvertTransferAccounts={handleInvertTransferAccounts}
                  />
                )}

                {/* 6. MONTHLY PLAN: FIXED vs VARIABLE PILL (NO PRIORITY, NO INFO POPOVER) */}
                {mode === 'plan' && itemType === 'recurring' && (
                  <div className="form-group entry-box-3">
                    <div className="entry-row-3">
                      <span className="form-label entry-box-3">Rollover</span>
                      <CycleButton
                        label="Rollover"
                        className="entry-cycle"
                        options={[{ value: true, label: 'Fixed' }, { value: false, label: 'Variable' }]}
                        value={isFixed}
                        onChange={setIsFixed}
                      />
                    </div>
                    <span className="field-hint">
                      {isFixed ? "Carries into next month's plan on rollover." : 'This month only; drops automatically on rollover.'}
                    </span>
                  </div>
                )}

                {/* 7. SPEND: COLLAPSIBLE "MORE: REFUND OR LINK TO A BILL" */}
                {mode === 'log' && (
                  <SpendLinkSection
                    initialItem={initialItem}
                    bankAccounts={bankAccounts}
                    wallets={wallets}
                    currencySymbol={currencySymbol}
                    creditCards={creditCards}
                    amount={amount}
                    setAccountType={setAccountType}
                    setAccountId={setAccountId}
                    description={description}
                    setDescription={setDescription}
                    isRefund={isRefund}
                    setTag={setTag}
                    matchedItemId={matchedItemId}
                    refundTargetId={refundTargetId}
                    setRefundTargetId={setRefundTargetId}
                    categoryTouched={categoryTouched}
                    setTagSuggested={setTagSuggested}
                    showMoreSpendOptions={showMoreSpendOptions}
                    setShowMoreSpendOptions={setShowMoreSpendOptions}
                    refundTargets={refundTargets}
                    refundTarget={refundTarget}
                    refundPickerItems={refundPickerItems}
                    eligiblePlannedItems={eligiblePlannedItems}
                    handleSelectMatchedItem={handleSelectMatchedItem}
                  />
                )}

                {/* Recurrence Scope Selector for Recurring Planned Item Edit */}
                {initialItem && mode === 'plan' && (isMonthlyPlan(initialItem) || itemType === 'recurring') && editChanges.length > 0 && (
                  <div className="entry-box-7">
                    <label className="form-label entry-label-2">Recurrence Update Scope</label>
                    <div className="entry-grid">
                      <button
                        type="button"
                        className={`choice-card ${cascadeScope === 'single' ? 'active active-scope' : ''}`}
                        aria-pressed={cascadeScope === 'single'}
                        onClick={() => setCascadeScope('single')}
                      >
                        <span className="choice-card-title">This month only</span>
                        <span className="choice-card-sub">One-time override</span>
                      </button>
                      <button
                        type="button"
                        className={`choice-card ${cascadeScope === 'all_future' ? 'active active-scope' : ''}`}
                        aria-pressed={cascadeScope === 'all_future'}
                        onClick={() => setCascadeScope('all_future')}
                      >
                        <span className="choice-card-title">This & all future</span>
                        <span className="choice-card-sub">Update baseline</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Salary Template Sync for Salary Income Edit */}
                {initialItem && mode === 'income' && (initialItem.origin === 'salary' || incomeTag === 'Salary') && (
                  <div className={`choice-card is-static ${updateSalaryTemplate ? 'active' : ''}`}>
                    <label className="entry-label-3">
                      <div>
                        <div className="choice-card-title">Update monthly salary template</div>
                        <div className="entry-note-10">
                          Applies this salary amount to upcoming months' safe-to-spend projections.
                        </div>
                      </div>
                      <input autoComplete="off" className="entry-box-8"
                        type="checkbox"
                        checked={updateSalaryTemplate}
                        onChange={(e) => setUpdateSalaryTemplate(e.target.checked)}
                      />
                    </label>
                  </div>
                )}

                {/* Smart assists: bill > salary > person */}
                {!initialItem && (
                  <SmartAssists
                    currencySymbol={currencySymbol}
                    month={month}
                    onOpenSalarySchedule={onOpenSalarySchedule}
                    mode={mode}
                    setMode={setMode}
                    amount={amount}
                    description={description}
                    isRefund={isRefund}
                    matchedItemId={matchedItemId}
                    setConfirmDiscard={setConfirmDiscard}
                    personFunds={personFunds}
                    dismissedAssists={dismissedAssists}
                    setDismissedAssists={setDismissedAssists}
                    setPersonPreset={setPersonPreset}
                    setMoveTarget={setMoveTarget}
                    candidateMatch={candidateMatch}
                    triggerExit={triggerExit}
                    handleSelectMatchedItem={handleSelectMatchedItem}
                  />
                )}

                {initialItem && (
                  <EditSummary
                    onDeleteEntry={onDeleteEntry}
                    onConvertEntry={onConvertEntry}
                    mode={mode}
                    confirmDelete={confirmDelete}
                    setConfirmDelete={setConfirmDelete}
                    showConvert={showConvert}
                    setShowConvert={setShowConvert}
                    editChanges={editChanges}
                  />
                )}

                {initialItem && showConvert && (
                  <ConvertMenu
                    initialItem={initialItem}
                    onConvertEntry={onConvertEntry}
                    mode={mode}
                    amount={amount}
                    accountId={accountId}
                    description={description}
                    date={date}
                    place={place}
                    tag={tag}
                    setShowConvert={setShowConvert}
                    onInvest={() => handleSwitchMode('invest')}
                  />
                )}

                {initialItem && confirmDelete && (
                  <DeleteConfirm
                    initialItem={initialItem}
                    onDeleteEntry={onDeleteEntry}
                    mode={mode}
                    setConfirmDelete={setConfirmDelete}
                    deleting={deleting}
                    setDeleting={setDeleting}
                    setFormError={setFormError}
                    triggerExit={triggerExit}
                  />
                )}
              </div>
            </div>

            {((formError && formError !== PLACE_REQUIRED) || (fieldError && fieldError.id !== 'entry-amount') || (mode === 'transfer' && transferError)) && (
              <div className="form-error" role="alert">
                {(formError !== PLACE_REQUIRED && formError) || (fieldError?.id !== 'entry-amount' && fieldError?.text) || transferError}
              </div>
            )}

            {/* STICKY BOTTOM FOOTER: LIVE CONSEQUENCE + PRIMARY CTA */}
            <EntryFooter
              initialItem={initialItem}
              bankAccounts={bankAccounts}
              wallets={wallets}
              currencySymbol={currencySymbol}
              simulation={simulation}
              accountSimulations={accountSimulations}
              creditCards={creditCards}
              mode={mode}
              amount={amount}
              accountType={accountType}
              accountId={accountId}
              isRefund={isRefund}
              isSubmitting={isSubmitting}
              handleSwitchMode={handleSwitchMode}
              canAddAnother={canAddAnother}
              submitAndAddAnother={submitAndAddAnother}
              hasZeroAccounts={hasZeroAccounts}
              floorBreach={floorBreach}
              sheetAction={sheetAction}
            />
          </form>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}

export default UnifiedEntryModal;
