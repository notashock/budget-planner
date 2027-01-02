import 'package:flutter/material.dart';
import '../engine/engine.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../models/account.dart';
import '../models/salary_window.dart' show endsWithSalary, isAwaitingSalary, spendCaption;
import '../models/transaction.dart';
import '../widgets/still_scroll_view.dart';
import '../widgets/timeline_list.dart';
import '../modals/transfer_calculations_modal.dart';
import 'breakdown_screen.dart';
import '../theme/app_colors.dart';
import '../theme/app_typography.dart';
import '../engine/net_position.dart';
import '../engine/plan_insights.dart';
import '../modals/pay_with_undo.dart';
import '../modals/cancel_with_undo.dart';
import '../widgets/app_dock.dart' show tabRequest;
import '../widgets/plan_glance.dart';
import '../widgets/card_plan.dart';
import '../widgets/plan_cards.dart';
import '../widgets/irregular_dashboard.dart';
import '../engine/income_engine.dart';
import '../widgets/web_icons.dart';
import '../widgets/account_pills.dart';
import '../widgets/transaction_details.dart';
import '../widgets/motion.dart';
import '../widgets/swipe_switch.dart';
import '../widgets/month_menu.dart' show isPreviewMonth;
import '../widgets/month_preview.dart';
import '../widgets/salary_reminder.dart';

class PlanScreen extends StatefulWidget {
  const PlanScreen({super.key});

  @override
  State<PlanScreen> createState() => _PlanScreenState();
}

class _PlanScreenState extends State<PlanScreen> {
  String _selectedAccountId = 'all';

  void _payUpcoming(BuildContext context, TimelineEvent e, String today, String? scopeAccountId) => payWithUndo(
        context,
        id: e.transactionId ?? e.id,
        name: e.name.isEmpty ? 'Payment' : e.name,
        amount: e.amount.abs(),
        date: today,
        accountId: e.accountId ?? scopeAccountId,
      );

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final isDark = Theme.of(context).brightness == Brightness.dark;

    final border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final text = isDark ? AppColors.darkText : AppColors.lightText;
    final textSecondary = isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary;

    final month = budget.monthInfo;
    // As web: no salary month, or an irregular-income user, sees runway and cashflow instead
    if (month == null || budget.userSettings['incomeMode'] == 'irregular') {
      return _buildIrregular(budget, isDark, border, text, textSecondary,
          month?.currencySymbol ?? '${budget.userSettings['currencySymbol'] ?? kDefaultCurrencySymbol}');
    }

    final currencySymbol = month.currencySymbol;

    // An account view needs that account's own simulation from the server. If it
    // is not there (yet), show the all-accounts view honestly, not all-accounts
    // numbers under one account's name.
    final selectedAccount = _resolveSelectedAccount(budget, _selectedAccountId);
    final accountSimulation =
        selectedAccount == null ? null : budget.getAccountSimulation(selectedAccount.id);
    final isFilteringAccount = accountSimulation != null;
    final activeSimulation = accountSimulation ?? _unifiedSimulation(budget);
    final activeSafetyFloor = isFilteringAccount ? selectedAccount!.minimumBalance : (activeSimulation.safetyFloor ?? month.safetyFloor);

    final now = DateTime.now();
    String iso(int y, int m, int d) => '$y-${m.toString().padLeft(2, '0')}-${d.toString().padLeft(2, '0')}';
    final realToday = iso(now.year, now.month, now.day);
    final monthYear = month.year;
    final monthNum = month.month;
    final periodStart = month.raw['startDate'] as String? ?? iso(monthYear, monthNum, 1);
    final periodEnd = month.raw['endDate'] as String? ?? iso(monthYear, monthNum, DateTime(monthYear, monthNum + 1, 0).day);
    // The month is over: it shows what happened instead of what is safe to spend
    final isPreview = isPreviewMonth(month);
    final isCurrentMonth = !month.isClosed && realToday.compareTo(periodStart) >= 0 && realToday.compareTo(periodEnd) <= 0;
    // The engine counts a salary cycle from its first day, so take today's day from it
    final engineDay = _unifiedSimulation(budget).currentDay;
    final currentDay = engineDay != null ? (engineDay >= 1 ? engineDay : null) : (isCurrentMonth ? now.day : null);

