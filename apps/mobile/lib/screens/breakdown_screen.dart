import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/still_scroll_view.dart';
import '../widgets/breakdown_charts.dart';
import '../widgets/category_rows.dart';
import '../widgets/switcher.dart';
import '../widgets/spending_calendar.dart';
import '../widgets/tab_states.dart';
import '../widgets/web_icons.dart';

/// What is still to come in the month open on Plan, from its simulation.
typedef PlanAhead = ({int billsLeft, int lowestBalance, String? lowestDate, int safetyFloor, int endBalance, bool isCycle, bool isWaiting});

enum _View { day, month, year }

/// Plan's Details, as web's BreakdownSheet: how money moved by day, month and
/// year, each next to the period before. The figures come from the server.
class BreakdownScreen extends StatefulWidget {
  const BreakdownScreen({
    super.key,
    required this.monthKey,
    required this.currencySymbol,
    this.accountId,
    this.accountName,
    this.isCard = false,
    this.cardPlanned = 0,
    this.plan,
    this.allowance,
  });

  /// The month open on Plan, '2026-11'.
  final String monthKey;
  final String currencySymbol;

  /// The account Plan is filtered to: everything here then covers only it.
  final String? accountId, accountName;

  /// The account is a credit card, so it has payments and an amount owed, not cash.
  final bool isCard;

  /// Planned on that card in the Plan month and not owed yet.
  final int cardPlanned;
  final PlanAhead? plan;

  /// Plan's own allowance meter for its month, shown under Day.
  final Widget? allowance;

  @override
  State<BreakdownScreen> createState() => _BreakdownScreenState();
}

class _BreakdownScreenState extends State<BreakdownScreen> {
  static const _chartMonths = 12;

  Breakdown? _data;
  bool _failed = false;
  _View _view = _View.month;
  late String _monthKey = widget.monthKey;
  String? _yearKey;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final data = await context.read<BudgetProvider>().api.getBreakdown(accountId: widget.accountId, isCard: widget.isCard);
      if (mounted) setState(() => _data = data);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  bool get _isAccount => widget.accountId != null;
  bool get _isCard => widget.isCard;
  String get _symbol => widget.currencySymbol;
  String _money(int v) => formatCurrencyWhole(v, symbol: _symbol);

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final months = _data?.months ?? const <BreakdownPeriod>[], years = _data?.years ?? const <BreakdownPeriod>[];
    final month = months.where((m) => m.key == _monthKey).firstOrNull ?? months.lastOrNull;
    final year = years.where((y) => y.key == _yearKey).firstOrNull ?? years.where((y) => y.year == month?.year).firstOrNull ?? years.lastOrNull;
    final isYear = _view == _View.year;
    final isPlanMonth = month == null || month.key == widget.monthKey;

    final content = <Widget>[
      if (_failed)
        BreakdownCard(
          child: Row(children: [
            Expanded(child: Text('Could not load your history.', style: AppTypography.inter(fontSize: 13, color: p.textSecondary))),
            TextButton(
              onPressed: () {
                setState(() => _failed = false);
                _load();
              },
              child: const Text('Retry'),
            ),
          ]),
        )
      else if (_data == null)
        const _Loading()
      else if (month == null)
        BreakdownCard(child: Text('No entries yet', style: AppTypography.inter(fontSize: 13, color: p.textSecondary)))
      else
        ...switch (_view) {
          _View.day => _day(month),
          _View.month => _month(month, months, isPlanMonth),
          _View.year => _year(year!, years, months),
        },
      // Needs no history, so it shows even when that could not load
      if (_view == _View.day && isPlanMonth) ?widget.allowance,
    ];

