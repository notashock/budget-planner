// What pays a card's bills, drawn like web's CardPayability.jsx (ADR 0109).
import 'package:flutter/material.dart';

import '../engine/engine.dart';
import '../models/account.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

TextStyle _inter(double size, FontWeight weight, Color color) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color)
        .copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

/// Where the money for a payment comes from: free money, savings, and what neither covers.
class PaySources extends StatelessWidget {
  const PaySources({super.key, required this.sources, required this.currencySymbol});
  final BillSources sources;
  final String currencySymbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final parts = [
      ('Free money', sources.fromFree, p.good),
      ('Savings', sources.fromSavings, p.warn),
      ('Short', sources.shortfall, p.bad),
    ].where((part) => part.$2 > 0).toList();
    if (parts.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      ExcludeSemantics(
        child: ClipRRect(
          borderRadius: BorderRadius.circular(999),
          child: SizedBox(
            height: 8,
            child: LayoutBuilder(builder: (context, box) {
              const gap = 2.0, least = 4.0;
              final total = parts.fold(0, (sum, part) => sum + part.$2);
              final room = box.maxWidth - gap * (parts.length - 1) - least * parts.length;
              return Row(spacing: gap, children: [
                for (final (_, amount, color) in parts)
                  Container(width: least + room * amount / total, color: color),
              ]);
            }),
          ),
        ),
      ),
      const SizedBox(height: 8),
      Wrap(spacing: 16, runSpacing: 4, children: [
        for (final (label, amount, color) in parts)
          MergeSemantics(
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Container(width: 8, height: 8, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3))),
              const SizedBox(width: 6),
              Text(label, style: _inter(12, FontWeight.w400, p.textSecondary)),
              const SizedBox(width: 6),
              Text(formatCurrencyWhole(amount, symbol: currencySymbol), style: _inter(12, FontWeight.w600, p.text)),
            ]),
          ),
      ]),
    ]);
  }
}

/// A card's payability: what pays each bill, the money there will be on the due date, and how much
/// more can go on the card. Figures and their names only, no advice.
class CardPayabilityView extends StatelessWidget {
  const CardPayabilityView({super.key, required this.payability, required this.currencySymbol});
  final CardPayability payability;
  final String currencySymbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette, m = payability.money;
    if (m == null) return const SizedBox.shrink();
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    String signed(int v, String sign) => v == 0 ? money(0) : '$sign${money(v)}';
    String day(String iso) => formatDisplayDate(iso, includeWeekday: false);
    final tone = switch (payability.status) { 'short' => p.badInk, 'savings' => p.warnInk, _ => p.goodInk };

    Widget head(String label, String value, {String? due, FontWeight weight = FontWeight.w400}) => MergeSemantics(
          child: Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
            Expanded(
              child: Text.rich(TextSpan(text: label, children: [
                if (due != null) TextSpan(text: '  Due ${day(due)}', style: _inter(11, FontWeight.w400, p.textMuted)),
              ]), style: _inter(13, weight, p.text)),
            ),
            const SizedBox(width: 12),
            Text(value, style: _inter(13, FontWeight.w600, p.text)),
          ]),
        );
    Widget facts(List<(String, String)> rows) => LayoutBuilder(
          builder: (context, box) => Wrap(runSpacing: 8, children: [
            for (final (label, value) in rows)
              SizedBox(
                width: (box.maxWidth / 3).floorToDouble(),
                child: MergeSemantics(
                  child: Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(label, style: _inter(11, FontWeight.w400, p.textMuted)),
                      const SizedBox(height: 2),
                      Text(value, style: _inter(13, FontWeight.w500, p.text)),
                    ]),
                  ),
                ),
              ),
          ]),
        );
    final divider = Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Divider(height: 1, color: p.borderSubtle));

    return Column(key: const ValueKey('card-payability'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      divider,
      Row(children: [
        Expanded(child: Semantics(header: true, child: Text('Payability', style: _inter(13, FontWeight.w600, p.text)))),
        if (payability.bills.isNotEmpty) Text(payability.bandLabel, style: _inter(12, FontWeight.w600, tone)),
      ]),
      for (final bill in payability.bills) ...[
        const SizedBox(height: 12),
        head(bill.isBilled ? 'Bill' : 'Next bill, expected', money(bill.amount), due: bill.dueDate),
        const SizedBox(height: 8),
        PaySources(sources: bill.sources, currencySymbol: currencySymbol),
      ],
      divider,
      head('Free money by ${day(m.date)}', money(m.free), weight: FontWeight.w500),
      const SizedBox(height: 8),
      facts([
        ('Balance now', money(m.balance)),
        ('Income', signed(m.income, '+')),
        ('Expenses', m.expenses < 0 ? signed(-m.expenses, '+') : signed(m.expenses, '−')),
        ('Everyday, ${money(m.everydayRate)}/day', signed(m.everyday, '−')),
        ('Savings', signed(m.savings, '−')),
        if (m.otherCards > 0) ('Other cards', signed(m.otherCards, '−')),
      ]),
      divider,
      Semantics(header: true, child: Text('Left to spend on card', style: _inter(13, FontWeight.w500, p.text))),
      const SizedBox(height: 8),
      facts([
        ('Before savings', money(payability.leftBeforeSavings)),
        ('With savings', money(payability.leftWithSavings)),
        ('Your pace', '${money(payability.rate)}/day'),
      ]),
    ]);
  }
}
