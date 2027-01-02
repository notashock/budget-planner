import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../models/wealth.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart';
import 'breakdown_charts.dart';
import 'category_rows.dart';
import 'glass.dart';
import 'plan_glance.dart';
import 'tab_states.dart';
import 'web_icons.dart';
import 'wealth_sections.dart';

/// A month that is over, on Plan and Wealth (web's MonthPreview.jsx, ADR 0099). There is nothing
/// left to spend safely in it, so it shows what happened.

/// Loads for a [question] and again when it or the entries change; draws a wait, a retry or the answer.
class _Loaded<T> extends StatefulWidget {
  const _Loaded({super.key, required this.question, required this.load, required this.builder});
  final Object question;
  final Future<T> Function(BudgetProvider budget) load;
  final Widget Function(BuildContext context, T data) builder;

  @override
  State<_Loaded<T>> createState() => _LoadedState<T>();
}

class _LoadedState<T> extends State<_Loaded<T>> {
  T? _data;
  bool _failed = false;
  Object? _asked;

  Future<void> _load(Object asked) async {
    // Other entries of the same month keep the figures there are until the new ones come
    if (_asked case (final Object question, int _) when question != widget.question) _data = null;
    _asked = asked;
    _failed = false;
    T? data;
    try {
      data = await widget.load(context.read<BudgetProvider>());
    } catch (_) {
      // Said below
    }
    if (!mounted || asked != _asked) return;
    setState(() {
      _data = data ?? _data;
      _failed = data == null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final asked = (widget.question, context.select<BudgetProvider, int>((b) => b.dataVersion));
    if (asked != _asked) _load(asked);
    if (_data case final T data) return widget.builder(context, data);
    if (!_failed) {
      return Semantics(
        label: 'Loading',
        liveRegion: true,
        child: const ExcludeSemantics(
          child: SkeletonPulse(child: Column(children: [SkeletonBlock(height: 160), SkeletonBlock(height: 200)])),
        ),
      );
    }
    return BreakdownCard(
      child: Row(children: [
        Expanded(child: Text('Could not load this month.', style: AppTypography.inter(fontSize: 13, color: context.palette.textSecondary))),
        TextButton(onPressed: () => setState(() => _asked = null), child: const Text('Retry')),
      ]),
    );
  }
}

/// Where a month's income went. What was spent beyond it leaves nothing over.
List<({String key, String label, int amount})> incomeParts(BreakdownPeriod m) => [
      for (final part in [
        (key: 'committed', label: 'Bills', amount: m['bills']),
        (key: 'everyday', label: 'Everyday', amount: m['everyday']),
        (key: 'goals', label: 'Invested', amount: m['invested']),
        (key: 'free', label: 'Left over', amount: m['income'] - m['bills'] - m['everyday'] - m['invested']),
      ])
        if (part.amount > 0) part,
    ];

/// In place of "safe to spend" and "Due soon" on Plan.
class PlanPreview extends StatelessWidget {
  const PlanPreview({super.key, required this.monthKey, this.accountId, required this.symbol, required this.onOpenDetails});
  final String monthKey, symbol;
  final String? accountId;
  final VoidCallback onOpenDetails;

  @override
  Widget build(BuildContext context) => _Loaded<Breakdown>(
        question: '$monthKey $accountId',
        load: (budget) => budget.api.getBreakdown(accountId: accountId),
        builder: (context, data) {
          final month = data.months.where((m) => m.key == monthKey).firstOrNull;
          if (month == null) {
            return BreakdownCard(child: Text('No entries', style: AppTypography.inter(fontSize: 13, color: context.palette.textSecondary)));
          }
          final change = month.comparison;
          final against = change == null ? null : monthNameOf(change.key);
          final big = month.biggestDay;
          Fact fact(String label, int amount, {String? note, bool isBad = false}) =>
              (label: label, value: formatCurrencyWhole(amount, symbol: symbol), note: note, isBad: isBad);
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            _hero(context, month, against),
            if (month.categories.any((c) => c.amount > 0 || (c.previous ?? 0) > 0)) ...[
              const SizedBox(height: 12),
              CategoryRows(key: ValueKey('preview-$monthKey-$accountId'), period: month, isYear: false, against: against, symbol: symbol, accountId: accountId),
            ],
            const SizedBox(height: 12),
            FactList(title: 'In short', facts: [
              if (accountId != null) ...[fact('Money in', month['moneyIn']), fact('Money out', month['moneyOut'])],
              fact(accountId == null ? 'Closing net cash' : 'Closing balance', month['endBalance'], isBad: month['endBalance'] < 0),
              fact('Everyday a day', month['perDay']),
              if (big != null) fact('Biggest day', big.amount, note: formatDisplayDate(big.date, includeWeekday: false)),
              (label: 'No-spend days', value: '${month['noSpendDays']}', note: null, isBad: false),
            ]),
          ]);
        },
      );