    return Scaffold(
      body: SafeArea(
        child: StillScrollView.sections(
          padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
          sections: [
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton(
                key: const ValueKey('breakdown-back'),
                onPressed: () => Navigator.of(context).pop(),
                style: TextButton.styleFrom(foregroundColor: p.accent, padding: const EdgeInsets.symmetric(horizontal: 4), minimumSize: const Size(48, 48)),
                child: Text('‹ Plan', style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.accent)),
              ),
            ),
            Semantics(header: true, child: Text('Details', style: AppTypography.inter(fontSize: 28, fontWeight: FontWeight.w700, color: p.text))),
            const SizedBox(height: 12),
            Switcher(
              semanticsLabel: 'Period',
              tabs: const [SwitcherTab(label: 'Day'), SwitcherTab(label: 'Month'), SwitcherTab(label: 'Year')],
              index: _view.index,
              onTap: (i) => setState(() => _view = _View.values[i]),
            ),
            if (month != null)
              isYear
                  ? _stepper(p, years, year!, year.key, 'Year', (k) => _yearKey = k)
                  : _stepper(p, months, month, monthName(month, withYear: true), 'Month', (k) => _monthKey = k)
            else
              const SizedBox(height: 12),
            for (final (i, w) in content.indexed) ...[if (i > 0) const SizedBox(height: 12), w],
          ],
        ),
      ),
    );
  }

  /// ‹ Dec 2026 › and what every arrow is measured against.
  Widget _stepper(AppPalette p, List<BreakdownPeriod> list, BreakdownPeriod shown, String title, String unit, void Function(String) pick) {
    final i = list.indexOf(shown);
    final c = shown.comparison;
    final against = c == null
        ? null
        : c.start != null
            ? 'vs ${formatDisplayDate(c.start, includeWeekday: false)} – ${formatDisplayDate(c.end, includeWeekday: false)}'
            : 'vs ${c.key}${c.isSameDays ? ', same days' : ''}';
    Widget step(String label, WebIconData icon, int to) => IconButton(
          tooltip: label,
          constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
          onPressed: to < 0 || to >= list.length ? null : () => setState(() => pick(list[to].key)),
          icon: WebIcon(icon, size: 16, color: to < 0 || to >= list.length ? p.borderStrong : p.textSecondary),
        );
    return Wrap(
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Row(mainAxisSize: MainAxisSize.min, children: [
          step('$unit before', WebIcons.chevronLeft, i - 1),
          Semantics(liveRegion: true, child: Text(title, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text))),
          step('$unit after', WebIcons.chevronRight, i + 1),
        ]),
        MetaText([?widget.accountName, ?against].join(' · ')),
      ],
    );
  }

  /// Stat cards two by two, each pair the same height.
  Widget _stats(List<StatCard> cards) => Column(children: [
        for (var i = 0; i < cards.length; i += 2) ...[
          if (i > 0) const SizedBox(height: 8),
          IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Expanded(child: cards[i]),
              const SizedBox(width: 8),
              Expanded(child: cards[i + 1]),
            ]),
          ),
        ],
      ]);

  /// The four headline figures, the same for a month and a year.
  Widget _headline(BreakdownPeriod period, List<BreakdownPeriod> history, String? against) {
    StatCard stat(String label, String key, {Tone tone = Tone.accent, bool upIsGood = true, String? note, List<(String, String)> facts = const []}) => StatCard(
          label: label,
          value: _money(period[key]),
          delta: DeltaText(period.comparison?[key], symbol: _symbol, upIsGood: upIsGood, against: against),
          note: note,
          facts: facts.isEmpty ? null : facts,
          trend: [for (final h in history) h[key]],
          tone: tone,
        );
    return _stats([
      if (_isCard) ...[
        stat('Spent', 'spent', tone: Tone.out, upIsGood: false),
        stat('Paid in', 'moneyIn', tone: Tone.moneyIn),
        stat('Owed', 'endBalance', upIsGood: false, facts: [
          if (widget.cardPlanned > 0 && period.month > 0 && period.key == widget.monthKey) ('Planned', _money(widget.cardPlanned)),
        ]),
        if (period.month > 0)
          stat('Everyday per day', 'perDay', tone: Tone.out, upIsGood: false)
        else
          period.wholeMonths > 0
              ? StatCard(label: 'Typical month', value: _money(period['averageSpent']), note: 'spent')
              : const StatCard(label: 'Typical month', value: '–', note: 'No full month yet'),
      ] else if (_isAccount) ...[
        stat('Money in', 'moneyIn', tone: Tone.moneyIn),
        stat('Money out', 'moneyOut', tone: Tone.out, upIsGood: false),
        stat('Spent', 'spent', tone: Tone.out, upIsGood: false),
        stat('Balance', 'endBalance'),
      ] else ...[
        stat('Income', 'income', tone: Tone.moneyIn),
        stat('Spent', 'spent', tone: Tone.out, upIsGood: false),
        _saved(period, history),
        stat('Net cash', 'endBalance'),
      ],
    ]);
  }

  /// How far net worth moved from the close before, and where the month is heading.
  StatCard _saved(BreakdownPeriod period, List<BreakdownPeriod> history) {
    final from = period.savedFrom, saved = period['saved'];
    final key = from?.key;
    final close = key == null ? null : '${period.month > 0 ? monthNameOf(key) : key.substring(0, 4)} close';
    final pct = from == null || from.balance <= 0 ? 0 : (saved / from.balance * 100).round();
    final projected = period.projectedSaved;
    return StatCard(
      label: 'Saved',
      value: _money(saved),
      delta: from == null || key == null
          ? null
          // Below half a percent it shows the amount
          : DeltaText(Change(previous: from.balance, diff: saved, pct: pct == 0 ? null : pct), symbol: _symbol, against: close),
      facts: [
        if (projected != null) ('Projected', _money(projected)),
      ],
      trend: [for (final h in history) h['saved']],
    );
  }

  List<Widget> _month(BreakdownPeriod month, List<BreakdownPeriod> months, bool isPlanMonth) {
    final at = months.indexOf(month);
    // The latest twelve, or the twelve up to an older month
    final end = at >= months.length - _chartMonths ? months.length : at + 1;
    final against = month.comparison == null ? null : monthNameOf(month.comparison!.key);
    final plan = isPlanMonth ? widget.plan : null;
    return [
      _headline(month, months.sublist(math.max(0, at - _chartMonths + 1), at + 1), against),
      MonthBars(
        months: months.sublist(math.max(0, end - _chartMonths), end),
        isAccount: _isAccount,
        isCard: _isCard,
        selectedKey: month.key,
        onSelect: (k) => setState(() => _monthKey = k),
        symbol: _symbol,
      ),
      PaceLines(key: ValueKey('pace-${month.key}'), month: month, symbol: _symbol),
      if (_hasCategories(month)) CategoryRows(key: ValueKey('categories-${month.key}'), period: month, isYear: false, against: against, symbol: _symbol, accountId: widget.accountId),
      if (!_isCard) IncomeSplit(period: month, against: against, symbol: _symbol),
      if (month.repeating.isNotEmpty) RepeatingBills(bills: month.repeating, symbol: _symbol),
      if (_isAccount && !_isCard)
        FactList(title: 'Cashflow', facts: [
          (label: 'In minus out', value: _money(month['moneyIn'] - month['moneyOut']), note: null, isBad: month['moneyIn'] < month['moneyOut']),
          (label: 'Transfers in', value: _money(month['transferIn']), note: null, isBad: false),
          (label: 'Transfers out', value: _money(month['transferOut']), note: null, isBad: false),
        ]),
      if (month.suggestedEveryday case final v?)
        FactList(title: 'Suggested for next month', facts: [(label: 'Everyday spending', value: _money(v), note: null, isBad: false)]),
      if (plan != null)
        FactList(title: plan.isCycle ? 'Until the next salary' : 'Rest of this month', facts: [
          (label: 'Still to pay', value: _money(plan.billsLeft), note: null, isBad: false),
          // How far these go is not known while the salary is awaited
          if (!plan.isWaiting) (
            label: 'Lowest balance',
            value: _money(plan.lowestBalance),
            note: plan.lowestDate == null ? null : formatDisplayDate(plan.lowestDate, includeWeekday: false),
            isBad: plan.lowestBalance < plan.safetyFloor,
          ),
          if (!plan.isWaiting) (label: plan.isCycle ? 'Balance before salary' : 'Month-end balance', value: _money(plan.endBalance), note: null, isBad: false),
        ]),
      if (!_isCard && context.read<BudgetProvider>().userSettings['aiAssistantEnabled'] == true)
        _Insight(key: ValueKey('insight-${month.key}'), month: month, accountId: widget.accountId),
    ];
  }

  bool _hasCategories(BreakdownPeriod period) => period.categories.any((c) => c.amount > 0 || (c.previous ?? 0) > 0);

  List<Widget> _day(BreakdownPeriod month) {
    final c = month.comparison;
    final against = c == null ? null : monthNameOf(c.key);
    final data = _data!, biggest = month.biggestDay;
    DeltaText delta(String key, {bool upIsGood = false, bool isMoney = true}) =>
        DeltaText(c?[key], symbol: _symbol, upIsGood: upIsGood, isMoney: isMoney, against: against);
    return [
      _stats([
        if (month.isRunning) ...[
          StatCard(label: 'Today', value: _money(data.today), note: 'everyday'),
          StatCard(
            label: 'Last 7 days',
            value: _money(data.last7),
            delta: DeltaText(data.last7Change, symbol: _symbol, upIsGood: false, against: 'the 7 days before'),
            note: data.last7Change == null ? null : '7 days before',
          ),
        ] else ...[
          StatCard(label: 'Everyday spending', value: _money(month['everyday']), delta: delta('everyday')),
          StatCard(label: 'Biggest day', value: _money(biggest?.amount ?? 0), note: biggest == null ? null : formatDisplayDate(biggest.date)),
        ],
        StatCard(label: 'Everyday per day', value: _money(month['perDay']), delta: delta('perDay')),
        StatCard(label: 'No-spend days', value: '${month['noSpendDays']}', delta: delta('noSpendDays', upIsGood: true, isMoney: false)),
      ]),
      SpendingCalendar(key: ValueKey('calendar-${month.key}'), month: month, symbol: _symbol, accountId: widget.accountId),
      DayBars(key: ValueKey('days-${month.key}'), month: month, symbol: _symbol),
      if (month.weekdays.any((v) => (v ?? 0) > 0)) WeekdayBars(weekdays: month.weekdays, symbol: _symbol),
    ];
  }

  List<Widget> _year(BreakdownPeriod year, List<BreakdownPeriod> years, List<BreakdownPeriod> months) {
    final against = year.comparison?.key;
    Fact fact(String label, String value) => (label: label, value: value, note: null, isBad: false);
    return [
      _headline(year, years.sublist(0, years.indexOf(year) + 1), against),
      MonthBars(
        months: year.months,
        isAccount: _isAccount,
        isCard: _isCard,
        selectedKey: null,
        onSelect: (k) {
          if (!months.any((m) => m.key == k)) return;
          setState(() {
            _monthKey = k;
            _view = _View.month;
          });
        },
        symbol: _symbol,
      ),
      if (year.months.length >= 2)
        BalanceLine(key: ValueKey('balance-${year.key}'), title: _isCard ? 'Owed' : _isAccount ? 'Balance' : 'Net cash', months: year.months, symbol: _symbol),
      if (_hasCategories(year)) CategoryRows(key: ValueKey('categories-${year.key}'), period: year, isYear: true, against: against, symbol: _symbol, accountId: widget.accountId),
      if (!_isCard) IncomeSplit(period: year, against: against, symbol: _symbol),
      if (year.wholeMonths > 0)
        FactList(title: 'Typical month', facts: [
          if (!_isCard) fact('Spent', _money(year['averageSpent'])),
          if (!_isAccount) fact('Left over', _money(year['averageSaved'])),
          if (!_isAccount && year.bestMonth != null) fact('Most left over', monthNameOf(year.bestMonth!)),
          if (year.costliestMonth != null) fact('Spent the most', monthNameOf(year.costliestMonth!)),
        ]),
      MonthTable(months: year.months, isAccount: _isAccount, isCard: _isCard, symbol: _symbol),
    ];
  }
}

