import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { CycleButton, nextOption } from './ui/CycleButton.jsx';
import {
  formatCurrency,
  formatDate,
  formatDisplayDate,
  getRelativeDay,
  getDateFromRelativeDay,
  getRefundableRemaining
} from '@budget/engine';
import {
  XIcon,
  ZapIcon,
  PlusIcon,
  ArrowRightLeftIcon,
  TrendingUpIcon,
  SparklesIcon,
  CheckCircleIcon,
  BuildingLibraryIcon,
  WalletIcon,
  AlertTriangleIcon,
  CalendarIcon,
  LockIcon,
  ChevronLeftIcon,
  ChevronRightIcon
} from './Icons.jsx';
import { DatePicker } from './DatePicker.jsx';
import { HeldLentForm } from './HeldLentForm.jsx';
import { SettleForm } from './SettleForm.jsx';
import { ConsequenceLine } from './ConsequenceLine.jsx';
import { suggestCategory } from '../utils/categorySuggest.js';
import { recommendationNotes } from '../utils/recommendationNotes.js';
import { findBillMatch, detectDuplicateSalary, detectPersonHint } from '../utils/entryAssists.js';
import {
  lastAccountFor,
  rememberAccount,
  lastTransferPair,
  rememberTransferPair,
  rememberCategory
} from '../utils/entryMemory.js';
import {
  OTHER as OTHER_CATEGORY,
  rankCategories,
  resolveCategory,
  usesFromTransactions,
  localCategoryUses,
  rememberCategoryUse,
  favouriteChoice,
  rememberChoice
} from '../utils/categoryBook.js';
import { SearchableItemPicker } from './SearchableItemPicker.jsx';
import { AccountChips } from './AccountChips.jsx';
import { PlaceField } from './PlaceField.jsx';
import { recentPlaces } from '../utils/places.js';
import { clearEntryDraft, readEntryDraft, releaseEntryDraft, rememberEntryDraft } from '../utils/entryDraft.js';
import { useBackLayer } from '../hooks/useBackLayer.js';
import { api } from '../api.js';

/** Spend and plan categories (the pills; also what suggestions may pick). */
export const SPEND_CATEGORIES = ['Food', 'Travel', 'Utilities', 'Health', 'Other'];

/**
 * Quick amounts per mode. Tapping one sets the amount (it no longer adds to it).
 */
const QUICK_INCREMENTS = {
  log: [100, 500, 1000, 2000],
  plan: [100, 500, 1000, 2000],
  income: [500, 1000, 5000, 10000],
  transfer: [500, 1000, 2000, 5000]
};

/**
 * Ad-hoc income sources offered as pills. Salary is deliberately not one of them:
 * the salary schedule is the only source of salary, so logging it here would
 * count it twice.
 */
export const INCOME_CATEGORIES = ['Bonus', 'Freelance', 'Investment', 'Other'];

/** Income source selected when the Income form opens: always one of the pills. */
export const DEFAULT_INCOME_TAG = 'Other';

// Every spend and income carries a place
export const PLACE_REQUIRED = 'Add a place: type it, pick a recent one or use your location.';

/** The place fields an entry sends: an empty name clears the place (and its coordinates). */
export function placePayload(place) {
  const name = (place?.name || '').trim();
  if (!name) return { location: '' };
  return {
    location: name,
    locationLat: place.lat ?? null,
    locationLng: place.lng ?? null
  };
}

/**
 * Unified Entry Modal with Universal 6-Slot Form Geometry
 * and Zero-Loss Shared State Continuity.
 */
// Saved plans carry `recurrence`; only the old items had type 'recurring'
const isMonthlyPlan = (item) => item?.type === 'recurring' || Boolean(item?.recurrence);

