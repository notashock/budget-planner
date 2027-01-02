import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../models/wealth.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart';
import 'app_dock.dart' show tabRequest;
import 'breakdown_charts.dart' show EntryRow, monthNameOf;
import 'icon_action.dart';
import 'min_tap.dart';
import 'springs.dart';
import 'web_icons.dart';

/// The Wealth tab's balance sheet (web's WealthPanel, ADR 0098). The server does the sums.
String _money(int minor) => formatCurrencyWhole(minor);

/// An [AcctSection] with its total at the right of the title.
class _Section extends StatelessWidget {
  const _Section({required this.title, this.total, required this.child});
  final String title;
  final String? total;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 6),
          child: Row(children: [
            Expanded(child: Semantics(header: true, child: AcctLabel(title))),
            if (total != null) Text(total!, style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.textSecondary)),
          ]),
        ),
        child,
      ]),
    );
  }
}

/// Net worth, over what is owned against what is owed.
class WealthHero extends StatelessWidget {
  const WealthHero(this.sheet, {super.key});
  final BalanceSheet sheet;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget side(String label, int amount) => Text.rich(
          TextSpan(text: '$label ', children: [
            TextSpan(text: _money(amount), style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
          ]),
          style: AppTypography.inter(fontSize: 12, color: p.textMuted),
        );
    Widget bar(int amount, Color color) => Expanded(
          // Flex counts in whole numbers and must stay small; a sliver still shows
          flex: (amount * 1000 / (sheet.owned + sheet.owed)).round().clamp(15, 1000),
          child: Container(height: 8, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4))),
        );
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const AcctLabel('Net worth'),
        const SizedBox(height: 4),
        RollingAmount(
          value: sheet.netWorth,
          format: formatCurrencyWhole,
          style: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, letterSpacing: -0.64, height: 1.1, color: p.text),
        ),
        if (sheet.owned + sheet.owed > 0) ...[
          const SizedBox(height: 10),
          ExcludeSemantics(
            child: Row(children: [
              if (sheet.owned > 0) bar(sheet.owned, p.accent),
              if (sheet.owned > 0 && sheet.owed > 0) const SizedBox(width: 3),
              if (sheet.owed > 0) bar(sheet.owed, p.bad),
            ]),
          ),
        ],
        const SizedBox(height: 6),
        Wrap(alignment: WrapAlignment.spaceBetween, spacing: 16, runSpacing: 4, children: [
          side('You own', sheet.owned),
          side('You owe', sheet.owed),
        ]),
      ]),
    );
  }
}

/// A thin bar filled to [value] (0 to 1), with a line at [mark].
class _Track extends StatelessWidget {
  const _Track({required this.value, this.mark});
  final double value;
  final double? mark;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget line(double width, Color color) =>
        Container(width: width, height: 6, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)));
    return SizedBox(
      height: 12,
      child: LayoutBuilder(
        builder: (context, box) => Stack(alignment: Alignment.centerLeft, children: [
          line(box.maxWidth, p.surfaceSubtle),
          line(box.maxWidth * value.clamp(0, 1), p.accent),
          if (mark != null)
            Positioned(
              left: box.maxWidth * mark! - 2,
              child: Container(
                width: 4,
                height: 12,
                decoration: BoxDecoration(color: p.textMuted, border: Border.symmetric(vertical: BorderSide(color: p.surface))),
              ),
            ),
        ]),
      ),
    );
  }
}

/// The › at the end of a row, turned down while it is open.
class _Chevron extends StatelessWidget {
  const _Chevron({required this.isOpen});
  final bool isOpen;

  @override
  Widget build(BuildContext context) => SpringBuilder(
        value: isOpen ? 0.25 : 0,
        spring: AppSprings.spatialFast,
        builder: (context, turn, icon) => Transform.rotate(angle: turn * 2 * math.pi, child: icon),
        child: WebIcon(WebIcons.chevronRight, size: 14, color: context.palette.textMuted),
      );
}

/// What a row is made of, set into it.
class _Inside extends StatelessWidget {
  const _Inside({required this.children});
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      margin: const EdgeInsets.fromLTRB(14, 0, 14, 14),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(10)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final (i, c) in children.indexed) ...[if (i > 0) Divider(height: 1, thickness: 1, color: p.border), c],
      ]),
    );
  }
}

