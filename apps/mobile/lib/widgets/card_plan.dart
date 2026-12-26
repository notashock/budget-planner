// A credit card's bills on Plan, drawn like web's CardPlan.jsx.
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/engine.dart';
import '../modals/card_modals.dart';
import '../models/account.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart';
import 'breakdown_charts.dart';
import 'plan_glance.dart';

TextStyle _inter(double size, FontWeight weight, Color color) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color)
        .copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

String _day(String? iso) => formatDisplayDate(iso, includeWeekday: false);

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

class _CardBillsState extends State<CardBills> {
  static const _firstBills = 4;
  bool _showAll = false, _failed = false;
  CreditCardSummary? _card;
  int? _version;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final version = Provider.of<BudgetProvider>(context).dataVersion;
    if (_version == version) return;
    _version = version;
    _load();
  }

  /// What is shown stays until the answer comes.
  Future<void> _load() async {
    try {
      final cards = await Provider.of<BudgetProvider>(context, listen: false).getCardSummaries();
      if (!mounted) return;
      setState(() {
        _card = cards.firstWhere((c) => c.account.id == widget.cardId);
        _failed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _failed = _card == null);
    }
  }

  Future<void> _sheet(Widget child) async {
    final saved = await showModalBottomSheet<Object>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => child,
    );
    if (saved != true && saved != 'pay') return;
    await _load();
    final card = _card, bill = card?.openBill;
    if (saved == 'pay' && child is ConfirmBillModal && bill != null && mounted) {
      await _sheet(PayBillModal(card: card!, bill: bill));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette, card = _card, due = card?.openBill, draft = card?.draftToConfirm;
    String money(int v) => formatCurrencyWhole(v, symbol: widget.currencySymbol);
    final bills = [...?card?.statements.where((b) => b.billAmount > 0)];
    final shown = _showAll ? bills : bills.take(_firstBills).toList();
    return PlanCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Semantics(header: true, child: Text('Bills', style: _inter(13, FontWeight.w600, p.text)))),
          if (due != null) Text(money(due.remaining), style: _inter(15, FontWeight.w700, p.text)),
        ]),
        if (_failed)
          Row(children: [
            const Expanded(child: MetaText('Could not load bills.')),
            TextButton(onPressed: _load, child: const Text('Retry')),
          ]),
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
