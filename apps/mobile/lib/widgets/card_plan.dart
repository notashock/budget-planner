// Plan for one credit card, drawn like web's CardPlan.jsx.
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/engine.dart';
import '../modals/card_modals.dart';
import '../models/account.dart';
import '../models/breakdown.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart';
import 'breakdown_charts.dart';
import 'category_rows.dart';
import 'plan_glance.dart';
import 'web_icons.dart';

TextStyle _inter(double size, FontWeight weight, Color color) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color)
        .copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

String _day(String? iso) => formatDisplayDate(iso, includeWeekday: false);

/// Loads when the card or the saved data changes, and keeps what is shown until the answer comes.
mixin _Loads<W extends StatefulWidget, T> on State<W> {
  T? data;
  bool failed = false;
  int? _version;
  int _request = 0;

  Future<T> fetch(BudgetProvider budget);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final version = Provider.of<BudgetProvider>(context).dataVersion;
    if (_version == version) return;
    _version = version;
    load();
  }

  Future<void> load() async {
    final request = ++_request;
    try {
      final result = await fetch(Provider.of<BudgetProvider>(context, listen: false));
      if (!mounted || request != _request) return;
      setState(() {
        data = result;
        failed = false;
      });
    } catch (_) {
      if (mounted && request == _request) setState(() => failed = data == null);
    }
  }

  Widget retryRow(String message) => Row(children: [
        Expanded(child: MetaText(message)),
        TextButton(
          onPressed: () {
            setState(() => failed = false);
            load();
          },
          child: const Text('Retry'),
        ),
      ]);
}

/// Where a bill stands, in a word or two, with the colour that says so.
(String, Color?) billStatus(AppPalette p, CardStatement bill) => switch (bill.state) {
      'draft' => ('Ready to check · due ${_day(bill.dueDate)}', p.warnInk),
      'overdue' => ('Overdue since ${_day(bill.dueDate)}', p.badInk),
      'partial' => ('Part paid · due ${_day(bill.dueDate)}', null),
      'paid' => (bill.paidLate ? 'Paid late' : 'Paid', p.goodInk),
      'carried' => ('Moved to next bill', null),
      _ => ('Due ${_day(bill.dueDate)}', null),
    };

/// A card's bills, newest first: the one to pay with its action, then the ones before it.
class CardBills extends StatefulWidget {
  const CardBills({super.key, required this.cardId, required this.currencySymbol, this.canPay = true});
  final String cardId;
  final String currencySymbol;
  final bool canPay;

  @override
  State<CardBills> createState() => _CardBillsState();
}

class _CardBillsState extends State<CardBills> with _Loads<CardBills, CreditCardSummary> {
  static const _firstBills = 4;
  bool _showAll = false;

  @override
  Future<CreditCardSummary> fetch(BudgetProvider budget) async =>
      (await budget.getCardSummaries()).firstWhere((c) => c.account.id == widget.cardId);

