import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { moveMoneyFirstPrompt } from './utils/archiveAccount.js';
import { api, setUnauthorizedHandler } from './api.js';
import { simulate, formatCurrency, isFuturePeriod } from '@budget/engine';
import { MonthMenu } from './components/MonthMenu.jsx';
import { YouMenu } from './components/YouMenu.jsx';
import { BottomNav } from './components/BottomNav.jsx';
import { AppSidebar, NAV_TABS } from './components/AppSidebar.jsx';
import { PlanScreen } from './screens/PlanScreen.jsx';
import { TransactionsScreen } from './screens/TransactionsScreen.jsx';
import { GoalsScreen } from './screens/GoalsScreen.jsx';
import { AccountsScreen } from './screens/AccountsScreen.jsx';
import { AppToast } from './components/AppToast.jsx';
import { SettleSheet, needsPayDetails } from './components/SettleSheet.jsx';
import { CancelGoalSheet } from './components/CancelGoalSheet.jsx';
import { AuthScreen } from './components/AuthScreen.jsx';
import { takeGoogleReturn } from './utils/googleReturn.js';
import { ProfileSheet } from './components/ProfileSheet.jsx';
import { AccountSecuritySheet } from './components/AccountSecuritySheet.jsx';
import { ErrorBoundary } from './components/ErrorBoundary.jsx';
import { LoadErrorScreen, LoadErrorBanner } from './components/LoadError.jsx';
import { DashboardSkeleton } from './components/DashboardSkeleton.jsx';

import { AppIcon } from './components/AppIcon.jsx';
import { EyeIcon, ZapIcon, BanknoteIcon } from './components/Icons.jsx';
import { useThemeMode } from './hooks/useThemeMode.js';
import { useBackLayer } from './hooks/useBackLayer.js';
import { claimEntryDraft, clearEntryDraft, holdEntryDraft } from './utils/entryDraft.js';
import { useConfirm } from './components/ui/ConfirmDialog.jsx';
import {
  clearUserScopedStorage,
  readCachedSimulation,
  readCachedAccountSimulations,
  writeCachedSimulation,
  writeCachedAccountSimulations
} from './utils/userScope.js';
import { haptics } from './utils/haptics.js';
import { localTodayIso } from './utils/localDate.js';

// Code that the first screen does not need loads in its own chunk: the entry
// sheet, the other sheets, first-run setup and the assistant tab. Each is
// fetched while the browser is idle after start-up (prefetchDeferredChunks),
// so opening one later rarely waits on the network.
const HISTORY_PAGE = 300; // entries loaded at a time when there is no month

const deferredChunks = {
  AssistantScreen: () => import('./screens/AssistantScreen.jsx'),
  DetectedSheet: () => import('./components/DetectedSheet.jsx'),
  UnifiedEntryModal: () => import('./components/UnifiedEntryModal.jsx'),
  SalarySafelineModal: () => import('./components/SalarySafelineModal.jsx'),
  LogSalarySheet: () => import('./components/SalaryReminder.jsx'),
  TransferCalculationsModal: () => import('./components/TransferCalculationsModal.jsx'),
  MonthRolloverModal: () => import('./components/MonthRolloverModal.jsx'),
  OnboardingModal: () => import('./components/OnboardingModal.jsx'),
};
const lazyNamed = (name) => lazy(() => deferredChunks[name]().then((m) => ({ default: m[name] })));
const AssistantScreen = lazyNamed('AssistantScreen');
const DetectedSheet = lazyNamed('DetectedSheet');
const UnifiedEntryModal = lazyNamed('UnifiedEntryModal');
const SalarySafelineModal = lazyNamed('SalarySafelineModal');
const LogSalarySheet = lazyNamed('LogSalarySheet');
const TransferCalculationsModal = lazyNamed('TransferCalculationsModal');
const MonthRolloverModal = lazyNamed('MonthRolloverModal');
const OnboardingModal = lazyNamed('OnboardingModal');

let deferredChunksRequested = false;
function prefetchDeferredChunks() {
  if (deferredChunksRequested) return;
  deferredChunksRequested = true;
  const load = () => Object.values(deferredChunks).forEach((importChunk) => importChunk().catch(() => {}));
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(load, { timeout: 4000 });
  } else {
    setTimeout(load, 1500);
  }
}

/**
 * Renders a deferred sheet only once it has been opened, then keeps it mounted
 * so its closing animation and state behave as before.
 */
function OnceOpened({ open, children }) {
  const opened = useRef(false);
  if (open) opened.current = true;
  if (!opened.current) return null;
  return <Suspense fallback={null}>{children}</Suspense>;
}

