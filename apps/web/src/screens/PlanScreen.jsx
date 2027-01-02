import React, { useState, useMemo, useRef, useEffect } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { playEntrance } from '../components/entranceMotion.js';
import { formatCurrency, formatCurrencyWhole, calculateIrregularMetrics, getHeadroom, getUpcomingOutflows, summarizeLowPoints, splitPaidAndPlanned, getMonthVerdict } from '@budget/engine';
import { isCurrentCalendarMonth as isActiveCycleMonth } from '../utils/liveBalance.js';
import {
  IrregularHeroCards,
  QuarterlyBreakdownTable
} from '../components/SummaryCards.jsx';
import { MonthHealthHero } from '../components/MonthHealthHero.jsx';
import { AllowancePaceMeter } from '../components/AllowancePaceMeter.jsx';
import { UpcomingOutflows } from '../components/UpcomingOutflows.jsx';
import { RunwayGauge } from '../components/RunwayGauge.jsx';
import { BreakdownSheet } from '../components/breakdown/BreakdownSheet.jsx';
import { TimelineList } from '../components/TimelineList.jsx';
import { CardBills } from '../components/CardPlan.jsx';
import { PlanCardSummary, cardHeadroom, isCardEvent } from '../components/PlanCards.jsx';
import { BuildingLibraryIcon, CreditCardIcon, WalletIcon, ArrowRightLeftIcon, EyeIcon } from '../components/Icons.jsx';
import { AccountPills } from '../components/AccountPills.jsx';
import { PlanPreview } from '../components/MonthPreview.jsx';
import { SalaryReminder } from '../components/SalaryReminder.jsx';
import { ScreenHeader } from '../components/ScreenHeader.jsx';
import { ErrorBoundary } from '../components/ErrorBoundary.jsx';
import { liveBalance } from '../utils/liveBalance.js';
import { CashAllocationBar } from '../components/CashAllocationBar.jsx';
import { localTodayIso, pad2 } from '../utils/localDate.js';

gsap.registerPlugin(useGSAP);

