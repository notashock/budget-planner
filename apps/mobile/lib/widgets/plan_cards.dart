// Credit cards on the Plan page, drawn like web's PlanCards.jsx.
import 'package:flutter/material.dart';

import '../engine/engine.dart';
import '../models/account.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'glass.dart';
import 'plan_glance.dart';
import 'springs.dart';
import 'web_icons.dart';

TextStyle _inter(double size, FontWeight weight, Color color) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color)
        .copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

String _day(String iso) => formatDisplayDate(iso, includeWeekday: false);

/// The one thing to know about a card now: its bill, or when the next one comes.
Widget _status(AppPalette p, SimulatedCard card, String symbol) {
  final bill = card.openBill;
  final next = card.nextStatementDate;
  final (String text, Color? tone) = bill == null
      ? (next == null ? '' : 'Next bill ${_day(next)}', null)
      : bill.isDraft
          ? ('Bill ready to check · due ${_day(bill.dueDate)}', p.warnInk)
          : bill.isOverdue
              ? ('Overdue since ${_day(bill.dueDate)}', p.badInk)
              : ('Bill ${formatCurrencyWhole(bill.remaining, symbol: symbol)} · due ${_day(bill.dueDate)}', null);
  return Text(text, style: _inter(12, tone == null ? FontWeight.w400 : FontWeight.w600, tone ?? p.textMuted));
}

class _UsedBar extends StatelessWidget {
  const _UsedBar(this.card);
  final SimulatedCard card;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final limit = card.account.creditLimit ?? 0;
    final used = ((card.account.owed ?? 0) / limit).clamp(0.0, 1.0);
    return Semantics(
      label: '${(used * 100).round()}% of the limit used',
      child: ClipRRect(
        borderRadius: BorderRadius.circular(999),
        child: SpringBuilder(
          value: used,
          from: 0,
          builder: (context, filled, _) => LinearProgressIndicator(
            value: filled.clamp(0.0, 1.0),
            minHeight: 4,
            backgroundColor: p.border,
            color: used > 0.8 ? p.bad : (used > 0.5 ? p.warn : p.accent),
          ),
        ),
      ),
    );
  }
}

/// "Cards": what each card owes and its bill. A row filters the page to that card.
class PlanCardsSection extends StatelessWidget {
  const PlanCardsSection({super.key, required this.cards, required this.currencySymbol, required this.onSelected});
  final List<SimulatedCard> cards;
  final String currencySymbol;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    return PlanCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Semantics(header: true, child: Text('Cards', style: _inter(13, FontWeight.w600, p.text)))),
          RollingAmount(
              value: cards.fold(0, (sum, c) => sum + (c.account.owed ?? 0)),
              format: money,
              style: _inter(15, FontWeight.w700, p.text)),
        ]),
        const SizedBox(height: 10),
        Material(
          color: p.surfaceSubtle,
          borderRadius: BorderRadius.circular(14),
          clipBehavior: Clip.antiAlias,
          child: Column(children: [
            for (final (i, card) in cards.indexed)
              InkWell(
                key: ValueKey('plan-card-${card.account.id}'),
                onTap: () => onSelected(card.account.id),
                child: Container(
                  decoration: BoxDecoration(border: i > 0 ? Border(top: BorderSide(color: p.border)) : null),
                  padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Row(children: [
                      WebIcon(WebIcons.creditCard, size: 16, color: p.textSecondary),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(card.account.name.isEmpty ? 'Card' : card.account.name,
                              maxLines: 1, overflow: TextOverflow.ellipsis, style: _inter(15, FontWeight.w500, p.text)),
                          const SizedBox(height: 2),
                          _status(p, card, currencySymbol),
                        ]),
                      ),
                      const SizedBox(width: 10),
                      Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                        Text(money(card.account.owed ?? 0), style: _inter(14, FontWeight.w600, p.text)),
                        if ((card.account.creditLimit ?? 0) > 0) ...[
                          const SizedBox(height: 2),
                          Text('of ${money(card.account.creditLimit!)}', style: _inter(12, FontWeight.w400, p.textMuted)),
                        ],
                      ]),
                    ]),
                    if ((card.account.creditLimit ?? 0) > 0) ...[const SizedBox(height: 8), _UsedBar(card)],
                  ]),
                ),
              ),
          ]),
        ),
      ]),
    );
  }
}

/// The top of Plan while it is filtered to one card, in place of safe to spend. A tap opens its Details.
class PlanCardSummary extends StatelessWidget {
  const PlanCardSummary({super.key, required this.card, required this.currencySymbol, required this.onOpenDetails});
  final SimulatedCard card;
  final String currencySymbol;
  final VoidCallback onOpenDetails;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    final owed = card.account.owed ?? 0;
    final limit = card.account.creditLimit ?? 0;
    final facts = [
      // An earlier month has no open bill, so billed is what is owed and not unbilled
      ('Billed', owed > card.unbilled ? owed - card.unbilled : 0),
      ('Unbilled', card.unbilled),
      if (limit > 0) ('Limit left', limit > owed ? limit - owed : 0),
    ];
    return Material(
      color: p.glassFill,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: p.glassEdge)),
      clipBehavior: Clip.antiAlias,
      child: Semantics(
        button: true,
        hint: 'Details',
        child: InkWell(
          key: const Key('plan-card-owed'),
          onTap: onOpenDetails,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Text('Owed', style: _inter(13, FontWeight.w600, p.text)),
                const SizedBox(width: 12),
                Expanded(child: Align(alignment: AlignmentDirectional.centerEnd, child: _status(p, card, currencySymbol))),
                const SizedBox(width: 4),
                WebIcon(WebIcons.chevronRight, size: 16, color: p.textMuted),
              ]),
              const SizedBox(height: 8),
              Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
                Expanded(
                  child: Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: RollingAmount(value: owed, format: money, style: _inter(32, FontWeight.w700, p.text).copyWith(height: 1.05, letterSpacing: -0.96)),
                  ),
                ),
                if (limit > 0) Text('of ${money(limit)}', style: _inter(12, FontWeight.w400, p.textMuted)),
              ]),
              if (limit > 0) ...[const SizedBox(height: 10), _UsedBar(card)],
              const SizedBox(height: 12),
              Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                for (final (i, (label, value)) in facts.indexed)
                  Column(crossAxisAlignment: i == facts.length - 1 ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
                    Text(label, style: _inter(12, FontWeight.w400, p.textMuted)),
                    const SizedBox(height: 2),
                    Text(money(value), style: _inter(14, FontWeight.w600, p.text)),
                  ]),
              ]),
            ]),
          ),
        ),
      ),
    );
  }
}