/// Without a decimal when it is whole.
String _number(double n) => n == n.roundToDouble() ? '${n.round()}' : '$n';

/// A day, with its year unless it is this one.
String _dayOf(String iso) =>
    '${formatDisplayDate(iso, includeWeekday: false)}${iso.startsWith('${DateTime.now().year}') ? '' : ' ${iso.substring(0, 4)}'}';

/// A figure of [_Inside]: its name, a small note and the amount.
Widget _lineRow(BuildContext context, WealthLine line, {bool isTotal = false}) {
  final p = context.palette;
  final small = [
    if (line.note != null) line.note!,
    if (line.date != null) 'by ${_dayOf(line.date!)}',
    if (line.on != null) _dayOf(line.on!),
  ].join(' · ');
  return MergeSemantics(
    child: Padding(
      padding: const EdgeInsets.symmetric(vertical: 9),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(line.label,
                style: AppTypography.inter(fontSize: 13, fontWeight: isTotal ? FontWeight.w600 : FontWeight.w400, color: isTotal ? p.text : p.textSecondary)),
            if (small.isNotEmpty) Text(small, style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
          ]),
        ),
        const SizedBox(width: 12),
        Text(line.amount == null ? line.text ?? '' : _money(line.amount!),
            style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
      ]),
    ),
  );
}

WealthLine _plain(String label, int amount) => (label: label, amount: amount, text: null, note: null, date: null, on: null);

/// A row that opens to [inside] in place.
class _Opening extends StatelessWidget {
  const _Opening({super.key, required this.isOpen, required this.onTap, required this.child, required this.inside});
  final bool isOpen;
  final VoidCallback onTap;
  final Widget child;

  /// Null while there is nothing to show yet.
  final Widget? inside;

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        MergeSemantics(child: Semantics(button: true, expanded: isOpen, child: InkWell(onTap: onTap, child: child))),
        FoldOpen(child: isOpen ? inside : null),
      ]);
}

/// How much the emergency fund holds of what it has to. Always there; opens to how its total is worked out.
class EmergencyFundCard extends StatefulWidget {
  const EmergencyFundCard(this.fund, {super.key});
  final EmergencyFund? fund;

  @override
  State<EmergencyFundCard> createState() => _EmergencyFundCardState();
}

class _EmergencyFundCardState extends State<EmergencyFundCard> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final p = context.palette, fund = widget.fund;
    if (fund == null) {
      return const _Section(title: 'Emergency fund', child: AcctEmpty(label: 'Ready once your income is logged'));
    }
    final part = (fund.have / fund.target).clamp(0.0, 1.0);
    final isShort = fund.needed > fund.monthly;
    final small = AppTypography.inter(fontSize: 12, color: p.textMuted);
    return _Section(
      title: 'Emergency fund',
      total: _money(fund.target),
      child: AcctInset(children: [
        _Opening(
          key: const ValueKey('emergency-fund'),
          isOpen: _open,
          onTap: () => setState(() => _open = !_open),
          inside: _Inside(children: [for (final l in fund.lines) _lineRow(context, l)]),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(child: Text(_money(fund.have), style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text))),
                Flexible(
                  child: Text(fund.left > 0 ? '${_money(fund.left)} to go' : 'Full',
                      textAlign: TextAlign.end, style: AppTypography.inter(fontSize: 15, color: p.textSecondary)),
                ),
                const SizedBox(width: 12),
                ConstrainedBox(
                  constraints: const BoxConstraints(minWidth: 44),
                  child: Text('${(part * 100).floor()}%',
                      textAlign: TextAlign.end, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
                ),
                const SizedBox(width: 8),
                _Chevron(isOpen: _open),
              ]),
              const SizedBox(height: 4),
              ExcludeSemantics(child: _Track(value: part)),
              const SizedBox(height: 2),
              Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, children: [
                Text('${_number(fund.monthsHeld)} of ${fund.months} months', style: small),
                if (fund.left > 0)
                  Text('${isShort ? 'Needs' : 'Save'} ${_money(isShort ? fund.needed : fund.monthly)} a month',
                      style: isShort ? small.copyWith(color: p.badInk) : small),
              ]),
            ]),
          ),
        ),
      ]),
    );
  }
}