    final sv = activeSimulation.safeVelocity;
    // The lowest still ahead: what is past can no longer be avoided
    final low = upcomingLow(activeSimulation, currentDay);
    final verdict = getMonthVerdict(
      lowestBalance: low,
      safetyFloor: activeSafetyFloor,
      paceStatus: sv.status,
      safeRate: sv.safeDailyAmount,
    );
    // "Today" for Due soon: the real date this cycle, cycle start when planning ahead, none for past cycles.
    final isFutureMonth = !month.isClosed && realToday.compareTo(periodStart) < 0;
    final upcomingToday = isCurrentMonth ? realToday : (isFutureMonth ? periodStart : null);

    // A server per-account simulation has balances only, so its entries come from the all-accounts one.
    final activeEvents = isFilteringAccount
        ? eventsForAccount(
            _unifiedSimulation(budget),
            selectedAccount!.id,
            isBank: selectedAccount.kind == AccountKind.bank,
            isPrimary: selectedAccount.isPrimary,
            isSoleBank: budget.bankAccountModels.length == 1,
            salaryBankId: month.salaryAccountId,
          )
        : null;

    // A card holds no cash, so it has no safe to spend of its own: its view shows what it owes
    final cards = budget.simulatedCards;
    final selectedCard = cards.where((c) => c.account.id == _selectedAccountId).firstOrNull;
    final shownEvents = selectedCard == null ? activeEvents : eventsForCard(_unifiedSimulation(budget), selectedCard.account.id);

    // A card's own bills are listed with their payments, so Due soon holds only what will be charged to it
    final cardDueEvents = [
      if (selectedCard != null)
        for (final e in shownEvents!)
          if ('${e.raw['cardPaymentFor']}' != selectedCard.account.id) e,
    ];
    final cardHasDue = upcomingToday != null && getUpcomingOutflows(cardDueEvents, upcomingToday).items.isNotEmpty;

    void openDetails() => Navigator.of(context).push(MaterialPageRoute(
          builder: (context) => BreakdownScreen(
            monthKey: '$monthYear-${monthNum.toString().padLeft(2, '0')}',
            currencySymbol: currencySymbol,
            accountId: selectedCard?.account.id ?? (isFilteringAccount ? selectedAccount!.id : null),
            accountName: selectedCard?.account.name ?? (isFilteringAccount ? selectedAccount!.name : null),
            isCard: selectedCard != null,
            cardPlanned: selectedCard?.planned ?? 0,
            plan: upcomingToday == null || selectedCard != null
                ? null
                : (
                    billsLeft: splitPaidAndPlanned(activeEvents ?? activeSimulation.allEvents).planned,
                    lowestBalance: low,
                    lowestDate: activeSimulation.days
                        .where((d) => d.closingBalance == low && (currentDay == null || d.day >= currentDay))
                        .firstOrNull
                        ?.date,
                    safetyFloor: activeSafetyFloor,
                    endBalance: activeSimulation.closingBalance,
                    isCycle: endsWithSalary(month.raw),
                    isWaiting: isAwaitingSalary(month.raw),
                  ),
            allowance: selectedCard != null ? null : AllowancePaceMeter(
              unplannedAllowance: activeSimulation.unplannedAllowance,
              totalUnplannedSpent: activeSimulation.totalUnplannedSpent,
              daysElapsed: activeSimulation.daysElapsed ?? _unifiedSimulation(budget).daysElapsed ?? 1,
              daysInMonth: endsWithSalary(month.raw)
                  ? (_unifiedSimulation(budget).daysElapsed ?? 1) + _unifiedSimulation(budget).safeVelocity.remainingDays - 1
                  : activeSimulation.daysInMonth ??
                  _unifiedSimulation(budget).daysInMonth ??
                  (activeSimulation.days.isNotEmpty ? activeSimulation.days.length : 30),
              currencySymbol: currencySymbol,
            ),
          ),
        ));

    final unbilled = isFilteringAccount || selectedCard != null ? null : activeSimulation.unbilledCards;

    final pills = _accountPills(budget, currencySymbol);
    final at = pills.indexWhere((x) => x.id == _selectedAccountId);
    bool canGo(int step) => at >= 0 && at + step >= 0 && at + step < pills.length;

