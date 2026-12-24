import 'package:flutter/material.dart';
import '../engine/engine.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../models/account.dart';
import '../models/transaction.dart';
import '../widgets/summary_cards.dart';
import '../widgets/step_line_chart.dart';
import '../widgets/timeline_list.dart';
import '../modals/transfer_calculations_modal.dart';
import '../modals/month_review_modal.dart';
import '../theme/app_colors.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../engine/plan_insights.dart';
import '../modals/pay_with_undo.dart';
import '../modals/transaction_detail_modal.dart' show canEditTransaction, openEditTransaction;
import '../widgets/plan_glance.dart';
import '../widgets/irregular_dashboard.dart';
import '../engine/income_engine.dart';
import '../widgets/web_icons.dart';
import '../widgets/glass.dart';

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
    final activeSafetyFloor = isFilteringAccount ? selectedAccount!.minimumBalance : month.safetyFloor;

    final now = DateTime.now();
    String iso(int y, int m, int d) => '$y-${m.toString().padLeft(2, '0')}-${d.toString().padLeft(2, '0')}';
    final realToday = iso(now.year, now.month, now.day);
    final monthYear = month.year;
    final monthNum = month.month;
    final periodStart = month.raw['startDate'] as String? ?? iso(monthYear, monthNum, 1);
    final periodEnd = month.raw['endDate'] as String? ?? iso(monthYear, monthNum, DateTime(monthYear, monthNum + 1, 0).day);
    final isCurrentMonth = !month.isClosed && realToday.compareTo(periodStart) >= 0 && realToday.compareTo(periodEnd) <= 0;
    // The engine counts a salary cycle from its first day, so take today's day from it
    final engineDay = _unifiedSimulation(budget).currentDay;
    final currentDay = engineDay != null ? (engineDay >= 1 ? engineDay : null) : (isCurrentMonth ? now.day : null);

    int? salaryCreditDay;
    final salaryCreditedDate = month.salaryCreditedDate;
    if (salaryCreditedDate != null) {
      salaryCreditDay = getRelativeDay(salaryCreditedDate, monthYear, monthNum);
    }
    salaryCreditDay ??= month.incomeCreditDay;

    final sv = activeSimulation.safeVelocity;
    final verdict = getMonthVerdict(
      lowestBalance: upcomingLow(activeSimulation, currentDay),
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

    // The month in full (web's Details), shown at the top of the month review.
    void openReview() => showMonthReviewModal(
          context,
          month: month,
          simulation: activeSimulation,
          safetyFloor: activeSafetyFloor,
          currencySymbol: currencySymbol,
          accountId: isFilteringAccount ? selectedAccount!.id : null,
          planDetails: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              DetailedKpiGrid(
                incomeAmount: activeSimulation.totalIncome,
                incomeCreditDay: month.incomeCreditDay,
                isSalaryCredited: month.isSalaryCredited,
                salaryCreditedDate: salaryCreditedDate,
                // The engine's total already holds paid and planned spending (web's simulation.totalExpenses).
                totalExpenses: activeSimulation.totalPlannedExpenses,
                events: activeEvents ?? activeSimulation.allEvents,
                lowestBalance: activeSimulation.lowestBalance,
                lowestDate: activeSimulation.lowestDate ??
                    (activeSimulation.days.isNotEmpty
                        ? activeSimulation.days.firstWhere((d) => d.day == activeSimulation.lowestBalanceDay, orElse: () => activeSimulation.days.first).date
                        : ''),
                safetyFloor: activeSafetyFloor,
                currencySymbol: currencySymbol,
              ),
              const SizedBox(height: 12),
              // 4. Cashflow Trajectory Chart (Curved Spline). Own layer, so
              // scrolling the page doesn't repaint it (upgrade plan 2.9).
              RepaintBoundary(
                child: StepLineChartWidget(
                  simulation: activeSimulation,
                  safetyFloor: activeSafetyFloor,
                  daysInMonth: activeSimulation.days.isNotEmpty ? activeSimulation.days.length : 30,
                  currentDay: currentDay,
                  salaryCreditDay: salaryCreditDay,
                  currencySymbol: currencySymbol,
                ),
              ),
              const SizedBox(height: 12),
              AllowancePaceMeter(
                unplannedAllowance: activeSimulation.unplannedAllowance,
                totalUnplannedSpent: activeSimulation.totalUnplannedSpent,
                daysElapsed: activeSimulation.daysElapsed ?? _unifiedSimulation(budget).daysElapsed ?? 1,
                daysInMonth: activeSimulation.daysInMonth ??
                    _unifiedSimulation(budget).daysInMonth ??
                    (activeSimulation.days.isNotEmpty ? activeSimulation.days.length : 30),
                currencySymbol: currencySymbol,
              ),
          ]),
        );

    return Scaffold(
      body: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: EdgeInsets.fromLTRB(10, 2, 10, MediaQuery.paddingOf(context).bottom + 16), // clears the dock
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Web's "Move your balance into a bank account" banner: only a user with no accounts can need it
              if (budget.bankAccountModels.isEmpty && budget.walletModels.isEmpty)
                MoveBalanceBanner(todayBalance: _unifiedSimulation(budget).todaysBalance),
              // 1. Account Filter Pill Track (Horizontal Scroll)
              _buildAccountFilterBar(budget, isDark, border, text, textSecondary, currencySymbol),
              const SizedBox(height: 10),

              // 2. Isolated Account Notification Banner (if filtered)
              if (isFilteringAccount) ...[
                _buildIsolatedAccountBanner(
                  selectedAccount!,
                  activeSafetyFloor,
                  activeSimulation.closingBalance,
                  currencySymbol,
                  isDark,
                  border,
                  text,
                  textSecondary,
                ),
                const SizedBox(height: 12),
              ],

              // 3. At a glance (web's .plan-glance): one number, where today's
              // money is promised, and what's due. The rest is behind Details.
              MonthHealthHero(
                rate: activeSimulation.safeVelocity.safeDailyAmount,
                daysLeft: activeSimulation.safeVelocity.remainingDays,
                verdict: verdict,
                balances: [for (final d in activeSimulation.days) d.closingBalance],
                currentDay: currentDay,
                currencySymbol: currencySymbol,
                detailsOpen: false,
                onToggleDetails: openReview,
              ),
              const SizedBox(height: 12),
              CashAllocationBar(
                todayBalance: activeSimulation.todaysBalance,
                allocation: buildCashAllocation(
                  todayBalance: activeSimulation.todaysBalance,
                  committedUpcomingItems: sv.committedUpcomingItems,
                  safetyFloor: activeSafetyFloor,
                  goalReserve: sv.goalReserve,
                  heldReserve: sv.heldReserve,
                  cardReserve: sv.cardReserve,
                  freeSurplus: sv.freeSurplus,
                ),
                currencySymbol: currencySymbol,
              ),
              if (!isFilteringAccount && activeSimulation.unbilledCards != null) ...[
                const SizedBox(height: 12),
                UnbilledCardsNotice(unbilled: activeSimulation.unbilledCards!, currencySymbol: currencySymbol),
              ],
              if (upcomingToday != null) ...[
                const SizedBox(height: 12),
                DueSoonCard(
                  events: activeSimulation.allEvents,
                  today: upcomingToday,
                  currencySymbol: currencySymbol,
                  onPay: (e) => _payUpcoming(context, e, realToday, selectedAccount?.id),
                ),
              ],
              const SizedBox(height: 12),

              // 6. Interactive Timeline Card
              TimelineListWidget(
                simulation: activeSimulation,
                safetyFloor: activeSafetyFloor,
                currentDay: currentDay,
                currencySymbol: currencySymbol,
                headerTrailing: _DetailsButton(onTap: openReview),
                periodStart: periodStart,
                periodEnd: periodEnd,
                events: activeEvents,
                accountNames: {
                  ...budget.accountNamesById,
                  for (final c in budget.simulatedCards) c.account.id: c.account.name,
                },
                accountName: isFilteringAccount ? selectedAccount!.name : null,
                accountIsWallet: selectedAccount?.kind == AccountKind.wallet,
                onPay: (e) => _payUpcoming(context, e, realToday, selectedAccount?.id),
                onEdit: (e) {
                  for (final t in budget.transactionModels) {
                    if (t.id == e.transactionId && canEditTransaction(t)) {
                      openEditTransaction(context, t);
                      return;
                    }
                  }
                },
              ),
            ],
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
      body: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.fromLTRB(10, 2, 10, MediaQuery.paddingOf(context).bottom + 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          _buildAccountFilterBar(budget, isDark, border, text, textSecondary, currencySymbol),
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

  Widget _buildAccountFilterBar(
    BudgetProvider budget,
    bool isDark,
    Color border,
    Color text,
    Color textSecondary,
    String currencySymbol,
  ) {
    final accounts = [
      for (final b in budget.bankAccountModels) (b, WebIcons.buildingLibrary, 'Bank'),
      for (final w in budget.walletModels) (w, WebIcons.wallet, 'Wallet'),
    ];
    if (accounts.isEmpty) return const SizedBox.shrink();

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

    return SizedBox(
      height: 38,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          _buildFilterPill(id: 'all', label: 'All', amount: all, currencySymbol: currencySymbol),
          for (final (a, icon, fallback) in accounts) ...[
            const SizedBox(width: 6),
            Builder(builder: (_) {
              final bal = todayOf(a);
              return _buildFilterPill(
                id: a.id,
                label: a.name.isEmpty ? fallback : a.name,
                amount: bal,
                icon: icon,
                hasBreach: bal != null && bal < a.minimumBalance,
                headroom: a.minimumBalance > 0 && bal != null ? getHeadroom(bal, a.minimumBalance) : null,
                currencySymbol: currencySymbol,
              );
            }),
          ],
        ],
      ),
    );
  }

  /// web's `.account-filter-pill`: surface pill, the selected one inverted
  /// (text colour background), with a 2 px headroom bar along the bottom.
  Widget _buildFilterPill({
    required String id,
    required String label,
    int? amount,
    WebIconData? icon,
    bool hasBreach = false,
    Headroom? headroom,
    String currencySymbol = kDefaultCurrencySymbol,
  }) {
    final p = context.palette;
    final isSelected = _selectedAccountId == id;
    final fg = isSelected ? p.bg : p.textSecondary;
    final headroomColour = switch (headroom?.status) { 'breached' => p.bad, 'warning' => p.warn, _ => p.good };
    return Semantics(
      selected: isSelected,
      button: true,
      child: Material(
        color: isSelected ? p.text : p.glassFill,
        shape: StadiumBorder(side: BorderSide(color: isSelected ? p.text : (hasBreach ? p.bad : p.border))),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => setState(() => _selectedAccountId = id),
          child: Stack(children: [
            Container(
              constraints: const BoxConstraints(minHeight: 34),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (icon != null) ...[WebIcon(icon, size: 12, color: fg), const SizedBox(width: 6)],
                Text(label,
                    style: AppTypography.inter(
                        fontSize: 12, fontWeight: isSelected ? FontWeight.w600 : FontWeight.w500, color: fg)),
                if (amount != null) ...[
                  const SizedBox(width: 6),
                  Opacity(
                    opacity: isSelected ? 1 : 0.8,
                    child: Text(formatCurrencyWhole(amount, symbol: currencySymbol),
                        style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w700, color: fg)),
                  ),
                ],
                if (hasBreach) ...[const SizedBox(width: 6), WebIcon(WebIcons.alertTriangle, size: 10, color: p.bad)],
              ]),
            ),
            if (headroom != null)
              Positioned(
                left: 0,
                bottom: 0,
                right: 0,
                child: FractionallySizedBox(
                  alignment: Alignment.centerLeft,
                  widthFactor: headroom.ratio < 0.06 ? 0.06 : headroom.ratio,
                  child: Container(height: 2, color: headroomColour),
                ),
              ),
          ]),
        ),
      ),
    );
  }

  Widget _buildIsolatedAccountBanner(
    Account account,
    int safetyFloor,
    int endingBalance,
    String currencySymbol,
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
                  account.kind == AccountKind.wallet ? WebIcons.wallet : WebIcons.buildingLibrary,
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
                          text: account.name,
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

/// "Details ›" at the right of the Timeline heading: opens the month review.
class _DetailsButton extends StatelessWidget {
  const _DetailsButton({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final muted = context.palette.textSecondary;
    return Semantics(
      button: true,
      excludeSemantics: true,
      label: 'Details',
      onTap: onTap,
      child: InkWell(
        key: const Key('plan-details-toggle'),
        onTap: onTap,
        borderRadius: BorderRadius.circular(8),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 48, minWidth: 48),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 4),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text('Details', style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: muted)),
              const SizedBox(width: 4),
              Text('›', style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: muted)),
            ]),
          ),
        ),
      ),
    );
  }
}