/// What to do first, with the reason. A step opens to the figures it comes from.
class NextSteps extends StatefulWidget {
  const NextSteps(this.steps, {super.key, this.monthly = 0});
  final List<PlanStep> steps;
  final int monthly;

  @override
  State<NextSteps> createState() => _NextStepsState();
}

class _NextStepsState extends State<NextSteps> {
  String? _open;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget amount(String value, String when) => Text.rich(
          TextSpan(children: [
            TextSpan(text: value, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
            TextSpan(text: ' $when'),
          ]),
          textAlign: TextAlign.end,
          style: AppTypography.inter(fontSize: 12, color: p.textMuted),
        );
    Widget row(int i, PlanStep s) => Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
          child: Row(children: [
            ExcludeSemantics(
              child: CircleAvatar(
                radius: 12,
                backgroundColor: p.accent.withValues(alpha: 0.1),
                child: Text('${i + 1}',
                    textScaler: TextScaler.noScaling, style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.accent)),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(s.title, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
                      if (s.why.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(s.why, style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
                      ],
                    ]),
                  ),
                  const SizedBox(width: 12),
                  Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    if (s.now > 0) amount(_money(s.now), 'now'),
                    if (s.monthly > 0) amount(_money(s.monthly), const ['trim', 'cards'].contains(s.kind) ? 'less a month' : 'a month'),
                  ]),
                ]),
              ]),
            ),
            const SizedBox(width: 8),
            _Chevron(isOpen: _open == s.title),
          ]),
        );

    // The emergency fund has its own place
    final steps = [for (final s in widget.steps) if (s.kind != 'reserve') s];
    if (steps.isEmpty) return const SizedBox.shrink();
    return _Section(
      title: 'Next steps',
      total: widget.monthly > 0 ? '${_money(widget.monthly)} a month to use' : null,
      child: AcctInset(children: [
        for (final (i, s) in steps.indexed)
          _Opening(
            key: ValueKey('step-${s.title}'),
            isOpen: _open == s.title,
            onTap: () => setState(() => _open = _open == s.title ? null : s.title),
            inside: _Inside(children: [for (final l in s.lines) _lineRow(context, l)]),
            child: row(i, s),
          ),
      ]),
    );
  }
}

/// Needs, wants and savings of one month, each next to the month before and against the share it is
/// measured by (the engine's PLAN_RULES: 50, 30 and 20 percent). A tap on one shows the entries
/// counted in it, by category.
class WealthMonths extends StatefulWidget {
  const WealthMonths({super.key, required this.shownMonth, required this.page});
  final MoneyMonth? shownMonth;

  /// The answer the month came in: another one means its entries may have changed.
  final Object page;

  @override
  State<WealthMonths> createState() => _WealthMonthsState();
}

class _WealthMonthsState extends State<WealthMonths> {
  String? _open, _openGroup;
  bool _failed = false;
  List<BreakdownEntry>? _entries;

  MoneyMonth? get _month => widget.shownMonth;

  @override
  void didUpdateWidget(WealthMonths old) {
    super.didUpdateWidget(old);
    // Read again once the page's figures changed
    if (old.page != widget.page) {
      _entries = null;
      if (_open != null) _load();
    }
  }

  Future<void> _load() async {
    final page = widget.page, month = _month;
    if (month == null || _entries != null) return;
    _failed = false;
    try {
      final list = await context.read<BudgetProvider>().api.getBreakdownEntries(month.year, month.month);
      if (mounted && page == widget.page) setState(() => _entries = list);
    } catch (_) {
      if (mounted && page == widget.page) setState(() => _failed = true);
    }
  }

  void _toggle(String name) {
    setState(() {
      _open = _open == name ? null : name;
      _openGroup = null;
    });
    if (_open != null) _load();
  }

  @override
  Widget build(BuildContext context) {
    final month = _month;
    if (month == null) return const SizedBox.shrink();
    final shown = month.split;
    return _Section(
      title: 'Needs, wants and saved',
      total: '${monthNameOf(month.key)} · ${_money(shown.income)} in',
      child: AcctInset(children: [
        _part('Needs', month, (s) => s.needs, shown.needsShare, 50),
        _part('Wants', month, (s) => s.wants, shown.wantsShare, 30),
        _part('Saved', month, (s) => s.saved, shown.savedShare, 20, atLeast: true),
      ]),
    );
  }