/// The assistant's words on a month, asked for with a tap: each answer is a call to it.
class _Insight extends StatefulWidget {
  const _Insight({super.key, required this.month, this.accountId});
  final BreakdownPeriod month;
  final String? accountId;

  @override
  State<_Insight> createState() => _InsightState();
}

class _InsightState extends State<_Insight> {
  bool _busy = false, _failed = false;
  String? _text;

  Future<void> _ask() async {
    setState(() => _busy = true);
    try {
      final m = widget.month;
      final r = await context.read<BudgetProvider>().api.getMonthEndReview(m.year, m.month, accountId: widget.accountId);
      final text = '${r['aiExplanation'] ?? ''}';
      if (mounted) setState(() => _text = text.isEmpty ? 'No insight' : text);
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _failed = true;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    if (_text case final text?) {
      return BreakdownCard(
        title: "Assistant's insight",
        child: Text(text, style: AppTypography.inter(fontSize: 13, height: 1.5, color: p.textSecondary)),
      );
    }
    return Wrap(spacing: 12, crossAxisAlignment: WrapCrossAlignment.center, children: [
      OutlinedButton(onPressed: _busy ? null : _ask, child: Text(_failed && !_busy ? 'Try again' : "Assistant's insight")),
      if (_failed && !_busy) Text('Could not load.', style: AppTypography.inter(fontSize: 13, color: p.textSecondary)),
    ]);
  }
}

class _Loading extends StatelessWidget {
  const _Loading();

  @override
  Widget build(BuildContext context) => Semantics(
        label: 'Loading',
        liveRegion: true,
        child: const ExcludeSemantics(
          child: SkeletonPulse(
            child: Column(children: [
              Row(children: [Expanded(child: SkeletonBlock(height: 110)), SizedBox(width: 8), Expanded(child: SkeletonBlock(height: 110))]),
              Row(children: [Expanded(child: SkeletonBlock(height: 110)), SizedBox(width: 8), Expanded(child: SkeletonBlock(height: 110))]),
              SkeletonBlock(height: 240),
            ]),
          ),
        ),
      );
}