export function resolveEntryModeFromItem(item) {
  if (!item) return 'log';
  if (item.holdingId && item.holdingRole && !item.refundTargetTransactionId) return 'invest';
  if (item.type === 'income' || item.direction === 'income' || Boolean(item.isIncome)) {
    return 'income';
  }
  if (item.origin === 'transfer' || Boolean(item.isTransfer)) {
    return 'transfer';
  }
  if (item.origin === 'spot' || ((!item.status || item.status === 'successful') && item.type !== 'one-time' && item.type !== 'recurring')) {
    return 'log';
  }
  return 'plan';
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export default function App() {
  const confirm = useConfirm();
  const { themeMode, cycleTheme, accentMode, setAccentMode } = useThemeMode();

  // Auth & Settings state
  const [user, setUser] = useState(null);
  const [settings, setSettings] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  // The session check got no answer: not the same as being signed out
  const [sessionError, setSessionError] = useState('');
  const [dataLoading, setDataLoading] = useState(false);

  // Month & Items state
  const [months, setMonths] = useState([]);
  const [currentMonth, setCurrentMonth] = useState(null);
  const currentMonthRef = useRef(null);
  currentMonthRef.current = currentMonth;
  const [items, setItems] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const historyLimitRef = useRef(HISTORY_PAGE);
  const [hasEarlier, setHasEarlier] = useState(false);
  const [irregularReport, setIrregularReport] = useState(null);
  const [goals, setGoals] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [wallets, setWallets] = useState([]);
  const [archivedAccounts, setArchivedAccounts] = useState([]); // only to name old entries
  // Shared by the sidebar's account list and the Plan account pills
  const [planAccountId, setPlanAccountId] = useState('all');
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  // How many active accounts the user has, in any month (null: not known yet)
  const [accountTotal, setAccountTotal] = useState(null);
  // The last load that failed: { message, retry }, shown with a Retry button
  const [loadError, setLoadError] = useState(null);
  // Numbers the month loads, so a slow older reply never replaces a newer one
  const monthLoadRef = useRef(0);
  const [transfers, setTransfers] = useState([]);
  // Credit cards with what is owed and the payability score, from the server simulation
  const [creditCards, setCreditCards] = useState([]);
  const [activeTab, showTab] = useState('plan');
  // Where each tab was scrolled to, and which side the next one slides in from
  const tabScrollRef = useRef({});
  const tabDirRef = useRef(0);
  const setTab = (tab) => {
    const place = (id) => NAV_TABS.findIndex((t) => t.id === id);
    tabScrollRef.current[activeTab] = window.scrollY;
    tabDirRef.current = Math.sign(place(tab) - place(activeTab));
    showTab(tab);
  };
  const shownTabRef = useRef(activeTab);
  useLayoutEffect(() => {
    if (shownTabRef.current === activeTab) return;
    shownTabRef.current = activeTab;
    document.documentElement.scrollTop = tabScrollRef.current[activeTab] ?? 0;
  }, [activeTab]);
  // Back returns to the tab you came from; each tab is remembered once
  const [pastTabs, setPastTabs] = useState([]);
  const setActiveTab = (tab) => {
    if (tab === activeTab) return;
    setPastTabs((past) => [...past.filter((t) => t !== tab && t !== activeTab), activeTab]);
    setTab(tab);
  };
  useBackLayer(pastTabs.length > 0, () => {
    setTab(pastTabs[pastTabs.length - 1]);
    setPastTabs(pastTabs.slice(0, -1));
    return pastTabs.length === 1; // more tabs to go back through: keep catching Back
  });


  // Modals state
  const [unifiedEntryOpen, setUnifiedEntryOpen] = useState(false);
  const [unifiedEntryMode, setUnifiedEntryMode] = useState('log'); // 'log' | 'plan'
  const [editingItem, setEditingItem] = useState(null);
  // Where the entry sheet starts, e.g. { sourceAccountId } from an account's Transfer button
  const [unifiedEntryPreset, setUnifiedEntryPreset] = useState(null);
  // Raised when a holding changed, so the balance sheet is read again
  const [wealthVersion, setWealthVersion] = useState(0);
  // "Saved ... Undo" confirmation after an entry is saved
  const [toast, setToast] = useState(null);
  // The planned payment whose details are open from Plan
  const [payDetailsTx, setPayDetailsTx] = useState(null);
  const payingIdsRef = useRef(new Set());
  // A cancelled plan that pays for a goal: waits for what happens to the goal
  const [cancelGoalTx, setCancelGoalTx] = useState(null);
  const cancellingIdsRef = useRef(new Set());
  const [autoOpenAddBank, setAutoOpenAddBank] = useState(false);
  const [isSalarySafelineOpen, setIsSalarySafelineOpen] = useState(false);
  const [logSalaryOpen, setLogSalaryOpen] = useState(false);
  const [accountSheet, setAccountSheet] = useState(null); // 'password' | 'email' | 'confirm'
  const [detectedOpen, setDetectedOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [migrationModalOpen, setMigrationModalOpen] = useState(false);
  const [rolloverModalOpen, setRolloverModalOpen] = useState(false);

  // Review mode & active cycle derivation
  const isReviewMode = useMemo(() => {
    if (!currentMonth) return false;
    // Requirement: The review should strictly only be applicable for previous months and not the active months.
    // If any active month is ongoing, it should not offer the read-only review.
    const now = new Date();
    const todayIso = localTodayIso(now);
    const isOngoingOrFuture = currentMonth.endDate
      ? currentMonth.endDate >= todayIso
      : (currentMonth.year > now.getFullYear() || (currentMonth.year === now.getFullYear() && currentMonth.month >= (now.getMonth() + 1)));

    if (isOngoingOrFuture) {
      return false;
    }

    return Boolean(currentMonth.isClosed);
  }, [currentMonth]);

  // The month picker's "Preview": over, whether or not it was closed
  const isPreview = useMemo(() => {
    if (!currentMonth || isReviewMode) return isReviewMode;
    const now = new Date();
    return currentMonth.endDate
      ? currentMonth.endDate < localTodayIso(now)
      : currentMonth.year * 12 + currentMonth.month < now.getFullYear() * 12 + now.getMonth() + 1;
  }, [currentMonth, isReviewMode]);

  const activePlanningMonth = useMemo(() => {
    const now = new Date();
    const todayIso = localTodayIso(now);
    const currentYear = now.getFullYear();
    const currentMonthNum = now.getMonth() + 1;

    return months.find((m) => {
      const isPast = m.endDate
        ? m.endDate < todayIso
        : (m.year < currentYear || (m.year === currentYear && m.month < currentMonthNum));
      // Next month whose salary already landed is the one new entries go to
      const isFuture = isFuturePeriod(m, todayIso) && !m.isSalaryCredited;
      return !isPast && !isFuture && !m.isClosed;
    }) || null;
  }, [months]);

  const nextMonthLabel = useMemo(() => {
    if (!currentMonth) return 'Next Month';
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    let nextM = Number(currentMonth.month) + 1;
    let nextY = Number(currentMonth.year);
    if (nextM > 12) {
      nextM = 1;
      nextY += 1;
    }
    return `${monthNames[nextM - 1]} ${nextY}`;
  }, [currentMonth]);

  const handleRolloverSubmit = async (carryBalance = true, rolloverUnpaid = true) => {
    if (!currentMonth) return;
    setDataLoading(true);
    try {
      const res = await api.rolloverMonth(currentMonth.year, currentMonth.month, carryBalance, rolloverUnpaid);
      const list = await api.getMonths();
      setMonths(list || []);
      const target = res?.month || res?.data?.month || (list && list.find((m) => !m.isClosed)) || list?.[0];
      if (target) {
        await loadMonthDetails(target.year, target.month);
        await loadGoals(target.year, target.month);
      }
      await loadAccounts();
      setRolloverModalOpen(false);
    } catch (err) {
      alert(err.message || 'Failed to roll over month');
      throw err;
    } finally {
      setDataLoading(false);
    }
  };

  // Migration state
  const [migrationEligible, setMigrationEligible] = useState(false);
  const [migrationStats, setMigrationStats] = useState(null);

  // Initial user session fetch
  const checkSession = () => {
    setAuthLoading(true);
    setSessionError('');
    return api.getMe()
      .then((res) => {
        setGoogleAvailable(Boolean((res.user || res).google?.available));
        if (res.user) {
          setUser(res.user);
          setSettings(res.settings);
        }
        return res.user;
      })
      .catch((err) => {
        if (err?.status !== 401) setSessionError(err?.message || 'Could not reach the server.');
      })
      .finally(() => setAuthLoading(false));
  };
  // Continue with Google (ADR 0107)
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [googleAsk, setGoogleAsk] = useState(null); // { email, ticket }: the password is needed to connect
  const finishGoogle = async (back) => {
    let result = null;
    let problem = '';
    try {
      result = await api.finishGoogle(back);
    } catch (err) {
      problem = err?.message || 'Google sign-in failed';
    }
    const ask = result?.needsPassword ? { email: result.email, ticket: result.ticket } : null;
    setGoogleAsk(ask);
    setSessionNotice(problem); // the sign-in screen reads it as it opens
    if (!(await checkSession())) return;
    setSessionNotice('');
    if (ask) setAccountSheet('google');
    else if (problem || result.connected) {
      setToast({ id: Date.now(), message: problem || 'Google connected', failed: Boolean(problem) });
    }
  };
  const openGoogle = async (start) => window.location.assign((await start()).url);

  useEffect(() => {
    const back = takeGoogleReturn();
    if (back) finishGoogle(back);
    else checkSession();
  }, []);

  // Back from Google's screens (/?gmail=connected or failed)
  useEffect(() => {
    if (!user) return;
    const result = new URLSearchParams(window.location.search).get('gmail');
    if (!result) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    const connected = result === 'connected';
    setToast({ id: Date.now(), message: connected ? 'Gmail connected' : 'Gmail was not connected', failed: !connected });
    setDetectedOpen(true);
  }, [user]);

  // A 401 already leads to the sign-in screen, so it is not reported here
  const reportLoadError = (what, err, retry) => {
    console.error(`Failed to load ${what}:`, err);
    if (err?.status === 401) return;
    setLoadError({ message: `Could not load ${what}. ${err?.message || ''}`.trim(), retry });
  };

  // Fetch months when user logs in
  const loadMonths = async (selectYear = null, selectMonth = null) => {
    setDataLoading(true);
    try {
      const list = await api.getMonths();
      setMonths(list);
      if (list.length > 0) {
        let target = null;
        if (selectYear && selectMonth) {
          target = list.find((m) => m.year === selectYear && m.month === selectMonth);
        }
        const now = new Date();
        const todayIso = localTodayIso(now);
        const currentYear = now.getFullYear();
        const currentMonthNum = now.getMonth() + 1;
        const isFutureCycle = (m) => {
          if (m.startDate && m.startDate > todayIso) return true;
          const y = Number(m.year), mo = Number(m.month);
          const namedLater = y > currentYear || (y === currentYear && mo > currentMonthNum);
          if (!namedLater || !m.startDate) return namedLater;
          const [sy, sm, sd] = m.startDate.split('-').map(Number);
          const mid = new Date(Date.UTC(sy, sm - 1, sd + 15));
          return !(mid.getUTCFullYear() === y && (mid.getUTCMonth() + 1) === mo);
        };
        const newestFirst = [...list].sort((a, b) => (Number(b.year) * 12 + Number(b.month)) - (Number(a.year) * 12 + Number(a.month)));

        // 1. Prefer next/active cycle whose salary has already been credited
        if (!target) {
          target = newestFirst.find((m) => !m.isClosed && m.isSalaryCredited && m.salaryCreditedDate && m.salaryCreditedDate <= todayIso && !isFutureCycle(m));
        }
        // 2. Prefer ongoing active cycle containing today (newest first, e.g. Nov 30-Dec 30 over Oct 31-Nov 30)
        if (!target) {
          target = newestFirst.find((m) => !m.isClosed && m.startDate && m.endDate && m.startDate <= todayIso && m.endDate >= todayIso && !isFutureCycle(m));
        }
        // 3. Next check current calendar month
        if (!target) {
          target = newestFirst.find((m) => !m.isClosed && m.year === currentYear && m.month === currentMonthNum);
        }
        // 4. Next prefer any active (unclosed) planning month that is not in future
        if (!target) {
          target = newestFirst.find((m) => !m.isClosed && !isFutureCycle(m));
        }
        // 5. Fallback to latest available non-future month
        if (!target) {
          target = newestFirst.find((m) => !isFutureCycle(m)) || newestFirst[0];
        }
        return await loadMonthDetails(target.year, target.month);
      } else {
        setCurrentMonth(null);
        setItems([]);
        await loadHistory();
        setLoadError(null);
      }
    } catch (err) {
      reportLoadError('your months', err, () => startLoad());
    } finally {
      setDataLoading(false);
    }
    return false;
  };

  // Without a month (variable income) the newest entries are listed, and the dashboard's
  // totals come from the server, so the whole history is never downloaded. Goals are checked
  // against today's money (ADR 0082), so they are read again with it.
  const loadHistory = async () => {
    const limit = historyLimitRef.current;
    const [list, report] = await Promise.all([api.getGlobalTransactions({ limit }), api.getIrregularReports(), loadGoals()]);
    setTransactions(list || []);
    setIrregularReport(report || null);
    setHasEarlier((list || []).filter((t) => t.status !== 'planned').length >= limit);
  };

  const loadEarlier = async () => {
    const before = historyLimitRef.current;
    historyLimitRef.current = Math.max(before, transactions.length) + HISTORY_PAGE;
    try {
      await loadHistory();
    } catch (err) {
      historyLimitRef.current = before;
      setToast({ id: Date.now(), message: `Could not load earlier entries. ${err?.message || ''}`.trim(), failed: true });
    }
  };

  // Without a year and month: the goals of a user who has no months
  const loadGoals = async (year, monthNum) => {
    try {
      const list = await api.getGoals(year, monthNum);
      setGoals(list);
    } catch (err) {
      reportLoadError('your goals', err, () => loadMonthDetails(year, monthNum));
    }
  };

  // Verdict reported by the Plan page for the scope being viewed (header mirrors it)
  // Filled from the user's own saved copy once we know who is signed in (utils/userScope.js)
  const [serverSimulation, setServerSimulation] = useState(null);
  const [serverAccountSimulations, setServerAccountSimulations] = useState({});

  // Who the loaded data and the saved simulation belong to. A different user on
  // this browser (or nobody) never sees the last user's saved copy.
  const userIdRef = useRef(null);
  const previousUserIdRef = useRef(null);
  useEffect(() => {
    const id = user?.id || null;
    userIdRef.current = id;
    if (previousUserIdRef.current && previousUserIdRef.current !== id) resetUserData();
    previousUserIdRef.current = id;
    setServerSimulation(id ? readCachedSimulation(id) : null);
    setServerAccountSimulations((id && readCachedAccountSimulations(id)) || {});
  }, [user?.id]);

  const loadMonthDetails = async (year, monthNum) => {
    const loadNumber = ++monthLoadRef.current;
    const isLatest = () => loadNumber === monthLoadRef.current;
    let goalsFailure = null;
    setDataLoading(true);
    try {
      // Parallelize month details and goals query to minimize network roundtrip latency
      const [res, goalsList] = await Promise.all([
        api.getMonthDetail(year, monthNum),
        api.getGoals(year, monthNum).catch((err) => {
          goalsFailure = err;
          return null;
        })
      ]);
      if (!isLatest()) return true; // another month was picked meanwhile

      setCurrentMonth(res.month);
      setItems(res.items);
      setTransactions(res.transactions || []);
      setTransfers(res.transfers || []);
      setCreditCards(Array.isArray(res.simulation?.cards) && res.simulation.cards.length > 0 ? res.simulation.cards : (res.creditCards || []));
      setBankAccounts(res.bankAccounts || []);
      setWallets(res.wallets || []);
      setArchivedAccounts(res.archivedAccounts || []);
      setAccountTotal(res.activeAccountCount ?? ((res.bankAccounts || []).length + (res.wallets || []).length));
      setAccountsLoaded(true);
      setGoals(goalsList || []);
      setLoadError(null);
      if (goalsFailure) reportLoadError('your goals', goalsFailure, () => loadMonthDetails(year, monthNum));

      if (res.simulation) {
        setServerSimulation(res.simulation);
        writeCachedSimulation(userIdRef.current, res.simulation);
      }
      if (res.accountSimulations) {
        setServerAccountSimulations(res.accountSimulations);
        writeCachedAccountSimulations(userIdRef.current, res.accountSimulations);
      }
      return true;
    } catch (err) {
      if (isLatest()) reportLoadError(`${MONTH_NAMES[monthNum - 1]} ${year}`, err, () => loadMonthDetails(year, monthNum));
      return false;
    } finally {
      if (isLatest()) setDataLoading(false);
    }
  };

  const loadAccounts = async () => {
    // An open month carries its accounts: fetching them here was thrown away
    if (currentMonthRef.current) {
      setAccountsLoaded(true);
      return;
    }
    try {
      const accountsRes = await api.getAllAccounts(true);
      if (!currentMonthRef.current) {
        if (accountsRes && (accountsRes.bankAccounts || accountsRes.wallets)) {
          setBankAccounts(accountsRes.bankAccounts || []);
          setWallets(accountsRes.wallets || []);
          setAccountTotal((accountsRes.bankAccounts || []).length + (accountsRes.wallets || []).length);
        } else if (Array.isArray(accountsRes)) {
          const active = accountsRes.filter((a) => !a.isArchived);
          setBankAccounts(active.filter((a) => a.type === 'bank'));
          setWallets(active.filter((a) => a.type === 'wallet'));
          setArchivedAccounts(accountsRes.filter((a) => a.isArchived));
          setAccountTotal(active.length);
        } else {
          const [banks, wals] = await Promise.all([
            api.getBankAccounts(),
            api.getWallets()
          ]);
          setBankAccounts(banks || []);
          setWallets(wals || []);
          setAccountTotal((banks || []).length + (wals || []).length);
        }
      }
      setAccountsLoaded(true);
    } catch (err) {
      // Not "no accounts": a failed load must never open first-run setup
      reportLoadError('your accounts', err, () => startLoad());
    }
  };

  const checkMigrationEligibility = async () => {
    try {
      const res = await api.getMigrationStatus();
      if (res && res.eligible) {
        setMigrationEligible(true);
        setMigrationStats(res.stats);
      } else {
        setMigrationEligible(false);
        setMigrationStats(null);
      }
    } catch (err) {
      console.error('Failed to check migration eligibility:', err);
    }
  };

  const handleMigrated = async (accountDetails) => {
    try {
      await api.migrateLegacyData(accountDetails);
      setMigrationEligible(false);
      setMigrationStats(null);
      const updatedAccounts = await api.getBankAccounts();
      setBankAccounts(updatedAccounts);
      if (currentMonth) {
        await loadMonthDetails(currentMonth.year, currentMonth.month);
      } else {
        await loadMonths();
      }
    } catch (err) {
      console.error('Failed to reload data post-migration:', err);
      alert(err.message || 'Failed to link account and migrate legacy data');
      throw err;
    }
  };

  // Everything the first screen needs; also what Retry runs after a failed start
  const startLoad = async () => {
    const startedFor = userIdRef.current;
    // Month detail already carries the bank accounts and wallets, so the
    // separate accounts call is only needed when no month could be loaded.
    const monthLoaded = await loadMonths();
    if (userIdRef.current !== startedFor) return; // signed out meanwhile
    if (!monthLoaded) await loadAccounts();
  };

  useEffect(() => {
    if (!user) return;
    startLoad();
    prefetchDeferredChunks();
  }, [user]);

  // An expired or revoked session (any 401 on a signed-in call) goes back to
  // the sign-in screen instead of leaving every load failing quietly.
  const [sessionNotice, setSessionNotice] = useState('');
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!userIdRef.current) return;
      holdEntryDraft(userIdRef.current);
      clearUserScopedStorage();
      userIdRef.current = null;
      setUser(null);
      resetUserData();
      setSessionNotice('Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Server-Authoritative simulation calculation with offline fallback
  const activeSimulation = useMemo(() => {
    if (serverSimulation) {
      return serverSimulation;
    }
    if (!currentMonth) return null;

    const now = new Date();
    const currentYearMonth = now.getFullYear() * 12 + now.getMonth() + 1;
    const viewingYearMonth = Number(currentMonth.year) * 12 + Number(currentMonth.month);

    const todayIso = localTodayIso(now);
    let currentDay = null;
    if (currentMonth.startDate && currentMonth.endDate) {
      // By the period's dates, as the server does: a salary cycle can be named after the next month
      if (currentMonth.startDate > todayIso) currentDay = 0;
      else if (currentMonth.endDate >= todayIso) currentDay = now.getDate();
    } else if (viewingYearMonth === currentYearMonth) {
      currentDay = now.getDate();
    } else if (viewingYearMonth < currentYearMonth) {
      currentDay = null;
    } else {
      currentDay = 0;
    }

    return simulate(
      {
        openingBalance: currentMonth.openingBalance,
        incomeAmount: currentMonth.incomeAmount,
        incomeCreditDay: currentMonth.incomeCreditDay,
        incomeCreditDate: currentMonth.incomeCreditDate,
        salaryBankAccountId: currentMonth.salaryBankAccountId,
        safetyFloor: currentMonth.safetyFloor,
        unplannedAllowance: currentMonth.unplannedAllowance || 0,
        currentDay,
        todayDate: todayIso,
        scale: 100,
        accounts: { bankAccounts, wallets },
        accountOpeningBalances: currentMonth.accountOpeningBalances || [],
        transfers
      },
      [], // Unified transactions is the sole source of truth
      { year: currentMonth.year, month: currentMonth.month, startDate: currentMonth.startDate, endDate: currentMonth.endDate, spendUntil: currentMonth.spendUntil, isWaiting: currentMonth.isWaiting },
      transactions,
      goals,
      transfers,
      [
        ...bankAccounts.map((b) => ({ ...b, type: 'bank' })),
        ...wallets.map((w) => ({ ...w, type: 'wallet' }))
      ]
    );
  }, [serverSimulation, currentMonth, items, transactions, goals, transfers, bankAccounts, wallets]);

  // Auth actions
  // A sheet left open when the login ended comes back only for the same person
  const reopenEntryFor = (id) => {
    if (claimEntryDraft(id)) return;
    setUnifiedEntryOpen(false);
    setEditingItem(null);
    setUnifiedEntryPreset(null);
  };

  const enterAccount = async (res) => {
    setSessionNotice('');
    reopenEntryFor(res.user?.id);
    setUser(res.user);
    const s = await api.getSettings();
    setSettings(s);
  };

  const handleLogin = async (email, password) => {
    setSessionNotice('');
    await enterAccount(await api.login(email, password));
  };

  const handleRegister = async (email, password) => {
    setSessionNotice('');
    const res = await api.register(email, password);
    if (!res.codeSent) await enterAccount(res);
    return res;
  };

  const handleConfirmRegister = async (details) => enterAccount(await api.confirmRegister(details));
  const handleResetPassword = async (details) => enterAccount(await api.resetPassword(details));

  const handleChangePassword = async (currentPassword, newPassword, code) => {
    const { user: changed } = await api.changePassword(currentPassword, newPassword, code);
    setUser((u) => ({ ...u, ...changed }));
    setToast({ id: Date.now(), message: code ? 'Password set' : 'Password changed' });
  };

  const handleLinkGoogle = async (password) => {
    const res = await api.linkGoogle(googleAsk.ticket, password);
    setGoogleAsk(null);
    if (!user) return enterAccount(res);
    // Another tab may have signed in as someone else meanwhile
    if (res.user.id !== user.id) return window.location.reload();
    setUser((u) => ({ ...u, ...res.user }));
    return setToast({ id: Date.now(), message: 'Google connected' });
  };

  const handleDisconnectGoogle = async () => {
    const { user: changed } = await api.disconnectGoogle();
    setUser((u) => ({ ...u, ...changed }));
    setToast({ id: Date.now(), message: 'Google disconnected' });
  };

  const handleOpenAccount = (kind) => {
    if (kind !== 'google' || user.google?.email) return setAccountSheet(kind);
    return openGoogle(api.connectGoogle).catch((err) => setToast({ id: Date.now(), message: err?.message || 'Could not open Google', failed: true }));
  };

  const handleConfirmEmail = async (code) => {
    const { user: changed } = await api.confirmEmailChange(code);
    setUser((u) => ({ ...u, ...changed }));
    setToast({ id: Date.now(), message: 'Email confirmed' });
  };

  // Clears everything loaded for the signed-in user (sign-out, or another user signing in)
  const resetUserData = () => {
    setSettings(null);
    setCurrentMonth(null);
    setMonths([]);
    setItems([]);
    setTransactions([]);
    setIrregularReport(null);
    setHasEarlier(false);
    historyLimitRef.current = HISTORY_PAGE;
    setBankAccounts([]);
    setWallets([]);
    setArchivedAccounts([]);
    setAccountsLoaded(false);
    setAccountTotal(null);
    setLoadError(null);
    monthLoadRef.current += 1; // replies still on their way belong to the last user
    setGoals([]);
    setTransfers([]);
    setCreditCards([]);
    setServerSimulation(null);
    setServerAccountSimulations({});
    setPlanAccountId('all');
    setMigrationEligible(false);
    setMigrationStats(null);
    setMigrationModalOpen(false);
    setDetectedOpen(false);
  };

  const leaveAccount = () => {
    // Nothing of this user's stays in memory or in this browser for the next one
    clearUserScopedStorage();
    clearEntryDraft();
    userIdRef.current = null;
    setUser(null);
    resetUserData();
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch (err) {
      // Only the server can clear the login cookie, so this browser is still signed in
      alert(!err?.status
        ? "You're still signed in: the server couldn't be reached. Check your connection and sign out again."
        : `You're still signed in: ${err.message || 'signing out failed'}. Please try again.`);
      return;
    }
    leaveAccount();
  };

  const handleLogoutEverywhere = async () => {
    if (!(await confirm({
      title: 'Sign out everywhere?',
      message: "Every phone and browser signed in to your account is signed out, including this one. You'll need to sign in again.",
      confirmLabel: 'Sign out everywhere',
      danger: true
    }))) return;
    try {
      await api.logoutEverywhere();
    } catch (err) {
      setToast({ id: Date.now(), message: err?.message || 'Could not sign out everywhere.', failed: true });
      return;
    }
    leaveAccount();
  };


  // Transaction entry actions
  // Reload what a saved (or undone) entry changes
  const refreshAfterEntry = async () => {
    if (currentMonth) {
      await Promise.all([loadMonthDetails(currentMonth.year, currentMonth.month), loadAccounts()]);
    } else {
      await Promise.all([loadHistory(), loadAccounts()]);
    }
  };

  const showSavedToast = (message, undo, onDetails) => {
    setToast({
      id: Date.now(),
      message,
      onDetails,
      onUndo: undo
        ? async () => {
            try {
              await undo();
              await refreshAfterEntry();
            } catch (err) {
              setToast({ id: Date.now(), message: err?.message || 'Could not undo.', failed: true });
            }
          }
        : null
    });
  };

  const entryMoney = (minor) => formatCurrency(Math.abs(Number(minor) || 0), currentMonth?.currencySymbol || settings?.currencySymbol || '₹');

  // What a new entry replaces ("Change type"), as the server takes it; undefined for a plain save
  const replacedEntry = () => {
    const replaced = unifiedEntryPreset?.replaces;
    if (!replaced) return undefined;
    const id = replaced.id || replaced._id;
    return replaced.origin === 'transfer' || replaced.isTransfer
      ? { transferId: replaced.transferId || id }
      : { transactionId: id };
  };

  // options.keepOpen: "Save & add another" keeps the entry sheet open
  const handleLogTransaction = async (txData, options = {}) => {
    const wasEditing = Boolean(editingItem);
    const replaces = wasEditing ? undefined : replacedEntry();
    let created;
    if (editingItem) {
      const editingId = editingItem.id || editingItem._id;
      created = await api.updateTransaction(editingId, txData);
      setTransactions((prev) => prev.map((t) => ((t.id || t._id) === editingId ? { ...t, ...created } : t)));
      setItems((prev) => prev.map((i) => ((i.id || i._id) === editingId ? { ...i, ...created } : i)));
    } else if (currentMonth) {
      created = await api.createTransaction(currentMonth.year, currentMonth.month, { ...txData, replaces });
      setTransactions((prev) => [...prev, created]);
    } else {
      created = await api.createGlobalTransaction({ ...txData, replaces });
      setTransactions((prev) => [...prev, created]);
    }

    if (txData.plannedItemId && currentMonth) {
      setItems((prev) => prev.map((i) => (i._id === txData.plannedItemId ? { ...i, isPaid: true } : i)));
    }

    if (replaces) setUnifiedEntryPreset(null);
    if (!options.keepOpen) {
      setUnifiedEntryOpen(false);
      setEditingItem(null);
    }
    await refreshAfterEntry();
    const createdId = created?.id || created?._id;
    if (replaces) {
      showSavedToast(`Changed to ${txData.isIncome ? 'income' : 'spend'}`);
    } else if (wasEditing) {
      showSavedToast('Changes saved');
    } else {
      const what = txData.isIncome ? 'Income' : (Number(txData.amount) < 0 ? 'Refund' : 'Spend');
      showSavedToast(
        `${what} saved: ${entryMoney(txData.amount)} · ${txData.title || txData.category || ''}`.trim(),
        createdId ? () => api.deleteTransaction(createdId) : null
      );
    }
    return created;
  };

  // An investment or asset was added, bought, sold or changed
  const handleHoldingSaved = async (_page, { action, amount, name, entryId } = {}) => {
    const wasEditing = Boolean(editingItem);
    setUnifiedEntryOpen(false);
    setEditingItem(null);
    setWealthVersion((n) => n + 1);
    if (action !== 'own') await refreshAfterEntry();
    const what = { buy: 'Bought', sell: 'Sold', payout: 'Paid by', own: 'Added' }[action];
    showSavedToast(
      wasEditing ? 'Changes saved' : `${what} ${name}: ${entryMoney(amount)}`,
      entryId ? async () => { await api.deleteTransaction(entryId); setWealthVersion((n) => n + 1); } : null
    );
  };

  // Held & Lent money changed: balances and Safe-to-Spend come from the server simulation
  const handleHeldLentChanged = async () => {
    if (!currentMonth) return;
    try {
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    } catch (err) {
      console.error('Failed to refresh after held/lent change:', err);
    }
  };

  const handleDeleteTransaction = async (id) => {
    if (!(await confirm({ title: 'Delete this transaction?', confirmLabel: 'Delete', danger: true }))) return;
    try {
      // Optimistically evict from both transactions and items states
      setTransactions((prev) => prev.filter((t) => (t.id || t._id) !== id && t.plannedItemId !== id && t.legacyItemId !== id));
      setItems((prev) => prev.filter((i) => (i.id || i._id) !== id));
      await api.deleteTransaction(id);
      haptics.confirm();
      if (currentMonth) {
        await Promise.all([
          loadMonthDetails(currentMonth.year, currentMonth.month),
          loadAccounts()
        ]);
      } else {
        await Promise.all([loadHistory(), loadAccounts()]);
      }
    } catch (err) {
      haptics.reject();
      alert(err.message || 'Failed to delete transaction');
      if (currentMonth) {
        await loadMonthDetails(currentMonth.year, currentMonth.month);
      }
    }
  };

  const handlePayTransaction = async (txId, payData) => {
    // payData.remainder is what is still owed: the server keeps it planned in the same step
    const res = await api.payTransaction(txId, payData || {});

    // Reload months to reflect any cycle advancement
    const list = await api.getMonths();
    setMonths(list || []);

    // Stay on the month being viewed, unless paying the salary opened a new cycle
    const targetMonth = res?.advancedMonth || res?.data?.advancedMonth || currentMonth;

    if (targetMonth) {
      await Promise.all([
        loadMonthDetails(targetMonth.year, targetMonth.month),
        loadAccounts()
      ]);
    } else {
      await Promise.all([loadHistory(), loadAccounts()]);
    }
    return res;
  };

  // One tap pays a plan on every screen, with Undo and Details in the message.
  // The tap has no form that could show a failure, so that is reported here too.
  const handleQuickPay = async (txId, payData) => {
    const plan = transactions.find((t) => String(t.id || t._id) === String(txId));
    if (needsPayDetails(plan)) {
      setPayDetailsTx(plan);
      return;
    }
    if (payingIdsRef.current.has(txId)) return;
    payingIdsRef.current.add(txId);
    try {
      const paid = await handlePayTransaction(txId, payData);
      showSavedToast(
        `Paid ${paid?.name || plan?.name || 'the bill'}`,
        paid?.transferId ? null : () => api.undoPayment(txId, plan?.accountId ? { accountId: plan.accountId } : {}),
        // Details asks what was really paid; confirming it replaces this payment
        paid?.id && !paid.transferId && plan ? () => { payUndoneRef.current = false; setPayDetailsTx({ ...plan, paidInOneTap: true }); } : undefined
      );
    } catch (err) {
      setToast({ id: Date.now(), message: `Not marked as paid. ${err?.message || 'Please try again.'}`, failed: true });
    } finally {
      payingIdsRef.current.delete(txId);
    }
  };

  const payUndoneRef = useRef(false);
  const handlePayDetails = async (txId, payData) => {
    if (payDetailsTx?.paidInOneTap && !payUndoneRef.current) {
      await api.undoPayment(txId, payDetailsTx.accountId ? { accountId: payDetailsTx.accountId } : {});
      payUndoneRef.current = true;
    }
    return handlePayTransaction(txId, payData);
  };

  // One tap cancels a plan on every screen, with Undo in the message. A plan that pays
  // for a goal first asks what happens to the goal.
  const cancelPlan = async (plan, cancelData = {}) => {
    const id = plan.id || plan._id;
    if (cancellingIdsRef.current.has(id)) return;
    cancellingIdsRef.current.add(id);
    const reloadGoals = () => (cancelData.goalAction && currentMonth ? loadGoals(currentMonth.year, currentMonth.month) : null);
    try {
      await api.cancelTransaction(id, cancelData);
      showSavedToast(`Cancelled ${plan.name || 'the plan'}`, async () => {
        await api.undoCancel(id);
        await reloadGoals();
      });
      await Promise.all([refreshAfterEntry(), reloadGoals()])
        .catch((err) => console.error('Failed to refresh after a cancelled plan:', err));
    } catch (err) {
      setToast({ id: Date.now(), message: `Not cancelled. ${err?.message || 'Please try again.'}`, failed: true });
    } finally {
      cancellingIdsRef.current.delete(id);
    }
  };

  const handleCancelTransaction = (plan) => {
    if (plan.goalId || plan.origin === 'goal') setCancelGoalTx(plan);
    else cancelPlan(plan);
  };

  // Item actions
  const handleSaveItem = async (itemData, options = {}) => {
    const wasEditing = Boolean(editingItem);
    const replaces = wasEditing ? undefined : replacedEntry();
    let result;
    if (editingItem) {
      const editingId = editingItem.id || editingItem._id;
      result = await api.updateTransaction(editingId, itemData);
      setTransactions((prev) => prev.map((t) => ((t.id || t._id) === editingId ? { ...t, ...result } : t)));
      setItems((prev) => prev.map((i) => ((i.id || i._id) === editingId ? { ...i, ...result } : i)));
      await loadAccounts();
    } else if (currentMonth) {
      result = await api.createItem(currentMonth.year, currentMonth.month, { ...itemData, replaces });
    } else {
      const txData = {
        ...itemData,
        status: 'planned'
      };
      result = await api.createGlobalTransaction({ ...txData, replaces });
      await loadHistory();
    }
    if (!options.keepOpen) {
      setUnifiedEntryOpen(false);
      setEditingItem(null);
    }
    if (currentMonth) {
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    }
    const resultId = result?.id || result?._id;
    if (replaces) {
      setUnifiedEntryPreset(null);
      showSavedToast('Changed to a plan');
    } else if (wasEditing) {
      showSavedToast('Changes saved');
    } else {
      showSavedToast(
        `Planned: ${entryMoney(itemData.amount)} · ${itemData.name || itemData.title || ''}`.trim(),
        resultId ? () => api.deleteItem(resultId) : null
      );
    }
    return result;
  };

  const handleTogglePaid = async (id, isPaid) => {
    try {
      await api.updateItem(id, { isPaid });
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    } catch (err) {
      alert(err.message || 'Failed to update payment status');
    }
  };

  // A goal with a date sets money aside, so Plan's figures change with it
  const reloadAfterGoal = () => (currentMonth ? loadMonthDetails(currentMonth.year, currentMonth.month) : loadGoals());

  const handleCreateGoal = async (data) => {
    try {
      await api.createGoal(currentMonth?.year, currentMonth?.month, data);
      await reloadAfterGoal();
    } catch (err) {
      alert(err.message || 'Failed to create goal');
    }
  };

  const handleScheduleGoal = async (goalId, scheduledDate) => {
    try {
      await api.scheduleGoal(goalId, scheduledDate ? { date: scheduledDate } : {});
      if (currentMonth) {
        await loadMonthDetails(currentMonth.year, currentMonth.month);
        await loadAccounts();
      } else {
        await loadHistory();
      }
    } catch (err) {
      alert(err.message || 'Failed to schedule goal');
      throw err;
    }
  };

  const handleDeferGoal = async (goalId) => {
    try {
      await api.deferGoal(goalId);
      await reloadAfterGoal();
    } catch (err) {
      alert(err.message || 'Failed to defer goal');
    }
  };

  const handleReactivateGoal = async (goalId) => {
    try {
      await api.reactivateGoal(goalId);
      await reloadAfterGoal();
    } catch (err) {
      alert(err.message || 'Failed to reactivate goal');
    }
  };

  // Edit a goal: name, price, priority, funding account. Throws so the form can show the error.
  const handleUpdateGoal = async (goalId, updates) => {
    await api.updateGoal(goalId, updates);
    await reloadAfterGoal();
    setToast({ id: Date.now(), message: 'Goal updated' });
  };

  const handleDeleteGoal = async (goalId) => {
    try {
      await api.deleteGoal(goalId);
      await reloadAfterGoal();
    } catch (err) {
      alert(err.message || 'Failed to delete goal');
    }
  };

  // Bank Account handlers
  const handleSaveBankAccount = async (data) => {
    let createdOrUpdated;
    if (data.id) {
      createdOrUpdated = await api.updateBankAccount(data.id, data);
    } else {
      createdOrUpdated = await api.createBankAccount(data);
    }
    await loadAccounts();
    if (currentMonth) {
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    }
    return createdOrUpdated;
  };

  // Archiving takes an account out of Plan and the totals, so the money in it is moved first.
  // Returns true when there is nothing left in the account.
  const checkEmptyToArchive = async (account) => {
    const prompt = moveMoneyFirstPrompt(account, entryMoney);
    if (!prompt) return true;
    const { canMove, ...dialog } = prompt;
    const agreed = await confirm(dialog);
    if (agreed && canMove) {
      handleOpenUnifiedEntry('transfer', { sourceAccountId: account.id || account._id, amount: Number(account.currentBalance) });
    }
    return false;
  };

  const handleArchiveBankAccount = async (id) => {
    if (!(await checkEmptyToArchive(bankAccounts.find((a) => String(a.id || a._id) === String(id))))) return;
    if (!(await confirm({ title: 'Archive this bank account?', message: 'Its past transactions are kept.', confirmLabel: 'Archive', danger: true }))) return;
    try {
      await api.deleteBankAccount(id);
      await loadAccounts();
      if (currentMonth) {
        await loadMonthDetails(currentMonth.year, currentMonth.month);
      }
    } catch (err) {
      alert(err.message || 'Failed to archive bank account');
    }
  };

  // Wallet handlers
  const handleSaveWallet = async (data) => {
    let createdOrUpdated;
    if (data.id) {
      createdOrUpdated = await api.updateWallet(data.id, data);
    } else {
      createdOrUpdated = await api.createWallet(data);
    }
    await loadAccounts();
    if (currentMonth) {
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    }
    return createdOrUpdated;
  };

  const handleArchiveWallet = async (id) => {
    if (!(await checkEmptyToArchive(wallets.find((a) => String(a.id || a._id) === String(id))))) return;
    if (!(await confirm({ title: 'Archive this wallet?', message: 'Its past transactions are kept.', confirmLabel: 'Archive', danger: true }))) return;
    try {
      await api.deleteWallet(id);
      await loadAccounts();
      if (currentMonth) {
        await loadMonthDetails(currentMonth.year, currentMonth.month);
      }
    } catch (err) {
      alert(err.message || 'Failed to archive wallet');
    }
  };

  // Transfer handlers
  const handleCreateTransfer = async (transferData) => {
    const wasEditing = Boolean(editingItem);
    const replaces = wasEditing ? undefined : replacedEntry();
    let res;
    if (editingItem) {
      const transferId = editingItem.transferId || editingItem.id || editingItem._id;
      res = await api.updateTransfer(transferId, {
        ...transferData,
        monthId: currentMonth?._id || currentMonth?.id
      });
      setEditingItem(null);
    } else {
      res = await api.createTransfer({
        ...transferData,
        replaces,
        monthId: currentMonth?._id || currentMonth?.id
      });
    }
    if (replaces) setUnifiedEntryPreset(null);
    setUnifiedEntryOpen(false);
    setEditingItem(null);
    await loadAccounts();
    if (currentMonth) {
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    }
    const transferId = res?.transfer?.id || res?.transfer?._id || res?.id || res?._id;
    if (replaces) {
      showSavedToast('Changed to a transfer');
    } else if (wasEditing) {
      showSavedToast('Changes saved');
    } else {
      showSavedToast(
        `Moved ${entryMoney(transferData.amount)}${transferData.note ? ` · ${transferData.note}` : ''}`,
        transferId ? () => api.deleteTransfer(transferId) : null
      );
    }
    return res;
  };

  // Delete from inside the edit form (the form asks to confirm inline, so no confirm sheet here)
  // Change an entry's type (spend <-> income <-> move): reopen the sheet on the new
  // tab with the same values. The server deletes the original in the same step as it saves
  // the new entry, so a dropped connection never loses it or keeps both.
  const handleConvertEntry = (item, targetMode, carry) => {
    setEditingItem(null);
    setUnifiedEntryPreset({ carry, replaces: item });
    setUnifiedEntryMode(targetMode);
  };

  const handleDeleteFromEditor = async (item) => {
    const isTransfer = item.origin === 'transfer' || Boolean(item.isTransfer);
    const id = isTransfer ? (item.transferId || item.id || item._id) : (item.id || item._id);
    if (isTransfer) await api.deleteTransfer(id);
    else await api.deleteTransaction(id);
    setUnifiedEntryOpen(false);
    setEditingItem(null);
    await refreshAfterEntry();
    setToast({ id: Date.now(), message: `Deleted ${item.title || item.name || (isTransfer ? 'transfer' : 'entry')}` });
  };

  // Held & Lent entries can't be edited in place (ADR 0069): delete, then open the
  // form with the same details so the corrected entry can be logged again.
  const HELD_LENT_ACTION_BY_ORIGIN = { held_in: 'hold', held_return: 'return', lent_out: 'lend', lent_repaid: 'repaid' };
  const handleRelogHeldLent = async (tx) => {
    await api.deleteTransaction(tx.id || tx._id);
    await refreshAfterEntry();
    handleOpenUnifiedEntry('held', {
      heldLent: {
        action: HELD_LENT_ACTION_BY_ORIGIN[tx.origin] || 'hold',
        fundId: tx.personFundId || '',
        amount: Math.abs(Number(tx.amount) || 0),
        date: tx.date,
        note: tx.note || '',
        accountId: tx.accountId || tx.bankAccountId || tx.walletId || ''
      }
    });
  };

  const handleDeleteTransfer = async (id) => {
    if (!(await confirm({ title: 'Delete this transfer?', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.deleteTransfer(id);
      haptics.confirm();
      await loadAccounts();
      await loadMonthDetails(currentMonth.year, currentMonth.month);
    } catch (err) {
      haptics.reject();
      alert(err.message || 'Failed to delete transfer');
    }
  };

  const handleOpenUnifiedEntry = (mode = 'log', preset = null) => {
    if (isReviewMode) return;
    setEditingItem(null);
    setUnifiedEntryPreset(preset);
    setUnifiedEntryMode(mode);
    setUnifiedEntryOpen(true);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'n' && e.key !== 'N') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      const tag = t?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
      if (unifiedEntryOpen || isReviewMode || !user) return;
      e.preventDefault();
      handleOpenUnifiedEntry('log');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const handleEditItem = (item) => {
    if (isReviewMode) return;
    setEditingItem(item);
    setUnifiedEntryPreset(null);
    const targetMode = resolveEntryModeFromItem(item);
    setUnifiedEntryMode(targetMode);
    setUnifiedEntryOpen(true);
  };

  const handleToggleAi = async (enabled) => {
    try {
      const updated = await api.updateSettings({ aiAssistantEnabled: enabled });
      setSettings(updated);
    } catch (err) {
      alert(err.message || 'Failed to toggle AI assistant');
    }
  };

  const handleSaveSalarySafeline = async ({ salaryBankAccountId, incomeAmount, salaryCreditedDate, isSalaryCredited, safetyFloor, isSafetyFloorChosen }) => {
    if (!currentMonth) return;
    try {
      const updates = {
        salaryBankAccountId,
        incomeAmount,
        salaryCreditedDate,
        incomeCreditDate: salaryCreditedDate,
        isSalaryCredited
      };
      if (safetyFloor !== undefined) {
        updates.safetyFloor = safetyFloor;
      }
      if (isSafetyFloorChosen) updates.isSafetyFloorChosen = true;
      const updated = await api.updateMonth(currentMonth.year, currentMonth.month, updates);

      // Reload months to see if a cycle advancement provisioned a new period
      const list = await api.getMonths();
      setMonths(list || []);

      const targetMonth = updated.advancedMonth || currentMonth;
      await loadMonthDetails(targetMonth.year, targetMonth.month);
      await loadAccounts();
    } catch (err) {
      alert(err.message || 'Failed to update salary details');
      throw err;
    }
  };


  // The next salary: the server ends this cycle and opens the one it pays for
  const handleLogSalary = async (period, salary) => {
    const res = await api.creditSalary(period.year, period.month, salary);
    const opened = res?.advancedMonth || period;
    await loadMonths(opened.year, opened.month);
    await loadAccounts();
  };

  // A salary for someone without months: the server opens the first one, from the last payday
  const handleSetUpSalary = async ({ amount, accountId, paidOn, loggedSalaryId }) => {
    await api.saveSalaryTemplate({
      amount,
      expectedCreditDay: Number(paidOn.slice(8)),
      receivingAccountId: accountId,
      periodType: 'salary_cycle',
      effectiveDate: paidOn,
      markCredited: true,
      // The answer to "is that this salary?": the entry, or null to add the salary too
      ...(loggedSalaryId !== undefined ? { loggedSalaryId } : {})
    });
    setSettings(await api.getSettings());
    await loadAccounts();
    await loadMonths();
  };

  const pendingSalaryTx = useMemo(() => {
    return transactions.find((t) => t.direction === 'income' && t.origin === 'salary' && t.status === 'planned');
  }, [transactions]);

  const handleConfirmSalary = async (tx) => {
    try {
      await handlePayTransaction(tx._id || tx.id, {
        amount: tx.amount,
        actualDate: localTodayIso(),
        destinationAccountId: tx.bankAccountId || tx.accountId
      });
    } catch (err) {
      setToast({ id: Date.now(), message: `Salary not confirmed. ${err?.message || 'Please try again.'}`, failed: true });
    }
  };

  // Not from the lists alone: an earlier month only lists the accounts it had
  const hasAccounts = accountTotal > 0 || bankAccounts.length > 0 || wallets.length > 0;

  // Only a user with no accounts can have legacy data to move (the server's
  // migration-status gate), so the check is skipped for everyone else.
  useEffect(() => {
    if (user && accountsLoaded && !hasAccounts) checkMigrationEligibility();
  }, [user, accountsLoaded, hasAccounts]);
  const showOnboarding = user && accountsLoaded && !hasAccounts;

  const isInitialApiWaiting = user && (!accountsLoaded || (dataLoading && !currentMonth && months.length > 0));

  if (authLoading) {
    return (
      <div className="app-splash-screen" role="status" aria-label="Loading application">
        <AppIcon size={48} />
        <div className="app-splash-loader-bar">
          <div className="app-splash-loader-progress" />
        </div>
        <span className="app-note">
          Opening Budget Planner
        </span>
      </div>
    );
  }

  if (!user && sessionError) {
    return (
      <LoadErrorScreen
        title="Can't reach the server"
        message={sessionError}
        onRetry={checkSession}
      />
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onLogin={handleLogin}
        onRegister={handleRegister}
        onConfirmRegister={handleConfirmRegister}
        onForgotPassword={api.forgotPassword}
        onResetPassword={handleResetPassword}
        onGoogle={googleAvailable ? () => openGoogle(api.startGoogle) : null}
        googleAsk={googleAsk}
        onLinkGoogle={handleLinkGoogle}
        notice={sessionNotice}
      />
    );
  }

  if (showOnboarding) {
    return (
      <div className="app-shell app-row">
        <Suspense fallback={null}>
          <OnboardingModal
            currencySymbol={settings?.currencySymbol || '₹'}
            onCompleted={async () => {
              await loadAccounts();
              const updatedSettings = await api.getSettings();
              setSettings(updatedSettings);
              await loadMonths();
            }}
          />
        </Suspense>
      </div>
    );
  }

  // Nothing to show yet and the load failed: say so, instead of an empty or wrong dashboard
  if (loadError && !currentMonth && !dataLoading) {
    return (
      <LoadErrorScreen
        title="Your data could not be loaded"
        message={loadError.message}
        onRetry={loadError.retry}
        onSignOut={handleLogout}
      />
    );
  }

  if (isInitialApiWaiting) {
    return (
      <div className="app-shell">
        <div className="top-activity-bar">
          <div className="top-activity-line" />
        </div>
        <div className="app-container">
          <DashboardSkeleton />
        </div>
      </div>
    );
  }

  // No top bar: the month picker sits in the Plan header, "You" on the dock and sidebar
  const monthMenu = (
    <MonthMenu
      months={months}
      currentMonth={currentMonth}
      onSelectMonth={(y, m) => loadMonthDetails(y, m)}
      isReviewMode={isPreview}
      onOpenRollover={() => (months.length === 0 ? setIsSalarySafelineOpen(true) : setRolloverModalOpen(true))}
      nextMonthLabel={nextMonthLabel}
    />
  );
  const youMenu = (
    <YouMenu
      user={user}
      currentMonth={currentMonth}
      canSetUpSalary={months.length === 0}
      onOpenSalarySafeline={() => setIsSalarySafelineOpen(true)}
      onLogout={handleLogout}
      onLogoutEverywhere={handleLogoutEverywhere}
      onOpenAccount={handleOpenAccount}
      onOpenDetected={() => setDetectedOpen(true)}
      onOpenProfile={() => setProfileOpen(true)}
      loadProfile={api.getProfile}
      themeMode={themeMode}
      onCycleTheme={cycleTheme}
      accentMode={accentMode}
      onChangeAccent={setAccentMode}
      onSelectTab={setActiveTab}
    />
  );

  return (
    <div className="app-shell">
      {dataLoading && (
        <>
          <div className="top-activity-bar">
            <div className="top-activity-line" />
          </div>
          <div className="top-activity-pill" role="status" aria-live="polite">
            <span className="top-activity-dot" aria-hidden="true" />
            <span>{currentMonth ? 'Updating…' : 'Loading…'}</span>
          </div>
        </>
      )}
      <AppSidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        accounts={[...bankAccounts, ...wallets]}
        simulation={activeSimulation}
        month={currentMonth}
        selectedAccountId={planAccountId}
        onSelectAccount={setPlanAccountId}
        onNew={isReviewMode ? null : () => handleOpenUnifiedEntry('log')}
        youMenu={youMenu}
      />

      <div className="app-container app-box">
        {/* Continuous Tracking: Read-Only Period Review Banner */}
        {isReviewMode && (
          <div className="review-mode-banner">
            <div className="review-mode-banner-content">
              <span className="review-mode-icon"><EyeIcon size={16} /></span>
              <div className="review-mode-text">
                <div className="review-mode-title">
                  Previewing {currentMonth ? `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][currentMonth.month - 1]} ${currentMonth.year}` : 'Archive'}
                </div>
              </div>
            </div>
            {activePlanningMonth ? (
              <button
                type="button"
                className="review-mode-return-btn"
                data-testid="review-mode-return-btn"
                onClick={() => loadMonthDetails(activePlanningMonth.year, activePlanningMonth.month)}
              >
                Return to Current Month →
              </button>
            ) : (
              <button
                type="button"
                className="review-mode-start-next-btn"
                data-testid="banner-start-next-month-btn"
                onClick={() => setRolloverModalOpen(true)}
              >
                <ZapIcon size={13} /> Start {nextMonthLabel || 'Next Month'} →
              </button>
            )}
          </div>
        )}

        {pendingSalaryTx && (
          <div
            className="salary-scheduled-banner app-row-2"
          >
            <div className="app-row-3">
              <BanknoteIcon size={20} style={{ flexShrink: 0, color: 'var(--good-ink)' }} />
              <div className="app-box-2">
                <div className="app-text">
                  Salary Deposit Scheduled: {pendingSalaryTx.title} ({currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}{pendingSalaryTx.amount})
                </div>
                <div className="app-note-2">
                  Expected credit on {pendingSalaryTx.date}. Confirm deposit once received.
                </div>
              </div>
            </div>
            <div className="salary-scheduled-banner-actions app-row-4">
              <button
                type="button"
                onClick={() => handleConfirmSalary(pendingSalaryTx)}
                className="btn btn-primary app-btn"
              >
                Confirm Deposit
              </button>
            </div>
          </div>
        )}

      {loadError && (
        <LoadErrorBanner message={loadError.message} onRetry={loadError.retry} onDismiss={() => setLoadError(null)} />
      )}

      <main className="app-box-3" style={{ '--tab-dir': tabDirRef.current }}>
        <ErrorBoundary title="Screen rendering error">
          {activeTab === 'plan' && (
            (dataLoading && !currentMonth) ? (
              <DashboardSkeleton />
            ) : (
              <PlanScreen
                month={currentMonth}
                items={items}
                transactions={transactions}
                settings={settings}
                simulation={activeSimulation}
                accountSimulations={serverAccountSimulations}
                bankAccounts={bankAccounts}
                wallets={wallets}
                archivedAccounts={archivedAccounts}
                selectedAccountId={planAccountId}
                onSelectAccount={setPlanAccountId}
                monthMenu={monthMenu}
                migrationEligible={migrationEligible}
                isReviewMode={isReviewMode}
                isPreview={isPreview}
                onOpenWealth={() => setActiveTab('goals')}
                onOpenMigration={() => setMigrationModalOpen(true)}
                onOpenUnifiedEntry={handleOpenUnifiedEntry}
                irregularReport={currentMonth ? null : irregularReport}
                onTogglePaid={handleTogglePaid}
                onOpenSalarySafeline={() => setIsSalarySafelineOpen(true)}
                onLogSalary={() => setLogSalaryOpen(true)}
                onPayTransaction={handleQuickPay}
                onEditTransaction={handleEditItem}
                onCancelTransaction={handleCancelTransaction}
                onCardChanged={handleHeldLentChanged}
              />
            )
          )}

          {activeTab === 'transactions' && (
            <TransactionsScreen
              transactions={transactions}
              currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
              bankAccounts={bankAccounts}
              wallets={wallets}
              archivedAccounts={archivedAccounts}
              isReviewMode={isReviewMode}
              onLoadEarlier={!currentMonth && hasEarlier ? loadEarlier : undefined}
              onEditTransaction={handleEditItem}
              onPayTransaction={handlePayTransaction}
              onQuickPay={handleQuickPay}
              onCancelTransaction={handleCancelTransaction}
              onDeleteTransaction={handleDeleteTransaction}
              onHeldLentChanged={handleHeldLentChanged}
              onRelogHeldLent={handleRelogHeldLent}
              creditCards={creditCards}
              simulation={activeSimulation}
              month={currentMonth}
            />
          )}

          {activeTab === 'goals' && (
            <GoalsScreen
              month={currentMonth}
              goals={goals}
              simulation={activeSimulation}
              onOpenPlan={() => setActiveTab('plan')}
              onOpenAccounts={() => setActiveTab('accounts')}
              onOpenEntry={(mode, preset, item) => (item ? handleEditItem(item) : handleOpenUnifiedEntry(mode, preset))}
              wealthVersion={wealthVersion}
              bankAccounts={bankAccounts}
              wallets={wallets}
              isReviewMode={isReviewMode}
              isPreview={isPreview}
              onCreateGoal={handleCreateGoal}
              onConvertGoalToItem={handleScheduleGoal}
              onScheduleGoal={handleScheduleGoal}
              onDeferGoal={handleDeferGoal}
              onReactivateGoal={handleReactivateGoal}
              onDeleteGoal={handleDeleteGoal}
              onUpdateGoal={handleUpdateGoal}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountsScreen
              bankAccounts={bankAccounts}
              transactions={transactions}
              wallets={wallets}
              transfers={transfers}
              simulation={activeSimulation}
              accountSimulations={serverAccountSimulations}
              currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
              isReviewMode={isReviewMode}
              onSaveBankAccount={handleSaveBankAccount}
              onSaveWallet={handleSaveWallet}
              onArchiveBankAccount={handleArchiveBankAccount}
              onArchiveWallet={handleArchiveWallet}
              onOpenUnifiedEntry={handleOpenUnifiedEntry}
              onDeleteTransfer={handleDeleteTransfer}
              month={currentMonth}
              initialOpenBankModal={autoOpenAddBank}
              onResetBankModalTrigger={() => setAutoOpenAddBank(false)}
              onHeldLentChanged={handleHeldLentChanged}
              creditCards={creditCards}
            />
          )}

          {activeTab === 'assistant' && (
            <Suspense fallback={<DashboardSkeleton />}>
              <AssistantScreen
                settings={settings}
                onBack={() => setActiveTab('plan')}
                onToggleAi={handleToggleAi}
                simulation={activeSimulation}
                month={currentMonth}
                onSaveParsedItem={handleSaveItem}
                currencySymbol={currentMonth?.currencySymbol || '₹'}
              />
            </Suspense>
          )}
        </ErrorBoundary>
      </main>
      </div>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenUnifiedEntry={handleOpenUnifiedEntry}
        isReviewMode={isReviewMode}
        hasActivePlanningMonth={Boolean(activePlanningMonth)}
        onOpenRollover={() => setRolloverModalOpen(true)}
        nextMonthLabel={nextMonthLabel}
        youMenu={youMenu}
      />

      {/* Unified Entry Modal: Single Component & Button for Logging & Planning */}
      <OnceOpened open={unifiedEntryOpen}>
        <UnifiedEntryModal
          isOpen={unifiedEntryOpen}
          initialMode={unifiedEntryMode}
          initialItem={editingItem}
          initialPreset={unifiedEntryPreset}
          onDeleteEntry={handleDeleteFromEditor}
          onConvertEntry={handleConvertEntry}
          onOpenSalarySchedule={() => {
            setUnifiedEntryOpen(false);
            setIsSalarySafelineOpen(true);
          }}
          onSettleTransaction={handlePayTransaction}
          plannedItems={items}
          transactions={transactions}
          bankAccounts={bankAccounts}
          wallets={wallets}
          currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
          month={currentMonth}
          simulation={activeSimulation}
          accountSimulations={serverAccountSimulations}
          onClose={() => {
            setUnifiedEntryOpen(false);
        setEditingItem(null);
            setEditingItem(null);
          }}
          onLogTransaction={handleLogTransaction}
          onSaveItem={handleSaveItem}
          onCreateTransfer={handleCreateTransfer}
          onHeldLentSaved={handleHeldLentChanged}
          onHoldingSaved={handleHoldingSaved}
          creditCards={creditCards}
          onOpenAddBank={() => {
            setActiveTab('accounts');
            setAutoOpenAddBank(true);
          }}
        />
      </OnceOpened>

      <SettleSheet
        bill={payDetailsTx}
        onClose={() => setPayDetailsTx(null)}
        onPay={handlePayDetails}
        bankAccounts={bankAccounts}
        wallets={wallets}
        creditCards={creditCards}
        currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
        simulation={activeSimulation}
      />
      <CancelGoalSheet
        plan={cancelGoalTx}
        onClose={() => setCancelGoalTx(null)}
        onCancelPlan={(goalAction) => {
          setCancelGoalTx(null);
          cancelPlan(cancelGoalTx, { goalAction });
        }}
      />
      <AppToast toast={toast} onDismiss={() => setToast(null)} />

      <ProfileSheet
        isOpen={profileOpen}
        onClose={() => setProfileOpen(false)}
        currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
      />

      {/* Salary & Safeline Linking Modal */}
      <AccountSecuritySheet
        kind={accountSheet}
        user={user}
        googleAsk={googleAsk}
        onClose={() => { setAccountSheet(null); setGoogleAsk(null); }}
        onSendPasswordCode={() => api.forgotPassword(user.email)}
        onLinkGoogle={handleLinkGoogle}
        onDisconnectGoogle={handleDisconnectGoogle}
        onChangePassword={handleChangePassword}
        onRequestEmail={api.requestEmailChange}
        onConfirmEmail={handleConfirmEmail}
      />

      <OnceOpened open={detectedOpen}>
        <DetectedSheet
          isOpen={detectedOpen}
          onClose={() => setDetectedOpen(false)}
          bankAccounts={bankAccounts}
          wallets={wallets}
          creditCards={creditCards}
          transactions={transactions}
          onNotice={(message) => setToast({ id: Date.now(), message })}
          onLogged={() => (currentMonth ? loadMonthDetails(currentMonth.year, currentMonth.month) : loadMonths())}
        />
      </OnceOpened>

      <OnceOpened open={isSalarySafelineOpen}>
        <SalarySafelineModal
          isOpen={isSalarySafelineOpen}
          wallets={wallets}
          onSetUp={months.length === 0 ? handleSetUpSalary : null}
          onClose={() => setIsSalarySafelineOpen(false)}
          month={currentMonth}
          bankAccounts={bankAccounts}
          currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
          onSave={handleSaveSalarySafeline}
          loadSalaryWindow={api.getSalaryWindow}
        />
      </OnceOpened>

      <OnceOpened open={logSalaryOpen}>
        <LogSalarySheet
          isOpen={logSalaryOpen}
          onClose={() => setLogSalaryOpen(false)}
          bankAccounts={bankAccounts}
          currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
          loadSalaryWindow={api.getSalaryWindow}
          onLog={handleLogSalary}
        />
      </OnceOpened>

      {/* Single Unified Migration Modal: Transfer Calculations */}
      <OnceOpened open={migrationModalOpen}>
        <TransferCalculationsModal
          isOpen={migrationModalOpen}
          onClose={() => setMigrationModalOpen(false)}
          migrationStats={migrationStats}
          month={currentMonth}
          items={items}
          bankAccounts={bankAccounts}
          currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
          onMigrate={handleMigrated}
        />
      </OnceOpened>
      {/* Month Rollover & Cycle Advancement Modal */}
      <OnceOpened open={rolloverModalOpen}>
        <MonthRolloverModal
          isOpen={rolloverModalOpen}
          month={currentMonth}
          bankAccounts={bankAccounts}
          wallets={wallets}
          currencySymbol={currentMonth?.currencySymbol || settings?.currencySymbol || '₹'}
          onClose={() => setRolloverModalOpen(false)}
          onConfirmRollover={handleRolloverSubmit}
        />
      </OnceOpened>
    </div>
  );
}