  Widget _part(String name, MoneyMonth month, int Function(MoneyPattern) of, int? share, int mark, {bool atLeast = false}) {
    final p = context.palette;
    final isOff = share != null && (atLeast ? share < mark : share > mark);
    final isOpen = _open == name;
    final isLoading = isOpen && !_failed && _entries == null;
    final shown = month.split, before = month.before;
    String? compared;
    if (before != null) {
      final diff = of(shown) - of(before.split);
      compared = '${_money(of(before.split))} '
          '${before.isSameDays ? 'by ${formatDisplayDate(before.end, includeWeekday: false)}' : 'in ${monthNameOf(before.key)}'} '
          '(${diff == 0 ? 'same' : '${diff > 0 ? '+' : '−'}${_money(diff.abs())}'})';
    }
    final small = AppTypography.inter(fontSize: 12, color: p.textMuted);
    return _Opening(
      key: ValueKey('part-$name'),
      isOpen: isOpen,
      onTap: () => _toggle(name),
      // It unfolds once there is something in it, so it opens at its full height
      inside: isLoading ? null : _Inside(children: _insideOf(name, month)),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(name, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text))),
            Text(_money(of(shown)), style: AppTypography.inter(fontSize: 15, color: p.textSecondary)),
            const SizedBox(width: 12),
            ConstrainedBox(
              constraints: const BoxConstraints(minWidth: 44),
              child: Text(share == null ? '–' : '${share < 0 ? '−' : ''}${share.abs()}%',
                  textAlign: TextAlign.end, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: isOff ? p.badInk : p.text)),
            ),
            const SizedBox(width: 8),
            _Chevron(isOpen: isOpen),
          ]),
          const SizedBox(height: 4),
          _Track(value: (share ?? 0) / 100, mark: mark / 100),
          const SizedBox(height: 2),
          Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, children: [
            Text(isLoading ? 'Loading' : compared ?? '', style: small),
            Text('Aim ${atLeast ? 'over' : 'under'} $mark%', style: small),
          ]),
        ]),
      ),
    );
  }

  List<Widget> _insideOf(String name, MoneyMonth month) {
    final s = month.split;
    final entries = _entries;
    return [
      if (name == 'Saved') ...[
        _lineRow(context, _plain('Income', s.income)),
        _lineRow(context, _plain('Needs', -s.needs)),
        _lineRow(context, _plain('Wants', -s.wants)),
        _lineRow(context, _plain('Saved', s.saved), isTotal: true),
      ],
      if (_failed)
        Row(children: [
          Expanded(child: Text('Could not load entries.', style: AppTypography.inter(fontSize: 13, color: context.palette.textMuted))),
          TextButton(
            onPressed: () {
              setState(() => _failed = false);
              _load();
            },
            child: const Text('Retry'),
          ),
        ])
      else if (entries != null)
        ..._groups(entries, switch (name) { 'Needs' => const ['need'], 'Wants' => const ['want'], _ => const ['income', 'invested'] }),
    ];
  }

  /// The entries of some parts of a month by category, the largest first; a category opens to its entries.
  List<Widget> _groups(List<BreakdownEntry> entries, List<String> parts) {
    final p = context.palette;
    final groups = <({String name, int amount, List<BreakdownEntry> entries})>[];
    for (final part in parts) {
      final byName = <String, List<BreakdownEntry>>{};
      for (final e in entries.reversed.where((e) => e.part == part)) {
        // What was put into investments is part of what was saved, not one more category
        final name = switch (part) { 'invested' => 'Invested, part of saved', 'income' => 'Income: ${e.category}', _ => e.category };
        (byName[name] ??= []).add(e);
      }
      groups.addAll([
        for (final MapEntry(:key, :value) in byName.entries)
          (name: key, amount: value.fold(0, (sum, e) => sum + (part == 'income' ? e.amount : -e.amount)), entries: value),
      ]..sort((a, b) => b.amount.compareTo(a.amount)));
    }
    if (groups.isEmpty && parts.length == 1) {
      return [Padding(padding: const EdgeInsets.symmetric(vertical: 9), child: Text('No entries', style: AppTypography.inter(fontSize: 13, color: p.textMuted)))];
    }
    return [
      for (final g in groups)
        _Opening(
          key: ValueKey('group-${g.name}'),
          isOpen: _openGroup == g.name,
          onTap: () => setState(() => _openGroup = _openGroup == g.name ? null : g.name),
          inside: Padding(
            padding: const EdgeInsetsDirectional.only(start: 12),
            child: Column(children: [
              for (final e in g.entries) EntryRow(entry: e, note: formatDisplayDate(e.date), symbol: '₹'),
            ]),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 9),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(g.name, style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w500, color: p.text)),
                  Text('${g.entries.length} ${g.entries.length == 1 ? 'entry' : 'entries'}', style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
                ]),
              ),
              const SizedBox(width: 12),
              Text(_money(g.amount), style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
              const SizedBox(width: 8),
              _Chevron(isOpen: _openGroup == g.name),
            ]),
          ),
        ),
    ];
  }
}