    return Scaffold(
      body: SwipeSwitch(
        canGo: canGo,
        go: (step) => canGo(step) ? setState(() => _selectedAccountId = pills[at + step].id) : null,
        builder: (context, moving) => StillScrollView(
          padding: EdgeInsets.fromLTRB(10, 2, 10, MediaQuery.paddingOf(context).bottom + 16), // clears the dock
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Web's "Move your balance into a bank account" banner: only a user with no accounts can need it
              if (budget.bankAccountModels.isEmpty && budget.walletModels.isEmpty)
                MoveBalanceBanner(todayBalance: _unifiedSimulation(budget).todaysBalance),
              if (!isPreview) SalaryReminder(month: month, today: realToday),
              // 1. Account Filter Pill Track (Horizontal Scroll)
              _accountFilterBar(pills),
              const SizedBox(height: 10),

              moving(Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [

              // 2. Isolated Account Notification Banner (if filtered)
              if (isFilteringAccount) ...[
                _showingOnly(
                  selectedAccount!.name,
                  selectedAccount.kind == AccountKind.wallet ? WebIcons.wallet : WebIcons.buildingLibrary,
                  isDark,
                  border,
                  text,
                  textSecondary,
                ),
                const SizedBox(height: 12),
              ],

              if (selectedCard != null) ...[
                _showingOnly(selectedCard.account.name, WebIcons.creditCard, isDark, border, text, textSecondary),
                const SizedBox(height: 12),
              ],

              // 3. At a glance (web's .plan-glance): one number, where today's
              // money is promised, and what's due. Tapping the number opens Details.
              FadeSlideIn(key: const ValueKey('in-hero'), index: 0, child: selectedCard != null
                  ? PlanCardSummary(card: selectedCard, currencySymbol: currencySymbol, onOpenDetails: openDetails)
                  : isPreview
                  ? PlanPreview(
                      monthKey: '$monthYear-${monthNum.toString().padLeft(2, '0')}',
                      accountId: isFilteringAccount ? selectedAccount!.id : null,
                      symbol: currencySymbol,
                      onOpenDetails: openDetails,
                    )
                  : MonthHealthHero(
                rate: activeSimulation.safeVelocity.safeDailyAmount,
                caption: spendCaption(month.raw, realToday, activeSimulation.safeVelocity.remainingDays),
                verdict: verdict,
                balances: [for (final d in activeSimulation.days) d.closingBalance],
                currentDay: currentDay,
                currencySymbol: currencySymbol,
                detailsOpen: false,
                onToggleDetails: openDetails,
                split: CashAllocationBar(
                  todayBalance: activeSimulation.todaysBalance,
                  allocation: buildCashAllocation(
                    todayBalance: activeSimulation.todaysBalance,
                    committedUpcomingItems: sv.committedUpcomingItems,
                    // An account keeps its part of the savings, its own goals' included
                    safetyFloor: isFilteringAccount ? activeSimulation.savings ?? activeSafetyFloor : activeSafetyFloor,
                    goalReserve: isFilteringAccount && activeSimulation.savings != null ? 0 : sv.goalReserve,
                    heldReserve: sv.heldReserve,
                    cardReserve: sv.cardReserve,
                    freeSurplus: sv.freeSurplus,
                  ),
                  currencySymbol: currencySymbol,
                  cardPlanned: sv.cardPlanned,
                  savingsFor: _unifiedSimulation(budget).savingsFor,
                  // Wealth is about today
                  onOpenWealth: month.isClosed ? null : () => tabRequest.value = 'Wealth',
                ),
              )),
              if (selectedCard != null) ...[
                const SizedBox(height: 12),
                FadeSlideIn(key: const ValueKey('in-bills'), index: 1, child: CardBills(
                  key: ValueKey('bills-${selectedCard.account.id}'),
                  cardId: selectedCard.account.id,
                  currencySymbol: currencySymbol,
                  canPay: !month.isClosed,
                )),
              ],
              if (selectedCard == null ? !isPreview && (upcomingToday != null || unbilled != null) : cardHasDue) ...[
                const SizedBox(height: 12),
                FadeSlideIn(key: const ValueKey('in-due'), index: 1, child: DueSoonCard(
                  events: selectedCard == null ? activeSimulation.allEvents : cardDueEvents,
                  today: upcomingToday,
                  currencySymbol: currencySymbol,
                  onPay: (e) => _payUpcoming(context, e, realToday, selectedAccount?.id),
                  unbilled: unbilled,
                )),
              ],
              const SizedBox(height: 12),

              // 6. Interactive Timeline Card
              TimelineListWidget(
                simulation: activeSimulation,
                safetyFloor: activeSafetyFloor,
                currentDay: currentDay,
                currencySymbol: currencySymbol,
                periodStart: periodStart,
                periodEnd: periodEnd,
                events: shownEvents,
                refunds: budget.transactionLists.refunds,
                accountNames: {
                  ...budget.accountNamesById,
                  for (final c in budget.simulatedCards) c.account.id: c.account.name,
                },
                cardUnbilled: {for (final c in budget.simulatedCards) c.account.id: c.unbilled},
                accountName: isFilteringAccount ? selectedAccount!.name : null,
                accountIsWallet: selectedAccount?.kind == AccountKind.wallet,
                cardId: selectedCard?.account.id,
                onPay: (e) => _payUpcoming(context, e, realToday, selectedAccount?.id),
                onEdit: (e) {
                  for (final t in budget.transactionModels) {
                    if (t.id == e.transactionId && canEditTransaction(t)) {
                      openEditTransaction(context, t);
                      return;
                    }
                  }
                },
                cancelFor: (e) {
                  if (month.isClosed) return null;
                  for (final t in budget.transactionModels) {
                    if (t.id == e.transactionId && canCancelInOneTap(t)) return () => cancelWithUndo(context, t);
                  }
                  return null;
                },
              ),
              ])),
            ],
          ),
        ),
      ),
    );
  }

  /// A planned payment as the Due soon card reads it: there is no simulation without a month.
  static TimelineEvent _plannedEvent(Transaction t) => TimelineEvent(
        id: t.id,
        transactionId: t.id,
        date: t.dueDate,
        day: int.tryParse(t.dueDate.split('-').last) ?? 1,
        type: 'transaction',
        name: t.name,
        amount: -t.displayAmount,
        runningBalance: 0,
        accountId: t.accountId,
        status: 'planned',
        raw: {if (t.destinationAccountId != null) 'origin': 'transfer'},
      );

  Widget _buildIrregular(BudgetProvider budget, bool isDark, Color border, Color text, Color textSecondary, String currencySymbol) {
    final metrics = calculateIrregularMetrics(
      transactions: budget.transactions,
      accounts: [...budget.bankAccounts, ...budget.wallets],
    );
    final now = DateTime.now();
    final today = '${now.year}-${'${now.month}'.padLeft(2, '0')}-${'${now.day}'.padLeft(2, '0')}';
    return Scaffold(
      body: StillScrollView(
        padding: EdgeInsets.fromLTRB(10, 2, 10, MediaQuery.paddingOf(context).bottom + 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _accountFilterBar(_accountPills(budget, currencySymbol)),
          const SizedBox(height: 10),
          DueSoonCard(
            events: [
              for (final t in budget.transactionModels)
                if (t.isPlanned && !t.isIncome) _plannedEvent(t),
            ],
            today: today,
            currencySymbol: currencySymbol,
            onPay: (e) => _payUpcoming(context, e, today, null),
          ),
          const SizedBox(height: 10),
          RunwayGauge(metrics: metrics, currencySymbol: currencySymbol),
          const SizedBox(height: 10),
          IrregularHeroCards(metrics: metrics, currencySymbol: currencySymbol),
          const SizedBox(height: 10),
          CashflowAnalysisCard(metrics: metrics, currencySymbol: currencySymbol),
        ]),
      ),
    );
  }

  Widget _accountFilterBar(List<AccountPill> pills) => pills.isEmpty
      ? const SizedBox.shrink()
      : AccountPills(
          selectedId: _selectedAccountId,
          onSelected: (id) => setState(() => _selectedAccountId = id),
          pills: pills,
        );

  /// All, then each bank, wallet and card: what the strip shows and a swipe steps through.
  List<AccountPill> _accountPills(BudgetProvider budget, String currencySymbol) {
    final accounts = [
      for (final b in budget.bankAccountModels) (b, WebIcons.buildingLibrary, 'Bank'),
      for (final w in budget.walletModels) (w, WebIcons.wallet, 'Wallet'),
    ];
    // Cards show on the monthly plan only; the runway view has nothing to filter by them
    final cards = budget.monthInfo == null || budget.userSettings['incomeMode'] == 'irregular' ? const <SimulatedCard>[] : budget.simulatedCards;
    if (accounts.isEmpty && cards.isEmpty) return const [];

    // web's liveBalance(): this cycle, the account's own balance; other cycles,
    // the simulation's. Never the opening balance in place of today's.
    final now = DateTime.now();
    final todayIso = '${now.year}-${'${now.month}'.padLeft(2, '0')}-${'${now.day}'.padLeft(2, '0')}';
    final month = budget.monthInfo;
    final rawMonth = month == null
        ? null
        : budget.months.whereType<Map>().cast<Map?>().firstWhere(
              (m) => m != null && '${m['year']}' == '${month.year}' && '${m['month']}' == '${month.month}',
              orElse: () => null,
            );
    final startDate = rawMonth?['startDate']?.toString();
    final endDate = rawMonth?['endDate']?.toString();
    final isThisMonth = month == null ||
        (!month.isClosed &&
            !(endDate != null && todayIso.compareTo(endDate) > 0) &&
            !(startDate != null && todayIso.compareTo(startDate) < 0) &&
            ((startDate != null && endDate != null) || (month.year == now.year && month.month == now.month)));
    int? todayOf(Account a) => isThisMonth && a.currentBalance != null
        ? a.currentBalance
        : budget.accountSimulations[a.id]?.todaysBalance ?? budget.simulation?.accountBalances[a.id] ?? a.currentBalance;
    // web's "All" pill is the sum of the account pills.
    final all = accounts.fold<int>(0, (sum, x) => sum + (todayOf(x.$1) ?? 0));

    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    return [
        AccountPill(id: 'all', label: 'All', amount: money(all)),
        for (final (a, icon, fallback) in accounts)
          if (todayOf(a) case final bal)
            AccountPill(
              id: a.id,
              label: a.name.isEmpty ? fallback : a.name,
              amount: bal == null ? null : money(bal),
              icon: icon,
              hasBreach: bal != null && bal < a.minimumBalance,
              headroom: a.minimumBalance > 0 && bal != null ? getHeadroom(bal, a.minimumBalance) : null,
            ),
        for (final c in cards)
          AccountPill(
            id: c.account.id,
            label: c.account.name.isEmpty ? 'Card' : c.account.name,
            amount: '${(c.account.owed ?? 0) > 0 ? '−' : ''}${money(c.account.owed ?? 0)}',
            icon: WebIcons.creditCard,
            hasBreach: c.openBill?.isOverdue ?? false,
            headroom: cardHeadroom(c.account.owed ?? 0, c.account.creditLimit ?? 0),
          ),
    ];
  }

  Widget _showingOnly(
    String name,
    WebIconData icon,
    bool isDark,
    Color border,
    Color text,
    Color textSecondary,
  ) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
      decoration: BoxDecoration(
        color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: border, width: 1),
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Row(
              children: [
                WebIcon(
                  icon,
                  size: 13,
                  color: textSecondary,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: RichText(
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    text: TextSpan(
                      style: AppTypography.inter(fontSize: 11, color: textSecondary),
                      children: [
                        const TextSpan(text: 'Showing only '),
                        TextSpan(
                          text: name,
                          style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w700, color: text),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
          InkWell(
            onTap: () => setState(() => _selectedAccountId = 'all'),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
              child: Text(
                'Reset',
                style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w700, color: text),
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// The all-accounts simulation, or an empty one before the first load.
  SimulationResult _unifiedSimulation(BudgetProvider budget) =>
      budget.simulation ??
      SimulationResult(
        openingBalance: 0,
        closingBalance: 0,
        lowestBalance: 0,
        lowestBalanceDay: 1,
        totalIncome: 0,
        totalPlannedExpenses: 0,
        totalActualExpenses: 0,
        todaysBalance: 0,
        days: [],
        allEvents: [],
        breaches: [],
        safeVelocity: SafeVelocity(safeDailyAmount: 0, remainingDays: 1, availableBudget: 0, status: 'healthy'),
        accountBalances: {},
      );

  Account? _resolveSelectedAccount(BudgetProvider budget, String selectedAccountId) {
    if (selectedAccountId == 'all') return null;
    for (final a in [...budget.bankAccountModels, ...budget.walletModels]) {
      if (a.id == selectedAccountId) return a;
    }
    return null;
  }
}