  Future<void> _sheet(Widget child) async {
    final saved = await showModalBottomSheet<Object>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => child,
    );
    if (saved != true && saved != 'pay') return;
    await load();
    final card = data, bill = card?.openBill;
    if (saved == 'pay' && child is ConfirmBillModal && bill != null && mounted) {
      await _sheet(PayBillModal(card: card!, bill: bill));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette, card = data, due = card?.openBill, draft = card?.draftToConfirm;
    String money(int v) => formatCurrencyWhole(v, symbol: widget.currencySymbol);
    final bills = [...?card?.statements.where((b) => b.billAmount > 0)];
    final shown = _showAll ? bills : bills.take(_firstBills).toList();
    return PlanCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Semantics(header: true, child: Text('Bills', style: _inter(13, FontWeight.w600, p.text)))),
          if (due != null) Text(money(due.remaining), style: _inter(15, FontWeight.w700, p.text)),
        ]),
        if (failed) retryRow('Could not load bills.'),
        if (card != null && bills.isEmpty) ...[const SizedBox(height: 10), const MetaText('No bills yet')],
        if (shown.isNotEmpty) ...[
          const SizedBox(height: 10),
          Container(
            clipBehavior: Clip.antiAlias,
            decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(14)),
            child: Column(children: [
              for (final (i, bill) in shown.indexed)
                Container(
                  decoration: BoxDecoration(border: i > 0 ? Border(top: BorderSide(color: p.border)) : null),
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    _bill(p, bill, money),
                    if (widget.canPay && due != null && bill.id == due.statementId) ...[
                      const SizedBox(height: 8),
                      AcctButton(
                        draft != null ? 'Confirm' : 'Pay bill',
                        key: const ValueKey('plan-card-bill-action'),
                        primary: true,
                        onPressed: () => _sheet(draft != null
                            ? ConfirmBillModal(card: card!, statement: draft)
                            : PayBillModal(card: card!, bill: due)),
                      ),
                    ],
                  ]),
                ),
            ]),
          ),
        ],
        if (bills.length > shown.length)
          TextButton(onPressed: () => setState(() => _showAll = true), child: Text('Show all ${bills.length}')),
      ]),
    );
  }

  Widget _bill(AppPalette p, CardStatement bill, String Function(int) money) {
    final (status, tone) = billStatus(p, bill);
    return MergeSemantics(
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${_day(bill.cycleStart)} – ${_day(bill.cycleEnd)}', style: _inter(15, FontWeight.w500, p.text)),
            const SizedBox(height: 2),
            Text(status, style: _inter(12, tone == null ? FontWeight.w400 : FontWeight.w600, tone ?? p.textMuted)),
          ]),
        ),
        const SizedBox(width: 10),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(money(bill.billAmount), style: _inter(14, FontWeight.w600, p.text)),
          if (bill.paid > 0 && bill.remaining > 0) ...[
            const SizedBox(height: 2),
            Text('${money(bill.paid)} paid', style: _inter(12, FontWeight.w400, p.textMuted)),
          ],
        ]),
      ]),
    );
  }
}

/// One card month by month: spending and payments, its pace, its entries by day and its categories.
class CardMonths extends StatefulWidget {
  const CardMonths({super.key, required this.cardId, required this.monthKey, required this.currencySymbol});
  final String cardId, monthKey, currencySymbol;

  @override
  State<CardMonths> createState() => _CardMonthsState();
}

class _CardMonthsState extends State<CardMonths> with _Loads<CardMonths, Breakdown> {
  static const _chartMonths = 6;
  late String _key = widget.monthKey;

  @override
  Future<Breakdown> fetch(BudgetProvider budget) => budget.api.getBreakdown(accountId: widget.cardId);