/// How a past month took its opening net cash to its closing one.
class WealthChange extends StatelessWidget {
  const WealthChange(this.close, {super.key});
  final ({String on, int netCash, int opening, int saved, int income, int spent, int invested}) close;

  @override
  Widget build(BuildContext context) {
    // Card spending leaves net cash when it is billed, not on the day it is spent
    final rest = close.saved - (close.income - close.spent - close.invested);
    return AcctSection(
      title: 'What changed',
      child: AcctInset(children: [
        for (final (label, amount, isTotal) in [
          ('Started with', close.opening, false),
          ('Income', close.income, false),
          ('Spent', -close.spent, false),
          if (close.invested != 0) ('Invested', -close.invested, false),
          if (rest != 0) ('Card bill timing', rest, false),
          ('Ended with', close.netCash, true),
        ])
          Padding(padding: const EdgeInsets.symmetric(horizontal: 14), child: _lineRow(context, _plain(label, amount), isTotal: isTotal)),
      ]),
    );
  }
}

/// Savings, investments, assets, what was sold and what is owed. [onAdd] and [onOpen] open the form.
class WealthLists extends StatelessWidget {
  const WealthLists(this.wealth, {super.key, required this.onAdd, required this.onOpen, required this.onMove, required this.onOpenMove});
  final Wealth wealth;
  final ValueChanged<HoldingKind> onAdd;
  final ValueChanged<Holding> onOpen;

  /// Opens the entry sheet: 'buy', 'sell' or 'payout' for a holding, or a move to change.
  final void Function(String action, Holding holding) onMove;
  final void Function(HoldingMove move, Holding holding) onOpenMove;

