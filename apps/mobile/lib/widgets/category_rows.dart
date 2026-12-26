import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'breakdown_charts.dart';
import 'springs.dart';
import 'web_icons.dart';

/// A month's or a year's categories, largest first, each with how its share of
/// spending moved, as web's CategoryRows.jsx. The mark on each bar is its share before. A tap on one lists its
/// entries. Give it a key for each period, so the entries go with the figures.
class CategoryRows extends StatefulWidget {
  const CategoryRows({super.key, required this.period, required this.isYear, required this.against, required this.symbol, this.accountId});
  final BreakdownPeriod period;
  final bool isYear;
  final String? against, accountId;
  final String symbol;

  @override
  State<CategoryRows> createState() => _CategoryRowsState();
}

class _CategoryRowsState extends State<CategoryRows> {
  static const _firstEntries = 10;

  String? _open, _allOf;
  bool _failed = false;
  List<BreakdownEntry>? _entries;

  List<CategoryAmount> get _categories => widget.period.categories;

  Future<void> _load() async {
    setState(() => _failed = false);
    try {
      final m = widget.period;
      final list = await context
          .read<BudgetProvider>()
          .api
          .getBreakdownEntries(m.year, widget.isYear ? null : m.month, accountId: widget.accountId);
      if (mounted) setState(() => _entries = list);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  void _toggle(String name) {
    final opens = _open != name;
    setState(() {
      _open = opens ? name : null;
      if (opens && _allOf == name) _allOf = null;
    });
    if (opens && _entries == null) _load();
  }

  TextStyle _text(double size, Color color, [FontWeight weight = FontWeight.w400]) =>
      AppTypography.inter(fontSize: size, fontWeight: weight, color: color).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final total = _categories.fold<int>(0, (s, c) => s + math.max(0, c.amount));
    final before = _categories.fold<int>(0, (s, c) => s + math.max(0, c.previous ?? 0));
    int percent(int amount, int of) => of > 0 ? (math.max(0, amount) / of * 100).round() : 0;
    // Whole percents of the period's spending, now and in the period before
    final shares = [
      for (final c in _categories) (now: percent(c.amount, total), before: before > 0 && c.previous != null ? percent(c.previous!, before) : null),
    ];
    final top = shares.fold<int>(0, (m, s) => math.max(m, math.max(s.now, s.before ?? 0)));
    if (top <= 0) return const SizedBox.shrink();
    return BreakdownCard(
      title: 'Categories',
      meta: [
        if (before > 0)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 2, height: 10, color: p.text),
            const SizedBox(width: 5),
            MetaText(widget.against ?? ''),
          ]),
      ],
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final (i, c) in _categories.indexed) ...[
          if (i > 0) Divider(height: 1, thickness: 1, color: p.border),
          _row(p, c, shares[i], top),
          // It unfolds once there is something in it, so it opens at its full height
          FoldOpen(child: _open == c.name && (_failed || _entries != null) ? _list(p, c) : null),
        ],
      ]),
    );
  }

  Widget _row(AppPalette p, CategoryAmount c, ({int now, int? before}) share, int top) {
    final isOpen = _open == c.name, hasEntries = c.count > 0;
    final before = share.before, diff = share.now - (before ?? 0);
    final isLoading = isOpen && !_failed && _entries == null;
    final row = Padding(
      padding: const EdgeInsets.symmetric(vertical: 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(
            child: Wrap(spacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
              Text(c.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _text(13, p.text)),
              if (hasEntries)
                MetaText(isLoading ? 'Loading' : '${c.count} ${c.count == 1 ? 'entry' : 'entries'} · ${share.now}%'),
              if (before != null)
                DeltaText(
                  Change(previous: before, diff: diff, pct: diff),
                  symbol: widget.symbol,
                  upIsGood: false,
                  against: 'its share in ${widget.against}',
                ),
            ]),
          ),
          const SizedBox(width: 8),
          Text(formatCurrencyWhole(c.amount, symbol: widget.symbol), style: _text(13, p.text, FontWeight.w600)),
          const SizedBox(width: 6),
          SizedBox(
            width: 14,
            child: !hasEntries
                ? null
                : SpringBuilder(
                    value: isOpen ? 0.5 : 0,
                    spring: AppSprings.spatialFast,
                    builder: (context, turn, icon) => Transform.rotate(angle: turn * 2 * math.pi, child: icon),
                    child: WebIcon(WebIcons.chevronDown, size: 14, color: p.textMuted),
                  ),
          ),
        ]),
        const SizedBox(height: 6),
        SizedBox(
          height: 12,
          child: CustomPaint(painter: ShareBar(share.now / top, (before ?? 0) > 0 ? before! / top : null, p)),
        ),
      ]),
    );
    if (!hasEntries) return MergeSemantics(child: row);
    return MergeSemantics(
      child: Semantics(
        button: true,
        expanded: isOpen,
        child: InkWell(key: ValueKey('category-${c.name}'), onTap: () => _toggle(c.name), child: row),
      ),
    );
  }

  /// The open category's entries, newest first, the first few until asked for the rest, set into its row.
  Widget _list(AppPalette p, CategoryAmount c) => Container(
        margin: const EdgeInsets.only(bottom: 14),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
        decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(10)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _rows(c)),
      );

  List<Widget> _rows(CategoryAmount c) {
    if (_failed) {
      return [
        Row(children: [
          const Expanded(child: MetaText('Could not load entries.')),
          TextButton(onPressed: _load, child: const Text('Retry')),
        ]),
      ];
    }
    final named = {for (final c in _categories) if (!c.isRest) c.name};
    final own = [
      for (final e in (_entries ?? const <BreakdownEntry>[]).reversed)
        if (e.isSpend && (c.isRest ? !named.contains(e.category) : e.category == c.name)) e,
    ];
    final showsAll = _allOf == c.name;
    Widget row(BreakdownEntry e, {bool isFirst = false}) => EntryRow(
          entry: e,
          note: [formatDisplayDate(e.date), if (c.isRest && e.category != e.name) e.category].join(' · '),
          symbol: widget.symbol,
          divider: !isFirst,
        );
    return [
      for (final (i, e) in own.take(_firstEntries).indexed) row(e, isFirst: i == 0),
      if (own.length > _firstEntries) ...[
        FoldOpen(child: showsAll ? Column(children: [for (final e in own.skip(_firstEntries)) row(e)]) : null),
        if (!showsAll)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton(onPressed: () => setState(() => _allOf = c.name), child: Text('Show all ${own.length}')),
          ),
      ],
    ];
  }
}
