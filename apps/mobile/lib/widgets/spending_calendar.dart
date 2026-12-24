import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import '../theme/app_typography.dart';
import 'breakdown_charts.dart';

const _levels = 4;

/// 0 for a day without spending, then 1 to 4 by rank, so one rent day does not
/// wash out the rest (web's shadeLevels).
List<int> shadeLevels(List<int> totals) {
  final spent = totals.where((v) => v > 0).toList();
  return [for (final v in totals) v > 0 ? (_levels * spent.where((o) => o <= v).length / spent.length).ceil() : 0];
}

/// The month as a calendar shaded by each day's spending, as web's
/// SpendingCalendar.jsx. A tap lists that day's entries.
class SpendingCalendar extends StatefulWidget {
  const SpendingCalendar({super.key, required this.month, required this.symbol, this.accountId});
  final BreakdownPeriod month;
  final String symbol;
  final String? accountId;

  @override
  State<SpendingCalendar> createState() => _SpendingCalendarState();
}

class _SpendingCalendarState extends State<SpendingCalendar> {
  late final List<int> _totals = [for (final (i, v) in widget.month.everydayByDay.indexed) v + widget.month.billsByDay[i]];
  late final List<int> _shades = shadeLevels(_totals);
  late int _picked = widget.month.isRunning ? _totals.length - 1 : _totals.indexOf(_totals.reduce(math.max));
  List<BreakdownEntry>? _entries;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final m = widget.month;
      final list = await context.read<BudgetProvider>().api.getBreakdownEntries(m.year, m.month, accountId: widget.accountId);
      if (mounted) setState(() => _entries = list);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  String _money(int v) => formatCurrencyWhole(v, symbol: widget.symbol);

  TextStyle _text(double size, Color color, [FontWeight weight = FontWeight.w400]) =>
      AppTypography.inter(fontSize: size, fontWeight: weight, color: color).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  Color _shade(AppPalette p, int level) => switch (level) {
        0 => p.surfaceSubtle,
        1 => Color.lerp(p.surface, p.indigo, 0.18)!,
        2 => Color.lerp(p.surface, p.indigo, 0.38)!,
        3 => Color.lerp(p.surface, p.indigo, 0.62)!,
        _ => Theme.of(context).brightness == Brightness.dark ? AppTokens.darkIndigoInk : AppTokens.lightIndigoInk,
      };

  @override
  Widget build(BuildContext context) {
    final p = context.palette, m = widget.month;
    final first = DateTime.parse('${m.start}T00:00:00Z').weekday - 1;
    final weeks = ((first + m.lengthDays) / 7).ceil();
    return BreakdownCard(
      title: 'Spending calendar',
      meta: [
        ExcludeSemantics(
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            const MetaText('Less'),
            const SizedBox(width: 6),
            for (var i = 1; i <= _levels; i++)
              Container(
                width: 10,
                height: 10,
                margin: const EdgeInsets.only(right: 4),
                decoration: BoxDecoration(color: _shade(p, i), borderRadius: BorderRadius.circular(2)),
              ),
            const SizedBox(width: 2),
            const MetaText('More'),
          ]),
        ),
      ],
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        // The cells keep their size, so their text grows only a little
        MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.3,
          child: Column(children: [
            ExcludeSemantics(
              child: Row(children: [
                for (final d in const ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
                  Expanded(child: Text(d, textAlign: TextAlign.center, maxLines: 1, style: _text(11, p.textMuted))),
              ]),
            ),
            const SizedBox(height: 4),
            for (var w = 0; w < weeks; w++)
              Row(children: [
                for (var d = 0; d < 7; d++) Expanded(child: _cell(p, w * 7 + d - first)),
              ]),
          ]),
        ),
        const SizedBox(height: 14),
        _day(p),
      ]),
    );
  }

  Widget _cell(AppPalette p, int i) {
    final m = widget.month;
    if (i < 0 || i >= m.lengthDays) return const SizedBox(height: 50);
    final date = addDays(m.start, i);
    final number = int.parse(date.substring(8));
    final crossesMonths = m.start.substring(0, 7) != addDays(m.start, m.lengthDays - 1).substring(0, 7);
    final label = crossesMonths && (i == 0 || number == 1) ? formatDisplayDate(date, includeWeekday: false) : '$number';
    final isAhead = i >= _totals.length, isToday = m.isRunning && i == _totals.length - 1;
    final level = isAhead ? 0 : _shades[i];
    final ink = isAhead
        ? p.textMuted
        : switch (level) { 0 => p.textSecondary, 4 => p.surface, _ => p.text };
    Widget line(String text, Alignment at, FontWeight weight) =>
        SizedBox(width: double.infinity, child: FittedBox(fit: BoxFit.scaleDown, alignment: at, child: Text(text, style: _text(11, ink, weight))));
    final cell = Container(
      height: 50,
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(9),
        border: Border.all(width: 2, color: i == _picked ? p.text : Colors.transparent),
      ),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 3),
        decoration: BoxDecoration(color: isAhead ? null : _shade(p, level), borderRadius: BorderRadius.circular(6)),
        child: Column(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
          Flexible(child: line(label, Alignment.centerLeft, isToday ? FontWeight.w800 : FontWeight.w400)),
          if (!isAhead && _totals[i] > 0) Flexible(child: line(formatCompactCurrency(_totals[i], symbol: ''), Alignment.centerRight, FontWeight.w600)),
        ]),
      ),
    );
    if (isAhead) return cell;
    return Semantics(
      button: true,
      selected: i == _picked,
      label: '${formatDisplayDate(date)}${isToday ? ', today' : ''}: ${_money(_totals[i])}',
      excludeSemantics: true,
      onTap: () => setState(() => _picked = i),
      child: GestureDetector(
        key: ValueKey('calendar-$date'),
        behavior: HitTestBehavior.opaque,
        onTap: () => setState(() => _picked = i),
        child: cell,
      ),
    );
  }

  /// The picked day: its date, its spending and what was entered.
  Widget _day(AppPalette p) {
    final date = addDays(widget.month.start, _picked);
    final entries = _entries?.where((e) => e.date == date).toList();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Row(children: [
        Expanded(child: Text(formatDisplayDate(date), style: _text(13, p.text, FontWeight.w600))),
        Text(_money(_totals[_picked]), style: _text(13, p.text, FontWeight.w700)),
      ]),
      const SizedBox(height: 8),
      if (_failed)
        Row(children: [
          const Expanded(child: MetaText('Could not load entries.')),
          TextButton(
            onPressed: () {
              setState(() => _failed = false);
              _load();
            },
            child: const Text('Retry'),
          ),
        ])
      else if (entries != null && entries.isEmpty)
        const MetaText('No entries')
      else
        for (final e in entries ?? const <BreakdownEntry>[]) _entry(p, e),
    ]);
  }

  Widget _entry(AppPalette p, BreakdownEntry e) {
    final isIn = e.amount > 0 && !e.isMove;
    return MergeSemantics(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 9),
        decoration: BoxDecoration(border: Border(top: BorderSide(color: p.borderSubtle))),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(e.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _text(13, p.text)),
              if (e.category != e.name) MetaText(e.category),
            ]),
          ),
          const SizedBox(width: 12),
          Text(
            '${isIn ? '+' : ''}${formatCurrency(e.amount.abs(), symbol: widget.symbol)}',
            style: _text(13, isIn ? p.goodInk : p.text, FontWeight.w600),
          ),
        ]),
      ),
    );
  }
}