export function UnifiedEntryModal({
  isOpen,
  onClose,
  onLogTransaction,
  onSaveItem,
  onCreateTransfer,
  onOpenAddBank,
  initialItem = null,
  initialMode = 'log', // 'log' | 'income' | 'plan' | 'transfer'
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
  // Settle a planned bill (mark as paid): (billId, { amount, date, accountId, remainder })
  onSettleTransaction,
  // Optional starting point, e.g. { sourceAccountId } from an account's "Transfer" button,
  // { moveTarget: 'card', cardId } from a card's "Pay bill", or { heldLent: {...} } to log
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
    const pad = (n) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }, []);
  const yesterdayStr = useMemo(() => {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const pad = (n) => String(n).padStart(2, '0');
    return `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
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
  const placeChips = useMemo(() => recentPlaces(transactions), [transactions]);

  // Contextual Modifiers & Classifications
  const [isRefund, setIsRefund] = useState(false);
  const [tag, setTag] = useState('Food');
  const [incomeTag, setIncomeTag] = useState(DEFAULT_INCOME_TAG);
  // "Other": the person names the category; it is learned once saved
  const [otherOpen, setOtherOpen] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [itemType, setItemType] = useState('one-time'); // 'one-time' | 'recurring'
  const [dayOfMonth, setDayOfMonth] = useState(now.getDate() || 1);
  const [priority, setPriority] = useState(0);
  const [isFixed, setIsFixed] = useState(true);
  const [isPaid, setIsPaid] = useState(false);
  const [matchedItemId, setMatchedItemId] = useState('');
  // Refund: the spent transaction it gives money back for
  const [refundTargetId, setRefundTargetId] = useState('');
  const [cascadeScope, setCascadeScope] = useState('single'); // 'single' | 'all_future'
  const [updateSalaryTemplate, setUpdateSalaryTemplate] = useState(false);
  const [showVariableInfo, setShowVariableInfo] = useState(false);
  // Category suggestion: stops once the user picks a category themselves
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [tagSuggested, setTagSuggested] = useState(false);
  // "Discard this entry?" before closing a half-filled form
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // A picker pushed inside the sheet (plan §5.1): null | 'account' | 'date'
  const [picker, setPicker] = useState(null);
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
    ? `${month.year}-${String(month.month).padStart(2, '0')}-01`
    : `${todayStr.slice(0, 7)}-01`;
  const planMinDate = isPaid ? null : (planMonthStart > todayStr ? planMonthStart : todayStr);
  const futureDateError = (d) => (d && d > todayStr ? "A spend or income can't be dated in the future." : '');

  const selectedCard = (creditCards || []).find((c) => String(c.id || c._id) === String(cardId)) || null;

  // Refund targets: recorded spends (not income, transfers, held/lent or other refunds), newest first
  const PASS_THROUGH_ORIGINS = ['held_in', 'held_return', 'lent_out', 'lent_repaid'];
  const refundTargets = useMemo(() => {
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
  }, [transactions, initialItem]); // eslint-disable-line react-hooks/exhaustive-deps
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

  // DOM and Animation Refs
  const containerRef = useRef(null);
  const overlayRef = useRef(null);
  const contentRef = useRef(null);
  const formRef = useRef(null);
  const indicatorRef = useRef(null);
  const isClosingRef = useRef(false);
  const isSubmittingRef = useRef(false);

  // Tab button refs
  const logBtnRef = useRef(null);
  const incomeBtnRef = useRef(null);
  const planBtnRef = useRef(null);
  const transferBtnRef = useRef(null);

  // Touch gesture tracking for mobile bottom-sheet
  const touchStartY = useRef(0);
  const touchStartTime = useRef(0);
  const touchStartScrollTop = useRef(0);
  const isDraggingSheet = useRef(false);
  // A touch that starts inside an open dropdown list scrolls that list, never the sheet
  const touchInDropdown = useRef(false);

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
    setIsRefund(d.isRefund);
    setRefundTargetId(d.refundTargetId);
    setMatchedItemId(d.matchedItemId);
    setItemType(d.itemType);
    setDayOfMonth(d.dayOfMonth);
    setPriority(d.priority);
    setIsFixed(d.isFixed);
    setIsPaid(d.isPaid);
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
      setPicker(null);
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

        const resolvedMode = isIncomeItem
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
          setIsPaid(Boolean(initialItem.isPaid));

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
        setIncomeTag(DEFAULT_INCOME_TAG);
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
        setIsPaid(false);
        setDayOfMonth(now.getDate() || 1);
        setShowVariableInfo(false);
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
      isFixed, isPaid, isRefund, place: place.name.trim()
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
      tag, incomeTag, otherOpen, customCategory, categoryTouched, isRefund, refundTargetId, matchedItemId,
      itemType, dayOfMonth, priority, isFixed, isPaid
    });
  });

  // Click outside and escape key to dismiss variable info popover
  useEffect(() => {
    if (!showVariableInfo) return;
    const handleClickOutside = () => setShowVariableInfo(false);
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') setShowVariableInfo(false);
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showVariableInfo]);

  const { contextSafe } = useGSAP({ scope: containerRef });

  // Update sliding segmented pill position
  const updateTabIndicator = useCallback((targetMode, immediate = false) => {
    if (!indicatorRef.current) return;
    let targetEl = logBtnRef.current;
    if (targetMode === 'income') targetEl = incomeBtnRef.current;
    else if (targetMode === 'plan') targetEl = planBtnRef.current;
    else if (targetMode === 'transfer') targetEl = transferBtnRef.current;
    if (!targetEl) return;

    const { offsetLeft, offsetWidth } = targetEl;

    if (immediate) {
      gsap.set(indicatorRef.current, { x: offsetLeft, width: offsetWidth });
    } else {
      gsap.to(indicatorRef.current, {
        x: offsetLeft,
        width: offsetWidth,
        duration: 0.22,
        ease: 'power2.out'
      });
    }
  }, []);

  // Exit animation execution
  const triggerExit = contextSafe((onDone) => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const tl = gsap.timeline({
      onComplete: () => {
        setShouldRender(false);
        isClosingRef.current = false;
        setIsExpanded(false);
        clearEntryDraft();
        if (typeof onDone === 'function') onDone();
        onClose?.();
      }
    });

    if (contentRef.current) {
      tl.to(
        contentRef.current,
        {
          y: isMobile ? '100%' : 16,
          scale: isMobile ? 1 : 0.985,
          opacity: isMobile ? 1 : 0,
          duration: 0.18,
          ease: 'power2.in'
        },
        0
      );
    }

    if (overlayRef.current) {
      tl.to(
        overlayRef.current,
        { opacity: 0, duration: 0.18, ease: 'power2.in' },
        0
      );
    }
  });

  // Entrance animation on mount
  useGSAP(() => {
    if (!shouldRender || isClosingRef.current) return;

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    gsap.killTweensOf([overlayRef.current, contentRef.current]);

    if (overlayRef.current) {
      gsap.fromTo(
        overlayRef.current,
        { opacity: 0 },
        { opacity: 1, duration: 0.24, ease: 'power2.out' }
      );
    }

    if (contentRef.current) {
      gsap.fromTo(
        contentRef.current,
        {
          y: isMobile ? '100%' : 18,
          scale: isMobile ? 1 : 0.985,
          opacity: isMobile ? 1 : 0
        },
        {
          y: 0,
          scale: 1,
          opacity: 1,
          duration: 0.28,
          ease: 'power3.out'
        }
      );
    }

    requestAnimationFrame(() => {
      updateTabIndicator(mode, true);
    });
  }, { dependencies: [shouldRender], scope: containerRef });

  // Re-measure the tab indicator when the tab strip changes size (web font
  // loading, container-query layout, rotation); measuring once on open can leave
  // it half a tab off.
  useEffect(() => {
    if (!shouldRender || typeof ResizeObserver === 'undefined') return undefined;
    const track = indicatorRef.current?.parentElement;
    if (!track) return undefined;
    const observer = new ResizeObserver(() => updateTabIndicator(mode, true));
    observer.observe(track);
    track.querySelectorAll('.modal-tab-btn').forEach((btn) => observer.observe(btn));
    return () => observer.disconnect();
  }, [shouldRender, mode, updateTabIndicator]);

  // Mode change animation & indicator sync
  useGSAP(() => {
    if (!shouldRender) return;
    updateTabIndicator(mode, false);
  }, { dependencies: [mode], scope: containerRef });

  // Smooth scroll handler
  const handleScroll = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    if (e.target.scrollTop > 10 && !isExpanded) {
      setIsExpanded(true);
    }
  };

  // Touch gesture physics for mobile sheet
  const handleTouchStart = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    touchStartY.current = e.touches[0].clientY;
    touchStartTime.current = Date.now();
    touchInDropdown.current = Boolean(e.target.closest?.('.app-dropdown-menu, .datepicker-popover, [role="listbox"]'));
    // Drag the sheet down only when whatever is under the finger is scrolled to its top
    let scroller = e.target;
    while (scroller && scroller !== contentRef.current && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
      scroller = scroller.parentElement;
    }
    touchStartScrollTop.current = (scroller || contentRef.current)?.scrollTop ?? 0;
    isDraggingSheet.current = false;
  };

  const handleTouchMove = (e) => {
    if (typeof window === 'undefined' || window.innerWidth >= 768 || !contentRef.current) return;
    if (touchInDropdown.current) return;
    const currentY = e.touches[0].clientY;
    const deltaY = currentY - touchStartY.current;

    if (!isExpanded && deltaY < -12) {
      setIsExpanded(true);
    }

    if ((touchStartScrollTop.current <= 0 && deltaY > 0) || isDraggingSheet.current) {
      isDraggingSheet.current = true;
      if (e.cancelable) e.preventDefault();
      const clampedY = gsap.utils.clamp(0, window.innerHeight, deltaY);
      gsap.set(contentRef.current, { y: clampedY });
      const progress = gsap.utils.clamp(0, 1, 1 - clampedY / 320);
      if (overlayRef.current) {
        gsap.set(overlayRef.current, { opacity: progress });
      }
    }
  };

  const handleTouchEnd = (e) => {
    if (!contentRef.current || typeof window === 'undefined' || window.innerWidth >= 768) return;

    if (isDraggingSheet.current) {
      isDraggingSheet.current = false;
      const currentY = e.changedTouches[0].clientY;
      const deltaY = currentY - touchStartY.current;
      const elapsed = Date.now() - touchStartTime.current;
      const velocity = deltaY / (elapsed || 1);

      if (isExpanded) {
        if (deltaY > 50 || (velocity > 0.4 && deltaY > 20)) {
          setIsExpanded(false);
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        } else {
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        }
      } else {
        if (deltaY > 80 || (velocity > 0.45 && deltaY > 25)) {
          if (isDirty) {
            // Snap back and ask instead of throwing the entry away
            gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
            if (overlayRef.current) gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
            setConfirmDiscard(true);
          } else {
            triggerExit();
          }
        } else {
          gsap.to(contentRef.current, { y: 0, duration: 0.18, ease: 'power2.out' });
          if (overlayRef.current) {
            gsap.to(overlayRef.current, { opacity: 1, duration: 0.18, ease: 'power2.out' });
          }
        }
      }
    }
  };

  // User-initiated close (backdrop, Esc, X, Cancel, swipe): ask first if a new entry has content
  const isDirty = !initialItem && !settleItem && (String(amount || '').trim() !== '' || description.trim() !== '');
  const requestClose = () => {
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    triggerExit();
  };

  // Back steps out of a picker first, then asks about unsaved input, then closes
  useBackLayer(isOpen && shouldRender, () => {
    if (picker) {
      setPicker(null);
      return false;
    }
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
        if (picker) {
          setPicker(null);
      setShowMoreSpendOptions(Boolean(initialItem && (Number(initialItem.amount) < 0 || initialItem.plannedItemId || initialItem.legacyItemId || initialItem.refundTargetTransactionId)));
          return;
        }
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

  // Clean up GSAP tweens on unmount
  useEffect(() => {
    return () => {
      releaseEntryDraft();
      if (contentRef.current) gsap.killTweensOf(contentRef.current);
      if (overlayRef.current) gsap.killTweensOf(overlayRef.current);
      if (indicatorRef.current) gsap.killTweensOf(indicatorRef.current);
    };
  }, []);

  // Tactile micro-press feedback
  const handleMicroPress = contextSafe((e, callback) => {
    if (e?.currentTarget) {
      gsap.timeline()
        .to(e.currentTarget, { scale: 0.95, duration: 0.05, ease: 'power1.in' })
        .to(e.currentTarget, { scale: 1, duration: 0.12, ease: 'power2.out' });
    }
    if (callback) callback();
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
    uses: [...usesFromTransactions(transactions, 'expense'), ...localCategoryUses('spend')],
    defaults: SPEND_CATEGORIES
  }), [transactions, isOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const knownSpendCategories = useMemo(() => [...spendCategories.top, ...spendCategories.rest], [spendCategories]);
  const firstSpendCategory = spendCategories.top[0] || 'Food';

  const handleSwitchMode = contextSafe((newMode) => {
    if (newMode === mode) return;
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
    if ((mode === 'log' || mode === 'plan') && !categoryTouched) {
      const suggested = suggestCategory(value, { allowed: [...knownSpendCategories, ...SPEND_CATEGORIES] });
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
      if (description.trim()) rememberCategory(description, tag);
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
    setFormError('');
    requestAnimationFrame?.(() => amountInputRef.current?.focus?.());
  };

  const canAddAnother = !initialItem && (mode === 'log' || mode === 'income' || mode === 'plan');

  // What an edit changes, for the summary line ("Amount ₹500 → ₹450 · Date 12 Nov → 11 Nov")
  const editChanges = (() => {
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
      push('Status', editSnapshot.isPaid ? 'Paid' : 'Planned', isPaid ? 'Paid' : 'Planned');
    }
    return out;
  })();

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

  // =========================================================================
  // SUBMISSION LOGIC
  // =========================================================================

  // Resolve live balance from authoritative simulation, with safe fallback to opening/current balance
  const getAccountLiveBalance = useCallback((acc) => {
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
  }, [accountSimulations, simulation]);

  const getAccountMinimumBalance = useCallback((acc) => {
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
  }, [accountSimulations, simulation]);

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
          const pad = (n) => String(n).padStart(2, '0');
          const isCurrentMonth = Number(year) === nowObj.getFullYear() && Number(monthNum) === (nowObj.getMonth() + 1);
          const safeFutureDay = isCurrentMonth ? Math.min(nowObj.getDate() + 1, 28) : 1;
          finalDate = `${year}-${pad(monthNum)}-${pad(safeFutureDay)}`;
        }
      } catch {
        const nowObj = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const isCurrentMonth = Number(year) === nowObj.getFullYear() && Number(monthNum) === (nowObj.getMonth() + 1);
        const safeFutureDay = isCurrentMonth ? Math.min(nowObj.getDate() + 1, 28) : 1;
        finalDate = `${year}-${pad(monthNum)}-${pad(safeFutureDay)}`;
      }
    }

    const payload = {
      type: itemType,
      name: description.trim(),
      priority: Number(priority) || 0,
      isPaid,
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

  // Would this spend or move leave the account under its minimum balance?
  const floorBreach = (() => {
    if (settleItem || !(mode === 'log' || mode === 'transfer')) return null;
    if (mode === 'log' && isRefund) return null;
    if (mode === 'transfer' && moveTarget === 'person') return null;
    const amt = Math.round(Math.abs(Number(amount) || 0) * 100);
    if (!amt) return null;
    const pool = accountType === 'bank' ? bankAccounts : accountType === 'wallet' ? wallets : [];
    const acc = pool.find((a) => String(a.id || a._id) === String(accountId));
    if (!acc) return null;
    const minBal = getAccountMinimumBalance(acc);
    if (!(minBal > 0)) return null;
    // Editing a spend only moves the balance by the difference
    const existing = mode === 'log' && initialItem ? Math.abs(Number(initialItem.amount || 0)) : 0;
    const projected = getAccountLiveBalance(acc) - (amt - existing);
    return projected < minBal ? { accountName: acc.name, minimumBalance: minBal, projectedBalance: projected } : null;
  })();

  const categoryRowLabel = mode === 'income' ? 'Source' : 'Category';
  const accountRowLabel =mode === 'log' ? 'Paid from' : mode === 'income' ? 'Into' : (mode === 'plan' || moveTarget === 'card') ? 'Pay from' : 'From';
  const sheetTitle = settleItem ? 'Mark paid'
    : (mode === 'transfer' && moveTarget === 'person') ? 'Held & Lent'
    : mode === 'log' ? `${initialItem ? 'Edit' : 'New'} ${isRefund ? 'refund' : 'spend'}`
    : mode === 'income' ? `${initialItem ? 'Edit' : 'New'} income`
    : mode === 'plan' ? (initialItem ? 'Edit plan' : (itemType === 'recurring' ? 'New recurring bill' : 'New plan'))
    : initialItem ? 'Edit transfer' : (moveTarget === 'card' ? 'Pay a card' : 'Move money');
  const showFormAction = !settleItem && !(mode === 'transfer' && moveTarget === 'person');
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
          <div
            className="modal-header-row entry-row"
          >
            {initialItem ? (
              <div className="entry-row-2">
                <div
                  role="button"
                  aria-label={mode === 'income' ? 'Income' : (mode === 'log' ? 'Spending' : (mode === 'transfer' ? 'Transfer' : 'Plan Transaction'))}
                  data-active="true"
                  className={`entry-edit-type is-${mode}`}
                >
                  {mode === 'log' && <ZapIcon size={14} />}
                  {mode === 'income' && <TrendingUpIcon size={14} />}
                  {mode === 'plan' && <PlusIcon size={14} />}
                  {mode === 'transfer' && <ArrowRightLeftIcon size={14} />}
                  <span>
                    {mode === 'log' && (isRefund ? 'Editing refund' : 'Editing spend')}
                    {mode === 'income' && (initialItem.origin === 'salary' ? 'Editing salary' : 'Editing income')}
                    {mode === 'plan' && (isMonthlyPlan(initialItem) ? 'Editing repeating plan' : 'Editing planned payment')}
                    {mode === 'transfer' && 'Editing transfer'}
                  </span>
                  <span className="entry-note"
                    title="To change the type, delete this entry and add a new one"
                  >
                    <LockIcon size={11} /> Type can't change
                  </span>
                </div>
              </div>
            ) : (
              <div className="modal-tab-track entry-box-2">
                <div ref={indicatorRef} className="modal-tab-indicator" />
                <button
                  ref={logBtnRef}
                  type="button"
                  className={`modal-tab-btn timeline-filter-btn ${mode === 'log' ? 'active' : ''} entry-btn`}
                  data-active={mode === 'log' ? 'true' : 'false'}
                  onClick={() => handleSwitchMode('log')}
                  aria-label="Spending"
                  title="Log Spending"
                >
                  <ZapIcon size={14} />
                  <span>Spending</span>
                </button>
                <button
                  ref={incomeBtnRef}
                  type="button"
                  className={`modal-tab-btn timeline-filter-btn ${mode === 'income' ? 'active' : ''} entry-btn`}
                  data-active={mode === 'income' ? 'true' : 'false'}
                  onClick={() => handleSwitchMode('income')}
                  aria-label="Income"
                  title="Log Income"
                >
                  <TrendingUpIcon size={14} />
                  <span>Income</span>
                </button>
                <button
                  ref={planBtnRef}
                  type="button"
                  className={`modal-tab-btn timeline-filter-btn ${mode === 'plan' ? 'active' : ''} entry-btn`}
                  data-active={mode === 'plan' ? 'true' : 'false'}
                  onClick={() => handleSwitchMode('plan')}
                  aria-label="Plan Transaction"
                  title="Plan Transaction"
                >
                  <PlusIcon size={14} />
                  <span>Plan</span>
                </button>
                <button
                  ref={transferBtnRef}
                  type="button"
                  className={`modal-tab-btn timeline-filter-btn ${mode === 'transfer' ? 'active' : ''} entry-btn move-cycle-tab`}
                  data-active={mode === 'transfer' ? 'true' : 'false'}
                  data-move-target={mode === 'transfer' ? moveTarget : undefined}
                  onClick={handleMoveTab}
                  aria-label={mode === 'transfer' ? `Move: ${currentMoveOption.label}` : 'Move'}
                  title={mode === 'transfer' && moveOptions.length > 1
                    ? `Tap again for ${nextOption(moveOptions, moveTarget).label}`
                    : 'Move money: between your accounts, to a card, or to a person'}
                >
                  <span className="move-cycle-main">
                    <ArrowRightLeftIcon size={14} />
                    <span key={mode === 'transfer' ? moveTarget : 'move'}>{mode === 'transfer' ? currentMoveOption.label : 'Move'}</span>
                  </span>
                  {mode === 'transfer' && moveOptions.length > 1 && (
                    <span className="ui-cycle-dots" aria-hidden="true">
                      {moveOptions.map((o) => <span key={o.value} className={o.value === moveTarget ? 'is-on' : ''} />)}
                    </span>
                  )}
                </button>
              </div>
            )}

          </div>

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
            <div className="modal-form-scroll-body hl-modal-body">
              <HeldLentForm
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
            </div>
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
                <div className="form-group entry-box-3">
                  <div className="entry-row-3">
                    <label className="form-label entry-box-3" htmlFor="entry-amount">
                      {mode === 'log' && `Amount (${currencySymbol})`}
                      {mode === 'income' && `Amount (${currencySymbol})`}
                      {mode === 'plan' && `Planned amount (${currencySymbol})`}
                      {mode === 'transfer' && `Amount (${currencySymbol})`}
                    </label>
                    {mode === 'log' && (
                      <CycleButton
                        label="Type"
                        className={`entry-cycle ${isRefund ? 'is-on credit-active-btn' : ''}`}
                        options={[{ value: false, label: 'Spend' }, { value: true, label: 'Refund', icon: CheckCircleIcon }]}
                        value={isRefund}
                        onChange={(v) => {
                          setIsRefund(v);
                          setMatchedItemId('');
                          setRefundTargetId('');
                        }}
                      />
                    )}
                    {mode === 'plan' && (
                      <CycleButton
                        label="Repeat"
                        className="entry-cycle"
                        options={[{ value: 'one-time', label: 'One-Time' }, { value: 'recurring', label: 'Recurring' }]}
                        value={itemType}
                        onChange={setItemType}
                      />
                    )}
                  </div>

                  <div className={`modal-amount-dock ${mode === 'income' || (mode === 'log' && isRefund) ? 'is-positive' : (mode === 'transfer' ? 'is-transfer' : '')}`}>
                    <span className="modal-amount-prefix">{currencySymbol}</span>
                    <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min={mode === 'transfer' ? '0.01' : undefined}
                      id="entry-amount"
                      required
                      autoFocus
                      ref={amountInputRef}
                      aria-invalid={fieldError?.id === 'entry-amount' || undefined}
                      aria-describedby={fieldError?.id === 'entry-amount' ? 'entry-amount-error' : undefined}
                      placeholder="0.00"
                      value={amount}
                      onChange={(e) => { setAmount(e.target.value); setFieldError(null); }}
                      className="tabular-nums modal-amount-input entry-text"
                    />
                    {amount && (
                      <button
                        type="button"
                        className="modal-amount-clear-btn"
                        onClick={handleQuickClear}
                        title="Clear amount"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {fieldError?.id === 'entry-amount' && (
                    <p id="entry-amount-error" className="field-error" role="alert">{fieldError.text}</p>
                  )}

                  <div className="modal-pills-row">
                    <div className="modal-pills-left">
                      {(QUICK_INCREMENTS[mode] || [100, 500, 1000, 2000]).map((inc) => (
                        <button
                          key={`quick-${inc}`}
                          type="button"
                          className="quick-amt-chip"
                          onClick={() => handleQuickIncrement(inc)}
                        >
                          {inc >= 1000 ? `${inc / 1000}k` : inc}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 2. INLINE 1-TAP CATEGORY / SOURCE PILLS */}
                {mode !== 'transfer' && (
                  <div className="form-group entry-box-3" data-testid="category-row">
                    <div className="entry-row-3">
                      <span className="form-label entry-box-3">
                        {categoryRowLabel}
                        {mode !== 'income' && tagSuggested && <span className="field-suggested"> · suggested</span>}
                      </span>
                    </div>
                    <div className="entry-pill-strip" role="listbox" aria-label={categoryRowLabel}>
                      {(mode === 'income'
                        ? INCOME_CATEGORIES
                        : [
                            ...spendCategories.top,
                            // A chosen category from under Other stays visible beside the top ones
                            ...(tag && !otherOpen && !spendCategories.top.includes(tag) && tag !== OTHER_CATEGORY ? [tag] : []),
                            OTHER_CATEGORY
                          ]
                      ).map((t) => {
                        const isOtherPill = mode !== 'income' && t === OTHER_CATEGORY;
                        const selected = mode === 'income' ? incomeTag === t : (isOtherPill ? otherOpen || tag === OTHER_CATEGORY : !otherOpen && tag === t);
                        return (
                          <button
                            key={t}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={`entry-choice-pill ${selected ? 'is-selected' : ''}`}
                            onClick={() => {
                              if (mode === 'income') {
                                setIncomeTag(t);
                                return;
                              }
                              setCategoryTouched(true);
                              setTagSuggested(false);
                              if (isOtherPill) {
                                setOtherOpen(true);
                                setTag(customCategory.trim() ? resolveCategory(customCategory, knownSpendCategories) : OTHER_CATEGORY);
                              } else {
                                setOtherOpen(false);
                                setTag(t);
                              }
                            }}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                    {mode !== 'income' && otherOpen && (
                      <div className="entry-other-category" data-testid="other-category">
                        <input
                          autoComplete="off"
                          type="text"
                          className="input-field"
                          aria-label="Category name"
                          placeholder="Name it: Rent, Pets, Gifts…"
                          maxLength={40}
                          value={customCategory}
                          autoFocus
                          onChange={(e) => {
                            setCustomCategory(e.target.value);
                            setTag(e.target.value.trim() ? resolveCategory(e.target.value, knownSpendCategories) : OTHER_CATEGORY);
                          }}
                        />
                        {spendCategories.rest.length > 0 && (
                          <div className="entry-pill-strip entry-other-list" role="listbox" aria-label="Your other categories">
                            {spendCategories.rest.map((c) => (
                              <button
                                key={c}
                                type="button"
                                role="option"
                                aria-selected={tag === c}
                                className={`entry-choice-pill is-quiet ${tag === c ? 'is-selected' : ''}`}
                                onClick={() => {
                                  setTag(c);
                                  setCustomCategory('');
                                  setOtherOpen(false);
                                }}
                              >
                                {c}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* 3. GROUPED COMMON DETAILS CARD (WHAT FOR, ACCOUNT, WHEN) */}
                <div className="sheet-group" role="group" aria-label="Details">
                  <div className="sheet-row">
                    <label className="sheet-row-label" htmlFor="entry-what-for">
                      {mode === 'plan' ? 'Name' : mode === 'transfer' ? 'Note' : 'What for'}
                    </label>
                    <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                      id="entry-what-for"
                      type="text"
                      className="sheet-row-input"
                      required={mode === 'plan'}
                      placeholder={
                        mode === 'log'
                          ? 'Grocery, metro, coffee…'
                          : mode === 'income'
                          ? 'Salary payout…'
                          : mode === 'plan'
                          ? 'Rent, electricity…'
                          : 'Optional note'
                      }
                      value={description}
                      onChange={(e) => handleDescriptionChange(e.target.value)}
                    />
                  </div>

                  <div className="sheet-row sheet-row-stack">
                    <span className="sheet-row-label">{accountRowLabel}</span>
                    <div className="sheet-row-value">
                      {hasZeroAccounts ? (
                        <div className="entry-box-4">
                          <div className="entry-note-3">Bank Account Required</div>
                          <div className="entry-note-4">
                            You must register a bank account before recording transactions.
                          </div>
                          <button
                            type="button"
                            className="btn-primary entry-btn-4"
                            onClick={() => {
                              triggerExit(() => {
                                onOpenAddBank?.();
                              });
                            }}
                          >
                            + Add Bank Account
                          </button>
                        </div>
                      ) : (
                        <AccountChips
                          label={accountRowLabel}
                          dataTestId="entry-account-chips"
                          accountType={accountType}
                          accountId={accountId}
                          onChange={({ accountType: newType, accountId: newId }) => {
                            setAccountType(newType);
                            setAccountId(newId);
                          }}
                          bankAccounts={bankAccounts}
                          wallets={wallets}
                          creditCards={mode === 'log' || mode === 'plan' ? creditCards : []}
                          currencySymbol={currencySymbol}
                          simulation={simulation}
                          accountSimulations={accountSimulations}
                        />
                      )}
                    </div>
                  </div>

                  <div className="sheet-row sheet-row-stack">
                    <span className="sheet-row-label">
                      When
                      {mode === 'plan' && !isPaid && itemType !== 'recurring' && (
                        <button
                          type="button"
                          className="sparkle-action-link entry-btn-3"
                          style={{ marginLeft: 8 }}
                          onClick={handleRecommendDate}
                          disabled={recommending}
                          title="Recommend best safe date that keeps you above your minimum balance"
                        >
                          <SparklesIcon size={11} className={recommending ? 'sparkle-spin-icon' : ''} />
                          <span>{recommending ? 'Finding a date…' : 'Pick a safe date'}</span>
                        </button>
                      )}
                    </span>
                    <div className="sheet-row-value">
                      {mode === 'plan' && itemType === 'recurring' ? (
                        <div className="modal-day-stepper-dock" title="Day of month (1 - 31)">
                          <CalendarIcon size={14} color="var(--text-secondary)" />
                          <span>Day</span>
                          <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                            type="number"
                            inputMode="numeric"
                            min="1"
                            max="31"
                            required
                            value={dayOfMonth}
                            onChange={(e) => setDayOfMonth(Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)))}
                          />
                        </div>
                      ) : (
                        <div className="entry-when-row">
                          {mode !== 'plan' && (
                            <div className="entry-pill-strip">
                              <button
                                type="button"
                                className={`entry-choice-pill ${date === todayStr ? 'is-selected' : ''}`}
                                onClick={() => setDate(todayStr)}
                              >
                                Today
                              </button>
                              <button
                                type="button"
                                className={`entry-choice-pill ${date === yesterdayStr ? 'is-selected' : ''}`}
                                onClick={() => setDate(yesterdayStr)}
                              >
                                Yesterday
                              </button>
                            </div>
                          )}
                          <DatePicker
                            compact
                            value={date}
                            onChange={(d) => { setDate(d); setRecNotes([]); }}
                            placeholder="Pick date"
                            month={month}
                            required={mode !== 'plan'}
                            minDate={mode === 'plan' ? planMinDate : null}
                            maxDate={mode === 'plan' ? null : todayStr}
                          />
                        </div>
                      )}
                    </div>
                    {mode === 'plan' && recNotes.length > 0 && (
                      <ul className="entry-rec-notes" aria-label="About this date">
                        {recNotes.map((n) => <li key={n}>{n}</li>)}
                      </ul>
                    )}
                  </div>

                  {(mode === 'log' || mode === 'income') && (
                    <div className="sheet-row sheet-row-stack">
                      <label className="sheet-row-label" htmlFor="entry-place">Place</label>
                      <div className="sheet-row-value">
                        <PlaceField
                          value={place}
                          onChange={(v) => { setPlace(v); if (formError === PLACE_REQUIRED && v?.name?.trim()) setFormError(''); }}
                          recent={placeChips}
                          required
                          missing={formError === PLACE_REQUIRED ? PLACE_REQUIRED : ''}
                        />
                      </div>
                    </div>
                  )}
                </div>

                {mode === 'transfer' && (
                  <>
                    <div className="sheet-group" role="group" aria-label={moveTarget === 'card' ? 'Card to pay' : 'Destination'}>
                      {moveTarget === 'card' ? (
                        <div className="sheet-row sheet-row-stack">
                          <span className="sheet-row-label">Card to pay</span>
                          <div className="sheet-row-value">
                            <AccountChips
                              label="Card to pay"
                              accountType="credit_card"
                              accountId={cardId}
                              onChange={({ accountId: newId }) => setCardId(newId)}
                              creditCards={creditCards}
                              currencySymbol={currencySymbol}
                              dataTestId="move-card-select"
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="sheet-row sheet-row-stack">
                          <span className="sheet-row-label move-to-label">
                            To
                            <button
                              type="button"
                              className="btn-subtle modal-conduit-swap-btn entry-btn-5"
                              onClick={handleInvertTransferAccounts}
                              title="Swap source and destination"
                            >
                              <span className="modal-conduit-swap-icon">⇅</span>
                              <span>Swap</span>
                            </button>
                          </span>
                          <div className="sheet-row-value">
                            <AccountChips
                              label="To"
                              dataTestId="move-to-chips"
                              accountType={destAccountType}
                              accountId={destAccountId}
                              onChange={({ accountType: newType, accountId: newId }) => {
                                setDestAccountType(newType);
                                setDestAccountId(newId);
                              }}
                              bankAccounts={bankAccounts.filter((b) => String(b._id || b.id) !== String(accountId))}
                              wallets={wallets.filter((w) => String(w._id || w.id) !== String(accountId))}
                              showBalance={false}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                    {moveTarget === 'card' && selectedCard && (
                      <div className="move-bill-chips">
                        {selectedCard.openBill?.remaining > 0 && (
                          <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(selectedCard.openBill.remaining / 100))}>
                            Bill {formatCurrency(selectedCard.openBill.remaining, currencySymbol)}
                          </button>
                        )}
                        {selectedCard.openBill?.minimumDue > 0 && (
                          <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(Math.min(selectedCard.openBill.minimumDue, selectedCard.openBill.remaining) / 100))}>
                            Minimum {formatCurrency(Math.min(selectedCard.openBill.minimumDue, selectedCard.openBill.remaining), currencySymbol)}
                          </button>
                        )}
                        {selectedCard.outstanding > 0 && (
                          <button type="button" className="quick-amt-chip" onClick={() => setAmount(String(selectedCard.outstanding / 100))}>
                            All owed {formatCurrency(selectedCard.outstanding, currencySymbol)}
                          </button>
                        )}
                      </div>
                    )}
                    {moveTarget === 'card' && (
                      <span className="field-hint">Paying a card moves money from your account to the card. It isn&rsquo;t counted as spending again.</span>
                    )}
                  </>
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
                  <div className="entry-more-section">
                    <button
                      type="button"
                      className="entry-more-toggle"
                      data-testid="spend-more-toggle"
                      aria-expanded={showMoreSpendOptions || isRefund || Boolean(matchedItemId)}
                      onClick={() => setShowMoreSpendOptions((v) => !v)}
                    >
                      <span>
                        {isRefund
                          ? (refundTarget ? `Refunding: ${refundTarget.name}` : 'Link to a past spend')
                          : matchedItemId
                            ? 'Linked to planned bill'
                            : 'More: Link to a planned bill'}
                      </span>
                      <ChevronRightIcon
                        size={14}
                        className={`entry-secondary-chevron ${(showMoreSpendOptions || isRefund || Boolean(matchedItemId)) ? 'is-open' : ''}`}
                      />
                    </button>

                    {(showMoreSpendOptions || isRefund || Boolean(matchedItemId)) && (
                      <div className="entry-more-body">
                        {isRefund && initialItem ? (
                          <p className="field-hint" data-testid="refund-link-readonly">
                            {refundTarget
                              ? <>Refund for <strong>{refundTarget.name}</strong> ({formatCurrency(refundTarget.paid, currencySymbol)}{refundTarget.date ? `, ${formatDisplayDate(refundTarget.date, false)}` : ''}).</>
                              : (initialItem.refundTargetTransactionId ? 'Linked to an earlier spend.' : 'Not linked to a spend.')}
                          </p>
                        ) : isRefund ? (
                          <SearchableItemPicker
                            items={refundPickerItems}
                            selectedId={refundTargetId}
                            onSelect={(id) => {
                              setRefundTargetId(id);
                              const target = refundTargets.find((t) => t._id === id);
                              if (!target) return;
                              if (!categoryTouched && SPEND_CATEGORIES.includes(target.category)) {
                                setTag(target.category);
                                setTagSuggested(false);
                              }
                              const pools = { bank: bankAccounts, wallet: wallets, credit_card: creditCards };
                              const found = Object.entries(pools).find(([, list]) => (list || []).some((a) => String(a._id || a.id) === String(target.accountId)));
                              if (found) {
                                setAccountType(found[0]);
                                setAccountId(target.accountId);
                              }
                              if (!description.trim()) setDescription(`Refund: ${target.name}`);
                            }}
                            currencySymbol={currencySymbol}
                            placeholder="Not linked to a spend"
                            noneLabel="Not linked"
                            noneSub="A credit not tied to one spend"
                            searchPlaceholder="Search your spends..."
                            emptyText="No spends match"
                            showDate
                            ariaLabel="Refund for"
                          />
                        ) : (
                          <SearchableItemPicker
                            items={eligiblePlannedItems}
                            selectedId={matchedItemId}
                            onSelect={handleSelectMatchedItem}
                            currencySymbol={currencySymbol}
                          />
                        )}

                        <span className={`field-hint ${isRefund ? 'is-positive' : ''}`} data-testid="link-hint">
                          {isRefund
                            ? (refundTarget
                                ? (Math.round(Math.abs(Number(amount) || 0) * 100) > refundTarget.remaining
                                    ? (refundTarget.remaining < refundTarget.paid
                                        ? `More than the ${formatCurrency(refundTarget.remaining, currencySymbol)} left to refund on ${refundTarget.name} (${formatCurrency(refundTarget.paid, currencySymbol)} paid).`
                                        : `More than the ${formatCurrency(refundTarget.paid, currencySymbol)} you paid for ${refundTarget.name}.`)
                                    : `Gives back money for ${refundTarget.name}: its net cost becomes ${formatCurrency(Math.max(0, refundTarget.remaining - Math.round(Math.abs(Number(amount) || 0) * 100)), currencySymbol)}.`)
                                : 'Adds this credit back to your spending money. Link the spend it refunds to keep its category right.')
                            : (matchedItemId
                                ? 'Fulfills and replaces the planned item to prevent double-counting.'
                                : 'Logs as unexpected spending, reducing your safe-to-spend allowance.')}
                        </span>
                      </div>
                    )}
                  </div>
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
                {!initialItem && (() => {
                  const minor = Math.round(Math.abs(Number(amount) || 0) * 100);
                  if (mode === 'log' && candidateMatch && !matchedItemId && !dismissedAssists.bill) {
                    return (
                      <div className="assist-banner" data-testid="assist-bill">
                        <SparklesIcon size={14} />
                        <span>
                          Paying <strong>{candidateMatch.name || candidateMatch.title}</strong>
                          {' '}({formatCurrency(Math.abs(candidateMatch.plannedAmount ?? candidateMatch.amount ?? 0), currencySymbol)})?
                        </span>
                        <div className="assist-actions">
                          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, bill: true }))}>No</button>
                          <button type="button" className="btn-primary" onClick={() => handleSelectMatchedItem(candidateMatch._id || candidateMatch.id)}>
                            Yes, settle it
                          </button>
                        </div>
                      </div>
                    );
                  }
                  const salary = mode === 'income' && !dismissedAssists.salary
                    ? detectDuplicateSalary({ description, amount: minor, month })
                    : null;
                  if (salary) {
                    return (
                      <div className="assist-banner tone-warn" data-testid="assist-salary">
                        <AlertTriangleIcon size={14} />
                        <span>
                          Your <strong>{formatCurrency(salary.amount, currencySymbol)}</strong> salary
                          {salary.date ? ` on ${formatDisplayDate(salary.date, false)}` : ''} is already in the plan. Logging it here counts it twice.
                        </span>
                        <div className="assist-actions">
                          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, salary: true }))}>
                            It's extra income
                          </button>
                          {onOpenSalarySchedule && (
                            <button type="button" className="btn-primary" onClick={() => { setConfirmDiscard(false); triggerExit(() => onOpenSalarySchedule()); }}>
                              Update salary instead
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  }
                  const flow = mode === 'income' || (mode === 'log' && isRefund) ? 'in' : 'out';
                  const hint = (mode === 'log' || mode === 'income') && !dismissedAssists.person
                    ? detectPersonHint({ description, flow, funds: personFunds })
                    : null;
                  if (hint) {
                    const who = hint.personName || 'someone';
                    const question = {
                      hold: `Is this ${who === 'someone' ? "someone's" : `${who}'s`} money to keep?`,
                      repaid: `Is ${who} paying back money you lent?`,
                      lend: `Lending this to ${who}?`,
                      return: `Giving back ${who === 'someone' ? "someone's" : `${who}'s`} money?`
                    }[hint.action];
                    return (
                      <div className="assist-banner" data-testid="assist-person">
                        <SparklesIcon size={14} />
                        <span>{question} It wouldn't count as {flow === 'in' ? 'income' : 'spending'}.</span>
                        <div className="assist-actions">
                          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, person: true }))}>No</button>
                          <button
                            type="button"
                            className="btn-primary"
                            onClick={() => {
                              setPersonPreset({ action: hint.action, fundId: hint.fund?.id || '', personName: hint.fund ? '' : hint.personName });
                              setMode('transfer');
                              setMoveTarget('person');
                            }}
                          >
                            Track as {hint.action === 'hold' || hint.action === 'return' ? 'held' : 'lent'}
                          </button>
                        </div>
                      </div>
                    );
                  }
                  return null;
                })()}

                {initialItem && (
                  <div className="edit-summary" data-testid="edit-summary">
                    <p className="edit-summary-text">
                      {editChanges.length === 0
                        ? 'No changes yet'
                        : <>Changing: {editChanges.map((c, i) => (
                            <span key={c.label} className="edit-change">
                              {i > 0 && ' · '}{c.label} <span className="edit-from">{c.from || '—'}</span> → <strong>{c.to || '—'}</strong>
                            </span>
                          ))}</>}
                    </p>
                    <div className="edit-summary-actions">
                      {onConvertEntry && (mode === 'log' || mode === 'income') && !confirmDelete && (
                        <button type="button" className="link-btn" aria-expanded={showConvert} onClick={() => setShowConvert((v) => !v)}>
                          Change type
                        </button>
                      )}
                      {onDeleteEntry && !confirmDelete && (
                        <button type="button" className="link-btn danger" onClick={() => setConfirmDelete(true)}>Delete</button>
                      )}
                    </div>
                  </div>
                )}

                {initialItem && showConvert && (
                  <div className="inline-confirm convert-menu" role="group" aria-label="Change type to" data-testid="convert-menu">
                    <span>Change this {mode === 'income' ? 'income' : 'spend'} to:</span>
                    <div className="inline-confirm-actions">
                      {[
                        ['log', 'Spend'],
                        ['income', 'Income'],
                        ['transfer', 'Move']
                      ].filter(([target]) => target !== mode).map(([target, label]) => (
                        <button
                          key={target}
                          type="button"
                          className="btn-subtle"
                          onClick={() => {
                            setShowConvert(false);
                            onConvertEntry(initialItem, target, {
                              amount: Math.round(Math.abs(Number(amount) || 0) * 100),
                              date,
                              note: description.trim(),
                              place,
                              accountId,
                              category: tag
                            });
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="field-hint">The {mode === 'income' ? 'income' : 'spend'} is replaced once the new entry is saved.</span>
                  </div>
                )}

                {initialItem && confirmDelete && (
                  <div className="inline-confirm" role="alertdialog" aria-label="Delete this entry?" data-testid="delete-confirm">
                    <span>Delete this {mode === 'transfer' ? 'transfer' : (mode === 'plan' ? 'planned bill' : (mode === 'income' ? 'income' : 'spend'))}? This can't be undone.</span>
                    <div className="inline-confirm-actions">
                      <button type="button" className="btn-subtle" onClick={() => setConfirmDelete(false)}>Keep</button>
                      <button
                        type="button"
                        className="btn-primary danger"
                        disabled={deleting}
                        onClick={async () => {
                          setDeleting(true);
                          setFormError('');
                          try {
                            await onDeleteEntry(initialItem);
                            triggerExit();
                          } catch (err) {
                            setFormError(err?.message || 'Could not delete. Please try again.');
                            setConfirmDelete(false);
                          } finally {
                            setDeleting(false);
                          }
                        }}
                      >
                        {deleting ? 'Deleting…' : 'Delete'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {((formError && formError !== PLACE_REQUIRED) || (fieldError && fieldError.id !== 'entry-amount') || (mode === 'transfer' && transferError)) && (
              <div className="form-error" role="alert">
                {(formError !== PLACE_REQUIRED && formError) || (fieldError?.id !== 'entry-amount' && fieldError?.text) || transferError}
              </div>
            )}

            {/* STICKY BOTTOM FOOTER: LIVE CONSEQUENCE + PRIMARY CTA */}
            <div className="entry-sticky-footer">
              {(() => {
                if (mode === 'plan') return null;
                const isTransfer = mode === 'transfer';
                const pools = { bank: bankAccounts, wallet: wallets, credit_card: creditCards };
                const acc = (pools[accountType] || []).find((a) => String(a._id || a.id) === String(accountId));
                const flow = mode === 'income' || (mode === 'log' && isRefund) ? 'in' : 'out';
                if (isTransfer && accountType === 'credit_card') return null;
                return (
                  <ConsequenceLine
                    account={acc}
                    accountType={accountType}
                    amount={Math.round(Math.abs(Number(amount) || 0) * 100)}
                    flow={flow}
                    simulation={simulation}
                    accountSimulations={accountSimulations}
                    currencySymbol={currencySymbol}
                  />
                );
              })()}

              <div className="modal-footer-row">
                {mode === 'plan' && !initialItem ? (
                  <button type="button" className="link-btn" onClick={() => handleSwitchMode('log')}>
                    Already paid? Log it as spend
                  </button>
                ) : mode === 'plan' ? (
                  <div
                    className="recurring-toggle-switch"
                    onClick={() => setIsPaid((prev) => !prev)}
                    title={isPaid ? 'Payment done - click to toggle pending' : 'Payment pending - click to mark done'}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setIsPaid((prev) => !prev);
                      }
                    }}
                  >
                    <div className={`recurring-toggle-track ${isPaid ? 'active' : ''}`}>
                      <div className="recurring-toggle-thumb" />
                    </div>
                    <span className={`recurring-toggle-label ${isPaid ? 'is-on' : ''}`}>
                      {isPaid ? 'Payment done' : 'Payment pending'}
                    </span>
                  </div>
                ) : canAddAnother ? (
                  <button
                    type="button"
                    className="btn-subtle entry-add-another"
                    onClick={submitAndAddAnother}
                    disabled={hasZeroAccounts || isSubmitting}
                    title="Ctrl + Enter (⌘ + Enter on Mac)"
                  >
                    <span>Add &amp; log another</span>
                    <kbd className="entry-kbd-hint" aria-hidden="true">
                      {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘↵' : 'Ctrl↵'}
                    </kbd>
                  </button>
                ) : (
                  <div />
                )}

                <button
                  type="submit"
                  className={`btn-primary entry-submit ${mode === 'log' && isRefund ? 'is-positive' : ''} ${floorBreach ? 'is-warn' : ''}`}
                  disabled={(mode !== 'transfer' && hasZeroAccounts) || isSubmitting}
                >
                  {sheetAction}
                </button>
              </div>
            </div>
          </form>
          )}

          {/* =========================================================================
              SECONDARY DECISION OVERLAYS & INTERCEPTIONS
             ========================================================================= */}


        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? modal : createPortal(modal, document.body);
}

export default UnifiedEntryModal;