  @override
  Widget build(BuildContext context) {
    final sheet = wealth.sheet;
    final investments = wealth.of(HoldingKind.investment);
    final assets = wealth.of(HoldingKind.asset);
    final loans = wealth.of(HoldingKind.loan);

    Widget holding(Holding h, WebIconData icon) => _Row(
          key: ValueKey('holding-${h.id}'),
          icon: icon,
          title: h.name,
          caption: [
            holdingTypeLabel(h.type),
            if ((h.gain ?? 0) != 0) '${h.gain! > 0 ? '+' : '−'}${_money(h.gain!.abs())}',
            if (h.monthlyIncome > 0) 'pays ${_money(h.monthlyIncome)} a month',
            if (h.rate != null) '${_number(h.rate!)}%',
          ].join(' · '),
          amount: _money(h.isClosed ? h.gotBack : h.value),
          onTap: h.kind == HoldingKind.loan ? () => onOpen(h) : null,
          inside: h.kind == HoldingKind.loan ? null : _HoldingDetails(h, onMove: onMove, onOpenMove: onOpenMove, onEdit: onOpen),
        );
    Widget overdrawn(({String id, String name, bool isBank, int balance}) a) => _Row(
          key: ValueKey('wealth-account-${a.id}'),
          icon: a.isBank ? WebIcons.buildingLibrary : WebIcons.wallet,
          title: a.name,
          caption: 'Overdrawn',
          amount: _money(a.balance.abs()),
        );
    Widget section(String title, int total, List<Widget> rows, {String? add, HoldingKind? kind}) => _Section(
          title: title,
          total: _money(total),
          child: rows.isEmpty && kind != null ? AcctEmpty(label: add!, onAdd: () => onAdd(kind)) : AcctInset(children: rows),
        );

    final savingsNames = {for (final l in wealth.savings) if (l.label != 'Savings') l.label};
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      section('In accounts', sheet.inAccounts, [
        _Row(
          key: const ValueKey('wealth-savings'),
          icon: WebIcons.banknote,
          title: 'Savings',
          caption: savingsNames.isEmpty ? null : savingsNames.join(', '),
          amount: _money(sheet.savings),
          lines: wealth.savings,
          link: 'Plan',
        ),
        _Row(
          key: const ValueKey('wealth-everyday'),
          icon: WebIcons.wallet,
          title: 'For bills and spending',
          caption: wealth.everyday.isEmpty ? null : '${_money(wealth.everyday.last.amount ?? 0)} free to spend',
          amount: _money(sheet.everyday),
          lines: wealth.everyday,
          link: 'Accounts',
        ),
      ]),
      section(
          'Investments',
          sheet.investments,
          [
            for (final h in investments) holding(h, WebIcons.trendingUp),
            if (sheet.loggedInvestments > 0)
              _Row(
                key: const ValueKey('wealth-logged'),
                icon: WebIcons.trendingUp,
                title: 'Logged in Transactions',
                caption: wealth.logged.isEmpty ? null : {for (final l in wealth.logged) l.label}.join(', '),
                amount: _money(sheet.loggedInvestments),
                lines: wealth.logged,
                link: 'Update value',
                onLink: () => onAdd(HoldingKind.investment),
              ),
          ],
          add: 'Add an investment',
          kind: HoldingKind.investment),
      section(
          'Assets',
          sheet.assets + sheet.lent,
          [
            for (final h in assets) holding(h, WebIcons.banknote),
            if (sheet.lent > 0) 
              _Row(
                key: const ValueKey('wealth-lent'),
                icon: WebIcons.user,
                title: 'Lent to people',
                caption: wealth.lent.isEmpty ? null : wealth.lent.map((l) => l.label).join(', '),
                amount: _money(sheet.lent),
                lines: wealth.lent,
                link: 'Accounts',
              ),
          ],
          add: 'Add an asset',
          kind: HoldingKind.asset),
      if (wealth.pastHoldings.isNotEmpty)
        _Section(
          title: 'Sold',
          child: AcctInset(children: [
            for (final h in wealth.pastHoldings) holding(h, h.kind == HoldingKind.asset ? WebIcons.banknote : WebIcons.trendingUp),
          ]),
        ),
      section(
          'You owe',
          sheet.owed,
          [
            for (final h in loans) holding(h, WebIcons.buildingLibrary),
            for (final c in wealth.cards)
              _Row(key: ValueKey('wealth-card-${c.id}'), icon: WebIcons.creditCard, title: c.name, caption: c.planned > 0 ? 'Billed · ${_money(c.planned)} planned' : 'Billed', amount: _money(c.owed)),
            for (final a in wealth.accounts) if (a.balance < 0) overdrawn(a),
            if (sheet.held > 0) 
              _Row(
                key: const ValueKey('wealth-held'),
                icon: WebIcons.user,
                title: 'Held for people',
                caption: wealth.held.isEmpty ? null : wealth.held.map((l) => l.label).join(', '),
                amount: _money(sheet.held),
                lines: wealth.held,
                link: 'Accounts',
              ),
          ],
          add: 'Add a loan',
          kind: HoldingKind.loan),
    ]);
  }
}

const _actionLabels = {'buy': 'Bought', 'sell': 'Sold', 'payout': 'Paid you'};

/// What went into an investment or asset, what came back, and the entries behind it.
class _HoldingDetails extends StatefulWidget {
  const _HoldingDetails(this.holding, {required this.onMove, required this.onOpenMove, required this.onEdit});
  final Holding holding;
  final void Function(String action, Holding holding) onMove;
  final void Function(HoldingMove move, Holding holding) onOpenMove;
  final ValueChanged<Holding> onEdit;

  @override
  State<_HoldingDetails> createState() => _HoldingDetailsState();
}

class _HoldingDetailsState extends State<_HoldingDetails> {
  bool _all = false;