  Widget _hero(BuildContext context, BreakdownPeriod month, String? against) {
    final p = context.palette;
    final small = AppTypography.inter(fontSize: 13, color: p.textSecondary);
    final parts = accountId == null && month['income'] > 0 ? incomeParts(month) : const <({String key, String label, int amount})>[];
    return Material(
      key: const ValueKey('plan-preview'),
      color: p.glassFill,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: p.glassEdge)),
      clipBehavior: Clip.antiAlias,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        MergeSemantics(
          child: Semantics(
            button: true,
            child: InkWell(
              key: const Key('plan-hero'),
              onTap: onOpenDetails,
              child: Stack(children: [
                PositionedDirectional(top: 14, end: 12, child: WebIcon(WebIcons.chevronRight, size: 16, color: p.textMuted)),
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: SizedBox(
                    width: double.infinity,
                    child: Column(children: [
                      Text(formatCurrencyWhole(month['spent'], symbol: symbol),
                          style: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, letterSpacing: -0.96, height: 1.05, color: p.text)),
                      const SizedBox(height: 4),
                      Wrap(alignment: WrapAlignment.center, crossAxisAlignment: WrapCrossAlignment.center, spacing: 6, children: [
                        Text('spent in ${monthNameOf(monthKey)}', style: small),
                        if (against != null) ...[
                          DeltaText(month.comparison?['spent'], symbol: symbol, upIsGood: false, against: against),
                          Text('vs $against', style: small),
                        ],
                      ]),
                    ]),
                  ),
                ),
              ]),
            ),
          ),
        ),
        if (parts.isNotEmpty) SplitBar(title: 'Income', name: 'Where the income went', total: month['income'], parts: [for (final x in parts) (key: x.key, label: x.label, amount: x.amount, lines: const [])], currencySymbol: symbol),
      ]),
    );
  }
}

/// In place of today's balance sheet on Wealth: holdings keep no history, so it is the month's own part.
class WealthPreview extends StatelessWidget {
  const WealthPreview({super.key, required this.year, required this.month});
  final int year, month;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 20),
        child: _Loaded<WealthMonth>(
          question: '$year-$month',
          load: (budget) => budget.api.getWealthMonth(year, month),
          builder: (context, data) {
            final close = data.close, split = data.month;
            if (close == null) return const AcctEmpty(label: 'No entries');
            final p = context.palette;
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              AcctLabel('Net cash on ${formatDisplayDate(close.on, includeWeekday: false)}'),
              const SizedBox(height: 4),
              Text(formatCurrencyWhole(close.netCash),
                  key: const ValueKey('wealth-preview'),
                  style: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, letterSpacing: -0.64, height: 1.1, color: p.text)),
              const SizedBox(height: 6),
              Text.rich(
                TextSpan(text: close.saved < 0 ? 'Down ' : 'Up ', children: [
                  TextSpan(
                      text: formatCurrencyWhole(close.saved.abs()), style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
                  TextSpan(text: ' in ${monthNameOf(data.key)}'),
                ]),
                style: AppTypography.inter(fontSize: 12, color: p.textMuted),
              ),
              const SizedBox(height: 20),
              if (split != null) WealthMonths(shownMonth: split, page: data),
              WealthChange(close),
            ]);
          },
        ),
      );
}