  @override
  Widget build(BuildContext context) {
    final p = context.palette, symbol = widget.currencySymbol;
    if (failed) return BreakdownCard(child: retryRow('Could not load this card.'));
    final months = data?.months;
    if (months == null) {
      return const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()));
    }
    if (months.isEmpty) return const SizedBox.shrink();

    String money(int v) => formatCurrencyWhole(v, symbol: symbol);
    final month = months.where((m) => m.key == _key).firstOrNull ?? months.last;
    final at = months.indexOf(month), c = month.comparison, biggest = month.biggestDay;
    final against = c == null ? null : monthNameOf(c.key);
    final end = at >= months.length - _chartMonths ? months.length : math.max(at + 1, _chartMonths);
    final history = months.sublist(math.max(0, at - 11), at + 1);
    DeltaText delta(String figure) => DeltaText(c?[figure], symbol: symbol, upIsGood: false, against: against);
    Widget pair(Widget a, Widget b) => IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(child: a),
            const SizedBox(width: 8),
            Expanded(child: b),
          ]),
        );
    Widget step(String label, WebIconData icon, int to) {
      final off = to < 0 || to >= months.length;
      return IconButton(
        tooltip: label,
        constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
        onPressed: off ? null : () => setState(() => _key = months[to].key),
        icon: WebIcon(icon, size: 16, color: off ? p.borderStrong : p.textSecondary),
      );
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, children: [
        Row(mainAxisSize: MainAxisSize.min, children: [
          step('Month before', WebIcons.chevronLeft, at - 1),
          Semantics(liveRegion: true, child: Text(monthName(month, withYear: true), style: _inter(15, FontWeight.w600, p.text))),
          step('Month after', WebIcons.chevronRight, at + 1),
        ]),
        if (c?.start != null) MetaText('vs ${_day(c!.start)} – ${_day(c.end)}'),
      ]),
      pair(
        StatCard(label: 'Spent', value: money(month['spent']), delta: delta('spent'), trend: [for (final m in history) m['spent']], tone: Tone.out),
        StatCard(label: 'Paid', value: money(month['transferIn']), trend: [for (final m in history) m['transferIn']], tone: Tone.moneyIn),
      ),
      const SizedBox(height: 8),
      pair(
        StatCard(label: 'Everyday per day', value: money(month['perDay']), delta: delta('perDay')),
        StatCard(label: 'Biggest day', value: money(biggest?.amount ?? 0), note: biggest == null ? null : formatDisplayDate(biggest.date)),
      ),
      const SizedBox(height: 12),
      PaceLines(key: ValueKey('card-pace-${month.key}'), month: month, symbol: symbol),
      const SizedBox(height: 12),
      _CardDays(key: ValueKey('card-days-${month.key}'), month: month, cardId: widget.cardId, symbol: symbol),
      const SizedBox(height: 12),
      MonthBars(
        months: months.sublist(math.max(0, end - _chartMonths), end),
        isAccount: true,
        isCard: true,
        selectedKey: month.key,
        onSelect: (k) => setState(() => _key = k),
        symbol: symbol,
      ),
      if (month.categories.any((x) => x.amount > 0 || (x.previous ?? 0) > 0)) ...[
        const SizedBox(height: 12),
        CategoryRows(key: ValueKey('card-categories-${month.key}'), period: month, isYear: false, against: against, symbol: symbol, accountId: widget.cardId),
      ],
    ]);
  }
}

/// The card's entries in a month, newest day first, each day with what was spent on it.
class _CardDays extends StatefulWidget {
  const _CardDays({super.key, required this.month, required this.cardId, required this.symbol});
  final BreakdownPeriod month;
  final String cardId, symbol;

  @override
  State<_CardDays> createState() => _CardDaysState();
}

class _CardDaysState extends State<_CardDays> with _Loads<_CardDays, List<BreakdownEntry>> {
  static const _firstDays = 5;
  bool _showAll = false;

  @override
  Future<List<BreakdownEntry>> fetch(BudgetProvider budget) =>
      budget.api.getBreakdownEntries(widget.month.year, widget.month.month, accountId: widget.cardId);

  @override
  Widget build(BuildContext context) {
    final p = context.palette, entries = data ?? const <BreakdownEntry>[];
    final byDate = <String, List<BreakdownEntry>>{};
    for (final e in entries.reversed) {
      (byDate[e.date] ??= []).add(e);
    }
    final days = byDate.entries.toList();
    final shown = _showAll ? days : days.take(_firstDays).toList();
    return BreakdownCard(
      title: 'Day by day',
      meta: [if (entries.isNotEmpty) MetaText('${entries.length} ${entries.length == 1 ? 'entry' : 'entries'}')],
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (failed) retryRow('Could not load entries.'),
        if (data != null && days.isEmpty) const MetaText('No entries'),
        for (final (i, MapEntry(key: date, value: list)) in shown.indexed) ...[
          if (i > 0) const SizedBox(height: 10),
          _head(p, date, list),
          const SizedBox(height: 8),
          for (final e in list)
            EntryRow(entry: e, note: e.isMove ? 'Payment' : (e.category == e.name ? null : e.category), symbol: widget.symbol),
        ],
        if (days.length > shown.length)
          TextButton(onPressed: () => setState(() => _showAll = true), child: Text('Show all ${days.length} days')),
      ]),
    );
  }

  Widget _head(AppPalette p, String date, List<BreakdownEntry> list) {
    final spent = -list.where((e) => !e.isMove).fold(0, (sum, e) => sum + e.amount);
    return Row(children: [
      Expanded(child: Text(formatDisplayDate(date), style: _inter(13, FontWeight.w600, p.text))),
      if (spent > 0) Text(formatCurrencyWhole(spent, symbol: widget.symbol), style: _inter(13, FontWeight.w700, p.text)),
    ]);
  }
}