export function PlanScreen({
  month,
  items,
  transactions = [],
  // Without a month: the server's totals over the whole history (transactions holds only the newest)
  irregularReport = null,
  simulation,
  accountSimulations = {},
  bankAccounts = [],
  wallets = [],
  archivedAccounts = [],
  settings = null,
  migrationEligible = false,
  isReviewMode = false,
  // The month is over: it shows what happened instead of what is safe to spend
  isPreview = isReviewMode,
  onOpenWealth = null,
  onOpenMigration = null,
  onOpenUnifiedEntry,
  onOpenSalarySafeline,
  onLogSalary,
  onTogglePaid = null,
  onPayTransaction = null,
  onEditTransaction = null,
  onCancelTransaction = null,
  onVerdictChange = null,
  onCardChanged = null,
  selectedAccountId: controlledAccountId,
  onSelectAccount,
  monthMenu = null
}) {
  const containerRef = useRef(null);
  const [localAccountId, setLocalAccountId] = useState('all');
  // App controls it so the sidebar's account list and these pills agree
  const selectedAccountId = controlledAccountId ?? localAccountId;
  const setSelectedAccountId = onSelectAccount ?? setLocalAccountId;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const openDetails = () => setDetailsOpen(true);
  const [timeframe, setTimeframe] = useState('trailing12m'); // 'trailing12m' | 'ytd' | 'quarterly'
  const [viewSubmode, setViewSubmode] = useState('monthly'); // 'monthly' | 'irregular'

  const currencySymbol = month?.currencySymbol || settings?.currencySymbol || '₹';

  // Compute irregular income & runway metrics client-side deterministically
  const irregularMetrics = useMemo(() => {
    if (irregularReport) return irregularReport;
    return calculateIrregularMetrics({
      transactions,
      accounts: [...bankAccounts, ...wallets]
    });
  }, [irregularReport, transactions, bankAccounts, wallets]);

  const isIrregularDashboard = !month || settings?.incomeMode === 'irregular' || viewSubmode === 'irregular';

  // Selected account metadata with string and altId normalization
  const normSelectedId = String(selectedAccountId || '');
  const selectedBank = useMemo(() => {
    if (!normSelectedId || normSelectedId === 'all') return null;
    return bankAccounts.find((b) => {
      const bid = String(b._id || b.id || '');
      const bAlt = String(b.altId || '');
      return bid === normSelectedId || (bAlt && bAlt === normSelectedId);
    });
  }, [bankAccounts, normSelectedId]);

  const selectedWallet = useMemo(() => {
    if (!normSelectedId || normSelectedId === 'all') return null;
    return wallets.find((w) => {
      const wid = String(w._id || w.id || '');
      const wAlt = String(w.altId || '');
      return wid === normSelectedId || (wAlt && wAlt === normSelectedId);
    });
  }, [wallets, normSelectedId]);

  const selectedAccount = selectedBank || selectedWallet;
  const isFilteringAccount = selectedAccountId !== 'all' && Boolean(selectedAccount);

  // A card holds no cash, so it has no safe to spend of its own: its view shows what it owes
  const cards = simulation?.cards || [];
  const selectedCard = cards.find((c) => String(c.id) === normSelectedId) || null;

  const activeSim = useMemo(() => {
    if (isFilteringAccount && accountSimulations?.[selectedAccountId]) {
      return accountSimulations[selectedAccountId];
    }
    return simulation || {};
  }, [isFilteringAccount, accountSimulations, selectedAccountId, simulation]);

  // Root simulation events are the canonical source for all timeline events
  const allSimulationEvents = simulation?.events || [];

  const {
    events: simEvents = [],
    dailyBalances = [],
    todayBalance,
    lowestBalance = 0,
    lowestDate = '',
    daysLeft = 1,
    safeToSpendPerDay = 0
  } = activeSim || {};

  const now = new Date();
  const isCurrentCalendarMonth = isActiveCycleMonth(month, now);
  // The engine counts a salary cycle from its first day, so take today's day from it
  const currentDay = typeof simulation?.currentDay === 'number'
    ? (simulation.currentDay >= 1 ? simulation.currentDay : null)
    : (isCurrentCalendarMonth ? now.getDate() : null);

  // Filtered daily balances curve
  const activeDailyBalances = useMemo(() => {
    if (!isFilteringAccount) return dailyBalances;
    const acctCurve = [selectedAccountId, selectedAccount?._id, selectedAccount?.id]
      .map((id) => (id ? accountSimulations?.[id]?.dailyBalances : null))
      .find((curve) => curve?.length);
    if (acctCurve) return acctCurve;

    // Isolated account curve fallback: when no transactions are recorded for this account,
    // draw an accurate flat curve at its opening balance instead of falling back to global daily balances
    const acctOpening =
      (selectedAccount?.openingBalance !== undefined ? Number(selectedAccount.openingBalance) : 0);

    const totalDays = dailyBalances?.length || 30;
    return Array.from({ length: totalDays }, (_, i) => {
      const d = i + 1;
      const ref = dailyBalances?.[i];
      const dateStr = ref?.date || `${month?.year || now.getFullYear()}-${pad2(month?.month || (now.getMonth() + 1))}-${pad2(d)}`;
      return {
        day: d,
        date: dateStr,
        balance: acctOpening
      };
    });
  }, [isFilteringAccount, simulation, selectedAccountId, selectedAccount, dailyBalances, month]);

  // Filtered events
  const activeEvents = useMemo(() => {
    if (selectedCard) return allSimulationEvents.filter((ev) => isCardEvent(ev, selectedCard.id));
    if (!isFilteringAccount) return allSimulationEvents.length ? allSimulationEvents : simEvents;

    const designatedSalaryBankId = String(
      month?.salaryBankAccountId?._id ||
      month?.salaryBankAccountId?.id ||
      month?.salaryBankAccountId ||
      ''
    );
    const isDesignatedSalaryBank = Boolean(designatedSalaryBankId && designatedSalaryBankId === normSelectedId);
    const isSoleBank = bankAccounts.length === 1 && selectedBank;

    const alt1 = String(selectedAccount?._id || '');
    const alt2 = String(selectedAccount?.id || '');
    const alt3 = String(selectedAccount?.altId || '');

    const matchesAccount = (rawId) => {
      if (!rawId) return false;
      const idStr = String(rawId);
      return idStr === normSelectedId ||
        (alt1 && idStr === alt1) ||
        (alt2 && idStr === alt2) ||
        (alt3 && idStr === alt3);
    };

    const filteredEvents = allSimulationEvents.filter((ev) => {
      const sBankId = ev.sourceBankAccountId ? String(ev.sourceBankAccountId._id || ev.sourceBankAccountId.id || ev.sourceBankAccountId) : null;
      const sWalletId = ev.sourceWalletId ? String(ev.sourceWalletId._id || ev.sourceWalletId.id || ev.sourceWalletId) : null;
      const dBankId = ev.destinationBankAccountId ? String(ev.destinationBankAccountId._id || ev.destinationBankAccountId.id || ev.destinationBankAccountId) : null;
      const dWalletId = ev.destinationWalletId ? String(ev.destinationWalletId._id || ev.destinationWalletId.id || ev.destinationWalletId) : null;
      const bId = ev.bankAccountId ? String(ev.bankAccountId._id || ev.bankAccountId.id || ev.bankAccountId) : null;
      const wId = ev.walletId ? String(ev.walletId._id || ev.walletId.id || ev.walletId) : null;
      const aId = ev.accountId ? String(ev.accountId._id || ev.accountId.id || ev.accountId) : null;

      if (matchesAccount(aId) || matchesAccount(bId) || matchesAccount(wId)) return true;
      if (matchesAccount(sBankId) || matchesAccount(sWalletId)) return true;
      if (matchesAccount(dBankId) || matchesAccount(dWalletId)) return true;

      // Salary event check: matches designated bank, primary bank, or sole bank
      if (ev.isSalary && selectedBank) {
        if (isDesignatedSalaryBank || (!designatedSalaryBankId && (selectedBank.isPrimary || isSoleBank))) {
          return true;
        }
      }

      // If an event has no bank or wallet assigned, fallback to primary bank, designated salary bank, or sole bank.
      // A card swipe has none either, but it moves no bank cash (the bill payment does), so it never falls back.
      if (!bId && !wId && !sBankId && !sWalletId && selectedBank && !ev.isCardSpend) {
        if (selectedBank.isPrimary || isDesignatedSalaryBank || isSoleBank) {
          return true;
        }
      }

      return false;
    });

    return filteredEvents.map((ev) => {
      let acctBal = null;
      if (ev.accountBalances) {
        if (ev.accountBalances[normSelectedId] !== undefined) acctBal = ev.accountBalances[normSelectedId];
        else if (alt1 && ev.accountBalances[alt1] !== undefined) acctBal = ev.accountBalances[alt1];
        else if (alt2 && ev.accountBalances[alt2] !== undefined) acctBal = ev.accountBalances[alt2];
        else if (alt3 && ev.accountBalances[alt3] !== undefined) acctBal = ev.accountBalances[alt3];
      }

      if (acctBal === null) {
        if (ev.itemType === 'transfer') {
          const sBankId = ev.sourceBankAccountId ? String(ev.sourceBankAccountId._id || ev.sourceBankAccountId.id || ev.sourceBankAccountId) : null;
          const sWalletId = ev.sourceWalletId ? String(ev.sourceWalletId._id || ev.sourceWalletId.id || ev.sourceWalletId) : null;
          if (matchesAccount(sBankId) || matchesAccount(sWalletId)) {
            acctBal = ev.sourceAccountBalanceAfter;
          } else {
            acctBal = ev.destinationAccountBalanceAfter;
          }
        } else {
          acctBal = ev.accountBalanceAfter;
        }
      }

      return {
        ...ev,
        balanceAfter: acctBal !== null && acctBal !== undefined ? acctBal : ev.balanceAfter,
        globalBalanceAfter: ev.balanceAfter,
        accountBalanceAfter: acctBal !== null && acctBal !== undefined ? acctBal : ev.accountBalanceAfter
      };
    });
  }, [isFilteringAccount, selectedCard, allSimulationEvents, simEvents, normSelectedId, selectedAccount, selectedBank, month, bankAccounts]);

  const hasAccounts = (bankAccounts?.length || 0) > 0 || (wallets?.length || 0) > 0;

  // Account specific metrics with full ID & AltId fallback
  const activeAccountSummary = simulation?.accounts?.[selectedAccountId] ||
    (selectedAccount?._id ? simulation?.accounts?.[selectedAccount._id] : null) ||
    (selectedAccount?.id ? simulation?.accounts?.[selectedAccount.id] : null) ||
    (simulation?.accounts
      ? Object.values(simulation.accounts).find((a) => {
          const sid = String(selectedAccountId || '');
          const alt1 = String(selectedAccount?._id || '');
          const alt2 = String(selectedAccount?.id || '');
          const aid = String(a.id || '');
          const aAlt = String(a.altId || '');
          return (
            aid === sid || aAlt === sid ||
            (alt1 && (aid === alt1 || aAlt === alt1)) ||
            (alt2 && (aid === alt2 || aAlt === alt2))
          );
        })
      : null);

  const totalAccountsSafetyFloor = (bankAccounts || []).reduce((sum, b) => sum + (Number(b.minimumBalance) || 0), 0) +
    (wallets || []).reduce((sum, w) => sum + (Number(w.minimumBalance) || 0), 0);

  // Cycle floor applies when explicitly set (> 0); otherwise fall back to account minimums.
  // Single-account view always uses that account's own minimumBalance.
  const activeSafetyFloor = isFilteringAccount
    ? (selectedAccount?.minimumBalance || 0)
    : (typeof simulation?.safetyFloor === 'number'
      ? simulation.safetyFloor
      : ((month?.safetyFloor || 0) > 0 ? month.safetyFloor : (hasAccounts ? totalAccountsSafetyFloor : 0)));

  // The lowest balance still ahead (from today), as the engine gives it
  const activeLow = useMemo(() => {
    const src = isFilteringAccount ? activeAccountSummary : simulation;
    if (src && src.lowestBalance !== undefined) {
      return {
        balance: src.lowestUpcomingBalance !== undefined ? src.lowestUpcomingBalance : src.lowestBalance,
        date: src.lowestUpcomingDate || src.lowestDate || ''
      };
    }
    return summarizeLowPoints(activeDailyBalances, {
      currentDay,
      floor: activeSafetyFloor,
      fallbackDate: lowestDate,
      fallbackBalance: lowestBalance
    }).upcoming;
  }, [isFilteringAccount, activeAccountSummary, simulation, activeDailyBalances, currentDay, activeSafetyFloor, lowestDate, lowestBalance]);

  // Unified sums across all registered bank accounts and wallets (deduplicated by ID)
  const accountsList = useMemo(() => {
    const map = new Map();
    Object.values(simulation?.accounts || {}).forEach((a) => {
      if (a && a.id && !map.has(a.id)) {
        map.set(a.id, a);
      }
    });
    return Array.from(map.values());
  }, [simulation]);

  const unifiedTodayBalance = simulation?.todayBalance !== undefined
    ? simulation.todayBalance
    : (hasAccounts && accountsList.length > 0
        ? accountsList.reduce((sum, a) => sum + (a.todayBalance || 0), 0)
        : todayBalance);

  // Safe Velocity: isolated for filtered account, unified for all accounts
  const activeSafeVelocity = isFilteringAccount
    ? (activeAccountSummary?.safeVelocity || simulation?.safeVelocity)
    : simulation?.safeVelocity;

  const activeSafeToSpend = isFilteringAccount
    ? (activeAccountSummary?.safeVelocity?.rate ?? safeToSpendPerDay)
    : (simulation?.safeVelocity?.safeVelocityPerDay ?? safeToSpendPerDay);


  // Single source for the figures shared by the hero and Details
  const activeTodayBalance = isFilteringAccount
    ? (activeAccountSummary?.todayBalance ?? todayBalance)
    : (simulation?.todayBalance ?? unifiedTodayBalance);
  // Forward-looking low: what the user can still act on
  const activeLowestBalance = activeLow.balance;
  const activeLowestDate = activeLow.date;

  // One verdict for the scope being viewed; the header shows the same one.
  const scopeVerdict = month && !isIrregularDashboard && !isPreview
    ? getMonthVerdict({
      lowestBalance: activeLowestBalance,
      safetyFloor: activeSafetyFloor,
      paceStatus: activeSafeVelocity?.paceStatus || activeSafeVelocity?.status || '',
      safeRate: activeSafeVelocity?.safeVelocityPerDay ?? activeSafeVelocity?.rate ?? activeSafeToSpend ?? 0
    })
    : null;
  const scopeName = isFilteringAccount ? (selectedAccount?.name || 'This account') : 'All accounts';
  const verdictKey = scopeVerdict ? `${scopeVerdict.key}|${scopeVerdict.headroom.amount}|${scopeName}` : '';

  useEffect(() => {
    if (!onVerdictChange) return undefined;
    onVerdictChange(scopeVerdict ? { ...scopeVerdict, scope: scopeName } : null);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verdictKey]);

  useEffect(() => () => { onVerdictChange?.(null); }, [onVerdictChange]);

  // "Today" for the upcoming-payments card: the real date in the current month,
  // the month's first day when planning ahead, and nothing for past months.
  const realTodayStr = localTodayIso(now);
  const monthStartStr = month ? (month.startDate || `${month.year}-${pad2(month.month)}-01`) : null;
  const upcomingTodayStr = isReviewMode || !month
    ? null
    : isCurrentCalendarMonth
      ? realTodayStr
      : (monthStartStr && monthStartStr > realTodayStr ? monthStartStr : null);

  // A card's own bills are listed with their payments, so Due soon holds only what will be charged to it
  const cardDueEvents = selectedCard ? activeEvents.filter((ev) => String(ev.cardPaymentFor || '') !== String(selectedCard.id)) : [];
  const cardHasDue = getUpcomingOutflows(cardDueEvents, upcomingTodayStr).items.length > 0;

  const handlePayUpcoming = (evt) => {
    const targetId = evt.transactionId || evt.itemId || evt._id || evt.id;
    if (!targetId) return;
    const rawAcc = evt.bankAccountId || evt.walletId || evt.accountId || (selectedAccount?.id || selectedAccount?._id);
    const resolvedAccountId = rawAcc ? (rawAcc.id || rawAcc._id || rawAcc) : null;
    if (onPayTransaction) {
      onPayTransaction(targetId, {
        amount: Math.abs(evt.amount || 0),
        date: realTodayStr,
        accountId: resolvedAccountId ? String(resolvedAccountId) : undefined
      });
    } else if (onTogglePaid) {
      onTogglePaid(targetId, true);
    }
  };

  useGSAP(() => {
    if (!containerRef.current) return undefined;
    return playEntrance(containerRef.current.querySelectorAll('.summary-card, .plan-insight-card'));
  }, { dependencies: [selectedAccountId, viewSubmode, timeframe], scope: containerRef });

  const accountPills = isIrregularDashboard ? [] : [
    {
      id: 'all',
      label: 'All',
      amount: formatCurrencyWhole(
        [...bankAccounts, ...wallets].reduce((sum, a) => sum + liveBalance(a, simulation?.accounts?.[a._id || a.id], month), 0),
        month.currencySymbol
      )
    },
    ...[...bankAccounts, ...wallets].map((a) => {
      const id = a._id || a.id;
      const accSim = simulation?.accounts?.[id];
      const bal = liveBalance(a, accSim, month);
      const minBal = Number(a.minimumBalance) || 0;
      const headroom = minBal > 0 ? getHeadroom(bal, minBal) : null;
      return {
        id,
        label: a.name,
        Icon: wallets.includes(a) ? WalletIcon : BuildingLibraryIcon,
        amount: formatCurrencyWhole(bal, month.currencySymbol),
        breached: Boolean(accSim?.floorBreached),
        headroom,
        title: headroom
          ? `${formatCurrency(Math.abs(headroom.amount), month.currencySymbol)} ${headroom.amount < 0 ? 'below' : 'above'} its ${formatCurrency(minBal, month.currencySymbol)} minimum`
          : undefined
      };
    }),
    ...cards.map((c) => ({
      id: c.id,
      label: c.name,
      Icon: CreditCardIcon,
      amount: `${c.outstanding > 0 ? '−' : ''}${formatCurrencyWhole(c.outstanding || 0, month.currencySymbol)}`,
      breached: Boolean(c.openBill?.isOverdue),
      headroom: cardHeadroom(c)
    }))
  ];

  if (isIrregularDashboard) {
    // There is no simulation without a month: the planned payments themselves
    const plannedEvents = transactions
      .filter((t) => t.status === 'planned' && !t.isIncome)
      .map((t) => ({
        ...t,
        transactionId: t.id || t._id,
        label: t.name,
        date: t.plannedDate || t.date,
        amount: -Math.abs(t.plannedAmount ?? t.amount ?? 0),
        origin: t.destinationAccountId ? 'transfer' : t.origin
      }));
    const quarters = irregularMetrics.quarterly || [];
    const yearly = irregularMetrics.yearly || [];

    return (
      <div className="dashboard-layout" ref={containerRef}>
        {/* Dual Mode Switcher if user has both salary & irregular */}
        {settings?.incomeMode === 'both' && month && (
          <div className="plan-row">
            <div className="plan-row-2">
              <button
                type="button"
                onClick={() => setViewSubmode('monthly')}
                className={`filter-pill ${viewSubmode === 'monthly' ? 'active' : ''} plan-btn`}
              >
                Monthly Budget
              </button>
              <button
                type="button"
                onClick={() => setViewSubmode('irregular')}
                className={`filter-pill ${viewSubmode === 'irregular' ? 'active' : ''} plan-btn`}
              >
                Irregular income
              </button>
            </div>
          </div>
        )}

        {/* Account Filter Bar */}
        <div className="account-filter-bar">
          <AccountPills
            selectedId={selectedAccountId}
            onSelect={setSelectedAccountId}
            pills={[
              { id: 'all', label: 'All', amount: formatCurrency(irregularMetrics.currentBalance, currencySymbol) },
              ...[...bankAccounts, ...wallets].map((a) => ({
                id: a._id || a.id,
                label: a.name,
                Icon: wallets.includes(a) ? WalletIcon : BuildingLibraryIcon,
                amount: formatCurrency(a.currentBalance ?? a.openingBalance, currencySymbol)
              }))
            ]}
          />

          {!isReviewMode && (
            <div className="desktop-only-btn plan-row-3">
              <button
                type="button"
                className="btn-primary plan-btn-2"
                onClick={() => onOpenUnifiedEntry('income')}
              >
                + Log Income
              </button>
              <button
                type="button"
                className="btn-secondary plan-btn-2"
                onClick={() => onOpenUnifiedEntry('log')}
              >
                - Log Expense
              </button>
              <button
                type="button"
                className="btn-secondary plan-btn-2"
                onClick={() => onOpenUnifiedEntry('transfer')}
              >
                <ArrowRightLeftIcon size={12} /> Transfer
              </button>
            </div>
          )}
        </div>

        <UpcomingOutflows
          events={plannedEvents}
          todayStr={realTodayStr}
          currencySymbol={currencySymbol}
          isReviewMode={isReviewMode}
          onPay={onPayTransaction || onTogglePaid ? handlePayUpcoming : null}
          title="Due soon"
          maxRows={3}
        />

        {/* Runway first: the planner's headline measure for irregular income */}
        <RunwayGauge
          runwayMonths={irregularMetrics.runwayMonths}
          isIndefinite={irregularMetrics.isIndefinite}
          currentBalance={irregularMetrics.currentBalance}
          avgMonthlySpending={irregularMetrics.avgMonthlySpending}
          monthsOfHistory={irregularMetrics.monthsOfHistory ?? null}
          currencySymbol={currencySymbol}
        />

        {/* Smoothed income, average spending, savings rate, liquid balance */}
        <IrregularHeroCards metrics={irregularMetrics} currencySymbol={currencySymbol} />

        {/* Timeframe Selector & Report Content */}
        <div className="card plan-box">
          <div className="plan-row-4">
            <div>
              <h3 className="plan-heading">
                Cashflow & Earnings Analysis
              </h3>
              <p className="plan-text">
                Income and spending averaged over the months you have recorded.
              </p>
            </div>

            <div className="plan-row-2">
              <button
                type="button"
                className={`filter-pill ${timeframe === 'trailing12m' ? 'active' : ''} plan-btn`}
                onClick={() => setTimeframe('trailing12m')}
              >
                Trailing 12M
              </button>
              <button
                type="button"
                className={`filter-pill ${timeframe === 'quarterly' ? 'active' : ''} plan-btn`}
                onClick={() => setTimeframe('quarterly')}
              >
                Quarterly
              </button>
              <button
                type="button"
                className={`filter-pill ${timeframe === 'ytd' ? 'active' : ''} plan-btn`}
                onClick={() => setTimeframe('ytd')}
              >
                Yearly
              </button>
            </div>
          </div>

          {/* Timeframe View Display */}
          {timeframe === 'quarterly' && (
            <QuarterlyBreakdownTable quarters={quarters} currencySymbol={currencySymbol} />
          )}

          {timeframe === 'trailing12m' && (
            <div className="irr-two-col">
              <div className="plan-box-2">
                <span className="plan-note">
                  Trailing 12-Month Inflow
                </span>
                <div className="plan-text-2">
                  +{formatCurrency(irregularMetrics.trailing12mIncome, currencySymbol)}
                </div>
                <div className="plan-note-2">
                  Smoothed Monthly: {formatCurrency(irregularMetrics.smoothedMonthlyIncome, currencySymbol)} / mo
                </div>
              </div>

              <div className="plan-box-2">
                <span className="plan-note">
                  Trailing 12-Month Outflow
                </span>
                <div className="plan-text-3">
                  -{formatCurrency(irregularMetrics.trailing12mSpending, currencySymbol)}
                </div>
                <div className="plan-note-2">
                  Average Burn: {formatCurrency(irregularMetrics.avgMonthlySpending, currencySymbol)} / mo
                </div>
              </div>
            </div>
          )}

          {timeframe === 'ytd' && (
            <div className="plan-box-3">
              {yearly.length === 0 ? (
                <div className="plan-note-3">
                  No yearly transaction records found.
                </div>
              ) : (
                <table className="irr-table">
                  <thead>
                    <tr className="plan-text-4">
                      <th className="plan-box-4">Year</th>
                      <th className="plan-box-4">Total Inflow</th>
                      <th className="plan-box-4">Total Outflow</th>
                      <th className="plan-box-4">Net Cashflow</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearly.map((y) => (
                      <tr className="plan-box-5" key={y.key}>
                        <td className="plan-text-5">{y.year}</td>
                        <td className="plan-text-6">+{formatCurrency(y.income, currencySymbol)}</td>
                        <td className="plan-box-4">-{formatCurrency(y.spending, currencySymbol)}</td>
                        <td style={{ padding: '10px 14px', fontWeight: 700, color: y.net >= 0 ? 'var(--good-ink)' : 'var(--bad-ink)' }}>
                          {y.net >= 0 ? '+' : ''}{formatCurrency(y.net, currencySymbol)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {/* Regular salary configuration link if user has no salary template */}
        {!month && onOpenSalarySafeline && (
          <div className="card plan-row-5">
            <div>
              <span className="plan-note-4">Receive a fixed regular salary?</span>
              <p className="plan-text-7">
                You can configure a monthly salary template to automate recurring pay and monthly budget horizons.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary plan-btn-3"
              onClick={onOpenSalarySafeline}
            >
              Configure Salary Schedule →
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="dashboard-layout" ref={containerRef}>
      {/* Prominent Data Transfer Banner */}
      {migrationEligible && (
        <div
          className="card plan-stack"
        >
          <div className="plan-row-6">
            <div className="plan-row-7">
              <BuildingLibraryIcon size={18} />
              <span className="plan-text-8">
                Move your balance into a bank account
              </span>
            </div>
            <span className="plan-note-5">
              One step
            </span>
          </div>
          <p className="plan-text-9">
            Move your current balance ({formatCurrency(todayBalance, month.currencySymbol)}) into your main bank account so it updates as you spend.
          </p>
          <div className="plan-row-8">
            <button
              type="button"
              className="btn-primary plan-btn-4"
              onClick={onOpenMigration}
            >
              Move my balance
            </button>
          </div>
        </div>
      )}

      <ScreenHeader title="Plan" actions={monthMenu} />

      {!isPreview && onLogSalary && <SalaryReminder month={month} onLogSalary={onLogSalary} />}

      {/* Account Filter & Action Toolbar */}
      <div className="account-filter-wrapper plan-stack-2">
        <div className="account-filter-bar">
        {(hasAccounts || cards.length > 0) && (
          <AccountPills
            selectedId={selectedAccountId}
            onSelect={setSelectedAccountId}
            pills={accountPills}
          />
        )}

        <div className="account-toolbar-actions">
          {isReviewMode && (
            <span className="review-badge-tag plan-row-9">
              <EyeIcon size={13} /> Preview
            </span>
          )}
        </div>
      </div>

      {/* Account Isolated Notification Pill */}
      {(isFilteringAccount || selectedCard) && (
        <div className="plan-row-10"
        >
          <div className="plan-row-7">
            {selectedCard ? <CreditCardIcon size={13} /> : selectedBank ? <BuildingLibraryIcon size={13} /> : <WalletIcon size={13} />}
            <span>
              Showing only <strong>{(selectedCard || selectedAccount).name}</strong>
            </span>
          </div>
          <button
            type="button"
            className="btn-subtle plan-btn-6"
            onClick={() => setSelectedAccountId('all')}
          >
            Reset
          </button>
        </div>
      )}
      </div>

      {/* At a glance: one number, then what's due. Everything else is one tap deeper. */}
      <div className="plan-glance">
        {selectedCard ? <PlanCardSummary card={selectedCard} currencySymbol={month.currencySymbol} detailsOpen={detailsOpen} onOpenDetails={openDetails} /> : isPreview ? (
          <PlanPreview
            monthKey={`${month.year}-${pad2(month.month)}`}
            accountId={isFilteringAccount ? selectedAccountId : null}
            currencySymbol={month.currencySymbol}
            version={simulation}
            detailsOpen={detailsOpen}
            onOpenDetails={openDetails}
          />
        ) : (
        <MonthHealthHero
          safeVelocity={activeSafeVelocity}
          daysLeft={daysLeft}
          month={month}
          safeToSpendPerDay={activeSafeToSpend}
          lowestBalance={activeLowestBalance}
          safetyFloor={activeSafetyFloor}
          verdict={scopeVerdict}
          currencySymbol={month.currencySymbol}
          dailyBalances={activeDailyBalances}
          currentDay={currentDay}
          detailsOpen={detailsOpen}
          onToggleDetails={openDetails}
        >
          <CashAllocationBar
            todayBalance={activeTodayBalance}
            committedUpcomingItems={activeSafeVelocity?.committedUpcomingItems ?? activeSafeVelocity?.committedBills ?? 0}
            safetyFloor={isFilteringAccount ? activeAccountSummary?.savings ?? activeSafetyFloor : activeSafetyFloor}
            goalReserve={isFilteringAccount ? 0 : activeSafeVelocity?.goalReserve ?? 0}
            savingsFor={isFilteringAccount ? activeAccountSummary?.savingsFor : simulation?.savingsFor}
            heldReserve={activeSafeVelocity?.heldReserve ?? 0}
            cardReserve={activeSafeVelocity?.cardReserve ?? 0}
            cardPlanned={activeSafeVelocity?.cardPlanned ?? 0}
            freeSurplus={activeSafeVelocity?.freeSurplus}
            currencySymbol={month.currencySymbol}
            onOpenWealth={isReviewMode ? null : onOpenWealth}
          />
        </MonthHealthHero>
        )}

      {selectedCard && (
        <ErrorBoundary title="Bills unavailable">
          <CardBills
            key={selectedCard.id}
            card={selectedCard}
            version={simulation}
            currencySymbol={month.currencySymbol}
            isReviewMode={isReviewMode}
            bankAccounts={bankAccounts}
            wallets={wallets}
            simulation={simulation}
            onChanged={onCardChanged}
          />
        </ErrorBoundary>
      )}

      {(selectedCard ? cardHasDue : !isPreview) && (
      <ErrorBoundary title="Upcoming payments unavailable">
        <UpcomingOutflows
          events={selectedCard ? cardDueEvents : activeEvents}
          todayStr={upcomingTodayStr}
          currencySymbol={month.currencySymbol}
          isReviewMode={isReviewMode}
          onPay={onPayTransaction || onTogglePaid ? handlePayUpcoming : null}
          title="Due soon"
          maxRows={3}
          unbilled={!isFilteringAccount && !selectedCard && !isReviewMode ? simulation?.unbilledCards : null}
        />
      </ErrorBoundary>
      )}
      </div>

      <BreakdownSheet
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        accountId={selectedCard?.id || (isFilteringAccount ? selectedAccountId : null)}
        accountName={selectedCard?.name || (isFilteringAccount ? selectedAccount.name : null)}
        isCard={Boolean(selectedCard)}
        cardPlanned={selectedCard?.planned ?? 0}
        monthKey={`${month.year}-${pad2(month.month)}`}
        currencySymbol={month.currencySymbol}
        plan={!selectedCard && upcomingTodayStr && {
          billsLeft: splitPaidAndPlanned(activeEvents).planned,
          lowestBalance: activeLowestBalance,
          lowestDate: activeLowestDate,
          safetyFloor: activeSafetyFloor,
          endBalance: activeDailyBalances[activeDailyBalances.length - 1]?.balance ?? activeTodayBalance,
          isCycle: Boolean(month?.spendUntil || month?.isWaiting),
          isWaiting: Boolean(month?.isWaiting)
        }}
        canExplain={!selectedCard && settings?.aiAssistantEnabled === true}
        allowance={!selectedCard && (
          <ErrorBoundary title="Allowance pace unavailable">
            <AllowancePaceMeter
              unplannedAllowance={activeSim?.unplannedAllowance ?? 0}
              totalUnplannedSpent={activeSim?.totalUnplannedSpent ?? 0}
              daysElapsed={activeSim?.daysElapsed ?? simulation?.daysElapsed ?? 1}
              daysInMonth={month?.spendUntil || month?.isWaiting
                ? (simulation?.daysElapsed ?? 1) + (simulation?.daysLeft ?? 1) - 1
                : activeSim?.daysInMonth ?? simulation?.daysInMonth ?? (activeDailyBalances.length || 30)}
              currencySymbol={month.currencySymbol}
            />
          </ErrorBoundary>
        )}
      />

      {/* The day-by-day timeline stays on the page */}
      <div className="dashboard-bottom-timeline">
        <ErrorBoundary title="Transactions timeline encountered an issue">
          <TimelineList
            key={selectedCard?.id || 'accounts'}
            events={activeEvents}
            items={items}
            transactions={transactions}
            safetyFloor={activeSafetyFloor}
            currencySymbol={month.currencySymbol}
            currentDay={currentDay}
            month={month}
            selectedAccountId={selectedCard ? 'all' : selectedAccountId}
            selectedAccount={selectedAccount}
            cardId={selectedCard?.id}
            bankAccounts={bankAccounts}
            wallets={wallets}
            archivedAccounts={archivedAccounts}
            creditCards={cards}
            onTogglePaid={onTogglePaid}
            onPayTransaction={onPayTransaction}
            onEditTransaction={onEditTransaction}
            onCancelTransaction={isReviewMode ? null : onCancelTransaction}
            todayOnly={isCurrentCalendarMonth && !isReviewMode}
          />
        </ErrorBoundary>
      </div>
    </div>
  );
}