  @override
  Widget build(BuildContext context) {
    final p = context.palette, h = widget.holding;
    final moves = _all ? h.moves : h.moves.take(5).toList();
    final gain = h.gain ?? 0;
    Widget action(String key, String label, WebIconData icon, VoidCallback onTap) =>
        IconAction(key: ValueKey('holding-$key-${h.id}'), label: label, icon: icon, ink: p.text, fill: p.surface, onPressed: onTap);
    return _Inside(children: [
      if (h.putIn != null) _lineRow(context, _plain('Put in', h.putIn!)),
      if (h.gotBack > 0) _lineRow(context, _plain('Taken out', h.gotBack)),
      if (h.paid > 0) _lineRow(context, _plain('Paid you', h.paid)),
      if (gain != 0) _lineRow(context, _plain(gain > 0 ? 'Gain' : 'Loss', gain.abs())),
      if (moves.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 14, bottom: 2),
          child: Text('Entries', style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.textMuted)),
        ),
      for (final m in moves)
        InkWell(
          key: ValueKey('holding-move-${m.id}'),
          onTap: () => widget.onOpenMove(m, h),
          child: _lineRow(context, (label: _actionLabels[m.action] ?? m.action, amount: m.amount, text: null, note: m.note.isEmpty ? null : m.note, date: null, on: m.date)),
        ),
      _actionsRow(
        leading: h.moves.length > moves.length
            ? TextButton(key: ValueKey('holding-all-${h.id}'), onPressed: () => setState(() => _all = true), child: Text('All ${h.moves.length}'))
            : null,
        actions: [
          if (!h.isClosed) ...[
            action('buy', 'Add money', WebIcons.plus, () => widget.onMove('buy', h)),
            action('sell', 'Take out', WebIcons.minus, () => widget.onMove('sell', h)),
            action('payout', 'Paid me', WebIcons.banknote, () => widget.onMove('payout', h)),
          ],
          action('edit', 'Edit', WebIcons.edit, () => widget.onEdit(h)),
        ],
      ),
    ]);
  }
}

/// What can be done to an open row, at its end; the tap areas reach past the circles.
Widget _actionsRow({Widget? leading, required List<Widget> actions}) => Row(children: [
      ?leading,
      const Spacer(),
      Transform.translate(offset: const Offset((MinTap.size - 36) / 2, 0), child: Row(children: actions)),
    ]);

/// Like an [AcctRow], but the caption and the tap are optional. With [lines] it opens to what it is
/// made of, ending in a way to the [link] tab.
class _Row extends StatefulWidget {
  const _Row({super.key, required this.icon, required this.title, this.caption, required this.amount, this.onTap, this.lines = const [], this.inside, this.link, this.onLink});
  final WebIconData icon;
  final String title;
  final String? caption;
  final String amount;
  final VoidCallback? onTap;
  final List<WealthLine> lines;

  /// What it opens to when that is more than [lines].
  final Widget? inside;
  final String? link;

  /// What [link] does instead of opening a tab. Drawn as an icon.
  final VoidCallback? onLink;

  @override
  State<_Row> createState() => _RowState();
}

class _RowState extends State<_Row> {
  bool _open = false;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final _Row(:icon, :title, :caption, :amount, :onTap, :lines, :inside, :link, :onLink) = widget;
    final row = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(children: [
        Container(
          width: 32,
          height: 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(9)),
          child: WebIcon(icon, size: 16, color: p.textSecondary),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title,
                maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
            if (caption != null) ...[
              const SizedBox(height: 2),
              Text(caption, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
            ],
          ]),
        ),
        const SizedBox(width: 12),
        Text(amount, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text)),
        SizedBox(
          width: 24,
          child: onTap == null && lines.isEmpty && inside == null
              ? null
              : Align(alignment: AlignmentDirectional.centerEnd, child: ExcludeSemantics(child: _Chevron(isOpen: _open))),
        ),
      ]),
    );
    if (lines.isNotEmpty || inside != null) {
      return _Opening(
        isOpen: _open,
        onTap: () => setState(() => _open = !_open),
        inside: inside ?? _Inside(children: [
          for (final l in lines) _lineRow(context, l),
          if (onLink != null)
            _actionsRow(actions: [IconAction(key: ValueKey('see-$title'), label: link!, icon: WebIcons.edit, ink: p.text, fill: p.surface, onPressed: onLink)])
          else if (link != null)
            TextButton(
              key: ValueKey('see-$title'),
              onPressed: () => tabRequest.value = link,
              child: Text('See ${link == 'Plan' ? link : link.toLowerCase()} ›'),
            ),
        ]),
        child: row,
      );
    }
    return onTap == null ? MergeSemantics(child: row) : InkWell(onTap: onTap, child: row);
  }
}
