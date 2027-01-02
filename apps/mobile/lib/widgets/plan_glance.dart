// The top of the Plan page, drawn like web's MonthHealthHero, CashAllocationBar
// and UpcomingOutflows (sizes measured from the web page at 393 px wide).
import 'package:flutter/material.dart';

import '../engine/engine.dart';
import '../engine/plan_insights.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'min_tap.dart';
import 'springs.dart';
import 'web_icons.dart';
import 'glass.dart';

const _tabular = [FontFeature.tabularFigures()];

TextStyle _inter(double size, FontWeight weight, Color color, {double? letterSpacing}) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color, letterSpacing: letterSpacing ?? 0)
        .copyWith(fontFeatures: _tabular);

/// web's `.summary-card`: surface, 1 px border, 14 radius.
class PlanCard extends StatelessWidget {
  const PlanCard({super.key, required this.child, this.padding = const EdgeInsets.fromLTRB(16, 14, 16, 14)});
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      padding: padding,
      decoration: BoxDecoration(
        color: p.glassFill,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: p.glassEdge),
      ),
      child: child,
    );
  }
}

Color verdictColor(AppPalette p, MonthVerdict v) => switch (v.key) {
      'critical' => p.bad,
      'tight' => p.warn,
      _ => p.good,
    };

class MonthHealthHero extends StatelessWidget {
  const MonthHealthHero({
    super.key,
    required this.rate,
    required this.caption,
    required this.verdict,
    required this.balances,
    required this.currentDay,
    required this.currencySymbol,
    required this.detailsOpen,
    required this.onToggleDetails,
    this.split,
  });

  final int rate;

  /// What [rate] is (spendCaption).
  final ({String label, String? note}) caption;
  final MonthVerdict verdict;
  final List<int> balances;
  final int? currentDay;
  final String currencySymbol;
  final bool detailsOpen;
  final VoidCallback onToggleDetails;

  /// The [CashAllocationBar], below in the same card.
  final Widget? split;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    String whole(int v) => formatCurrencyWhole((v < 0 ? 0 : v) ~/ 100 * 100, symbol: currencySymbol);
    final amount = whole(rate);
    final (:label, :note) = caption;
    final hero = Semantics(
      button: true,
      expanded: detailsOpen,
      label: '${['$amount $label', verdict.label, ?note].join(', ')}. ${detailsOpen ? 'Hide' : 'Show'} details',
      excludeSemantics: true,
      onTap: onToggleDetails,
      child: InkWell(
        key: const Key('plan-hero'),
        onTap: onToggleDetails,
        child: Stack(children: [
          PositionedDirectional(top: 14, end: 12, child: WebIcon(WebIcons.chevronRight, size: 16, color: p.textMuted)),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
            child: SizedBox(
              width: double.infinity,
              child: Column(
                children: [
                  RollingAmount(
                      value: rate,
                      format: whole,
                      style: _inter(32, FontWeight.w700, p.text, letterSpacing: -0.96).copyWith(height: 1.05)),
                  const SizedBox(height: 4),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Container(
                        key: Key('verdict-${verdict.key}'),
                        width: 8,
                        height: 8,
                        decoration: BoxDecoration(color: verdictColor(p, verdict), shape: BoxShape.circle),
                      ),
                      const SizedBox(width: 6),
                      Flexible(
                        child: Text([label, ?note].join(' · '),
                            style: AppTypography.inter(fontSize: 13, color: p.textSecondary)),
                      ),
                    ],
                  ),
                  if (balances.length >= 2) ...[
                    const SizedBox(height: 4 + 8),
                    SizedBox(
                      height: 48,
                      width: double.infinity,
                      child: CustomPaint(painter: BalanceSparkline(balances, currentDay, p.borderStrong, p.text)),
                    ),
                  ],
                ],
              ),
            ),
          ),
        ]),
      ),
    );
    return Material(
      color: p.glassFill,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: p.glassEdge)),
      clipBehavior: Clip.antiAlias,
      child: split == null ? hero : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [hero, split!]),
    );
  }
}

class BalanceSparkline extends CustomPainter {
  BalanceSparkline(this.values, this.currentDay, this.planColor, this.pastColor);
  final List<int> values;
  final int? currentDay;
  final Color planColor, pastColor;

  @override
  void paint(Canvas canvas, Size size) {
    const pad = 3.0;
    final lo = values.reduce((a, b) => a < b ? a : b), hi = values.reduce((a, b) => a > b ? a : b);
    final span = (hi - lo) == 0 ? 1 : hi - lo;
    Offset pt(int i) => Offset(pad + i / (values.length - 1) * (size.width - 2 * pad),
        pad + (1 - (values[i] - lo) / span) * (size.height - 2 * pad));
    final today = currentDay == null ? values.length - 1 : currentDay!.clamp(1, values.length) - 1;
    Path line(int last) {
      final path = Path()..moveTo(pt(0).dx, pt(0).dy);
      for (var i = 1; i <= last; i++) {
        path.lineTo(pt(i).dx, pt(i).dy);
      }
      return path;
    }

    Paint stroke(Color c) => Paint()
      ..color = c
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round;
    canvas.drawPath(line(values.length - 1), stroke(planColor));
    canvas.drawPath(line(today), stroke(pastColor));
    canvas.drawCircle(pt(today), 3.5, Paint()..color = pastColor);
  }

  @override
  bool shouldRepaint(BalanceSparkline old) =>
      old.values != values || old.currentDay != currentDay || old.planColor != planColor || old.pastColor != pastColor;
}

const _segmentLabels = {
  'committed': 'Upcoming bills',
  'held': 'Held for others',
  'cards': 'Owed on cards',
  'savings': 'Savings',
  'free': 'Free to spend',
  'shortfall': 'Shortfall',
};

/// The lower part of [MonthHealthHero]'s card, with the line above it.
class CashAllocationBar extends StatelessWidget {
  const CashAllocationBar({super.key, required this.todayBalance, required this.allocation, required this.currencySymbol, this.onOpenWealth, this.savingsFor = const []});
  final VoidCallback? onOpenWealth;
  final int todayBalance;
  final CashAllocation allocation;

  /// What the savings are for, listed under them (ADR 0108).
  final List<SavingsLine> savingsFor;
  final String currencySymbol;

  @override
  Widget build(BuildContext context) {
    if (allocation.total <= 0) return const SizedBox.shrink();
    int of(String key) => allocation.segments.where((s) => s.key == key).firstOrNull?.amount ?? 0;
    final savings = of('floor') + of('goals');
    SplitPart part(String key, int amount, [List<SavingsLine> lines = const []]) =>
        (key: key, label: _segmentLabels[key]!, amount: amount, lines: lines);
    return SplitBar(
      title: "After today's bills",
      name: "Today's balance split",
      total: todayBalance < 0 ? 0 : todayBalance,
      parts: [
        for (final key in const ['committed', 'held', 'cards'])
          if (of(key) > 0) part(key, of(key)),
        if (savings > 0) part('savings', savings, savingsFor),
        for (final key in const ['free', 'shortfall'])
          if (of(key) > 0) part(key, of(key)),
      ],
      currencySymbol: currencySymbol,
      onOpen: onOpenWealth,
      openHint: 'Open Wealth',
      openKey: const ValueKey('open-wealth'),
    );
  }
}

/// `key` picks the colour and pattern; `lines` are listed under the part.
typedef SplitPart = ({String key, String label, int amount, List<SavingsLine> lines});

/// An amount as a bar of its parts, each named with its amount below (web's SplitBar), under a line.
class SplitBar extends StatelessWidget {
  const SplitBar({
    super.key,
    required this.title,
    String? name,
    required this.total,
    required this.parts,
    required this.currencySymbol,
    this.onOpen,
    this.openHint,
    this.openKey,
  }) : name = name ?? title;
  final String title, name;
  final int total;

  final List<SplitPart> parts;
  final String currencySymbol;
  final VoidCallback? onOpen;
  final String? openHint;
  final Key? openKey;

  Color _colour(AppPalette p, String key) => switch (key) {
        'committed' || 'held' => p.indigo,
        'cards' => p.cyan,
        'everyday' => p.accent,
        'savings' || 'goals' => p.goal,
        'free' => p.good,
        _ => p.bad,
      };

  /// web dots held money,
  /// so the bar never relies on colour alone.
  Widget _swatch(AppPalette p, String key, BoxConstraints c) => Container(
        constraints: c,
        color: _colour(p, key),
        child: switch (key) {
          'held' => CustomPaint(painter: _Pattern(p.surface.withValues(alpha: 0.6))),
          _ => null,
        },
      );

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final sum = parts.fold(0, (all, s) => all + s.amount);
    // Rounded down, as on web: never show more than there is
    String money(int v) => formatCurrencyWhole((v / 100).floor() * 100, symbol: currencySymbol);
    final summary = parts
        .map((s) => '${s.label} ${money(s.amount)} (${(s.amount / sum * 100).round()}%)')
        .join(', ');
    final split = Container(
      margin: const EdgeInsets.symmetric(horizontal: 14),
      padding: const EdgeInsets.symmetric(vertical: 14),
      decoration: BoxDecoration(border: Border(top: BorderSide(color: p.border))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            Expanded(child: Text(title, style: _inter(12, FontWeight.w600, p.textSecondary))),
            RollingAmount(value: total, format: money, style: _inter(13, FontWeight.w600, p.text)),
            if (onOpen != null) ...[const SizedBox(width: 4), WebIcon(WebIcons.chevronRight, size: 16, color: p.textMuted)],
          ]),
          const SizedBox(height: 8),
          Semantics(
            image: true,
            label: '$name: $summary',
            child: SizedBox(
              height: 8,
              child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                for (final (i, s) in parts.indexed) ...[
                  if (i > 0) const SizedBox(width: 2),
                  Expanded(
                    flex: s.amount,
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(999),
                      child: _swatch(p, s.key, const BoxConstraints(minWidth: 3)),
                    ),
                  ),
                ],
              ]),
            ),
          ),
          const SizedBox(height: 8),
          for (final (i, s) in parts.indexed) ...[
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 4),
              child: ExcludeSemantics(
                child: Row(children: [
                  ClipRRect(
                      borderRadius: BorderRadius.circular(3),
                      child: _swatch(p, s.key, const BoxConstraints.tightFor(width: 10, height: 10))),
                  const SizedBox(width: 6),
                  Expanded(child: Text(s.label, style: _inter(12, FontWeight.w400, p.textSecondary))),
                  Text(money(s.amount), style: _inter(12, FontWeight.w600, p.text)),
                ]),
              ),
            ),
            for (final line in s.lines)
              Padding(
                padding: const EdgeInsets.only(top: 4, left: 16),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Text(
                      line.remaining > 0 ? '${line.label} (${money(line.remaining)} remaining)' : line.label,
                      style: _inter(12, FontWeight.w400, p.textMuted),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(money(line.amount), style: _inter(12, FontWeight.w600, p.text)),
                ]),
              ),
          ],
        ],
      ),
    );
    if (onOpen == null) return split;
    return Semantics(
      button: true,
      hint: openHint,
      child: InkWell(key: openKey, onTap: onOpen, child: split),
    );
  }
}

/// web's UnbilledCardsNotice: card spending not on a bill yet (ADR 0083). Never
/// part of today's money; it says whether today's balance could clear it. Sits
/// inside [DueSoonCard].
class UnbilledCardsNotice extends StatelessWidget {
  const UnbilledCardsNotice({super.key, required this.unbilled, required this.currencySymbol});
  final UnbilledCards unbilled;
  final String currencySymbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final ok = unbilled.status == 'free';
    return Column(
      key: const ValueKey('unbilled-notice'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(children: [
          Expanded(child: Semantics(header: true, child: Text('Unbilled on cards', style: _inter(13, FontWeight.w600, p.text)))),
          Text(formatCurrencyWhole(unbilled.amount, symbol: currencySymbol), style: _inter(15, FontWeight.w700, p.text)),
        ]),
        if (unbilled.dueDate != null) ...[
          const SizedBox(height: 2),
          Text('Due ${formatDisplayDate(unbilled.dueDate!, includeWeekday: false)}',
              style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
        ],
        const SizedBox(height: 10),
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(color: ok ? p.accent.withValues(alpha: 0.14) : p.warnSubtle, borderRadius: BorderRadius.circular(10)),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsets.only(top: 1),
              child: WebIcon(ok ? WebIcons.checkCircle : WebIcons.alertTriangle, size: 14, color: ok ? p.accent : p.warnInk),
            ),
            const SizedBox(width: 8),
            Expanded(child: Text(unbilled.message, style: _inter(12, FontWeight.w400, ok ? p.text : p.warnInk).copyWith(height: 1.45))),
          ]),
        ),
      ],
    );
  }
}

/// web's UpcomingOutflows with title "Due soon" and three rows, then unbilled
/// card spending. Without [today] only the second part shows.
class DueSoonCard extends StatelessWidget {
  const DueSoonCard({super.key, required this.events, required this.today, required this.currencySymbol, this.onPay, this.maxRows = 3, this.unbilled});
  final List<TimelineEvent> events;
  final String? today;
  final String currencySymbol;
  final void Function(TimelineEvent)? onPay;
  final int maxRows;
  final UnbilledCards? unbilled;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final today = this.today;
    final notice = unbilled == null ? null : UnbilledCardsNotice(unbilled: unbilled!, currencySymbol: currencySymbol);
    if (today == null) return notice == null ? const SizedBox.shrink() : PlanCard(child: notice);
    final r = getUpcomingOutflows(events, today);
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    final n = r.items.length;
    final sub = [
      if (n > 0) '$n payment${n == 1 ? '' : 's'}',
      if (r.overdueCount > 0) '${r.overdueCount} overdue',
      if (r.daysToSalary != null) r.daysToSalary == 0 ? 'salary due today' : '${r.daysToSalary} day${r.daysToSalary == 1 ? '' : 's'} to salary',
    ].join(' · ');
    final shown = r.items.take(maxRows).toList();
    return PlanCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            Expanded(child: Semantics(header: true, child: Text('Due soon', style: _inter(13, FontWeight.w600, p.text)))),
            RollingAmount(value: r.total, format: money, style: _inter(15, FontWeight.w700, p.text)),
          ]),
          if (sub.isNotEmpty) ...[
            const SizedBox(height: 2),
            Text(sub, style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
          ],
          const SizedBox(height: 10),
          if (n == 0)
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: p.goodSubtle, borderRadius: BorderRadius.circular(10)),
              child: Row(children: [
                WebIcon(WebIcons.checkCircle, color: p.good),
                const SizedBox(width: 8),
                Expanded(child: Text('Nothing to pay this week.', style: _inter(13, FontWeight.w500, p.good))),
              ]),
            )
          else
            Container(
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(14)),
              child: MotionList(children: [
                for (final (i, item) in shown.indexed)
                  KeyedSubtree(
                    key: ValueKey('${item.event.transactionId ?? item.event.name}@${item.dueDate}'),
                    child: _row(context, p, item, i > 0, money),
                  ),
              ]),
            ),
          if (n > shown.length) ...[
            const SizedBox(height: 8),
            Text('+${n - shown.length} more in details.', style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
          ],
          if (notice != null) ...[
            const SizedBox(height: 20),
            notice,
          ],
        ],
      ),
    );
  }

  /// A row laid out like the Transactions list's planned rows.
  Widget _row(BuildContext context, AppPalette p, UpcomingItem item, bool divider, String Function(int) money) {
    final e = item.event;
    final when = item.isOverdue
        ? 'Overdue · ${formatDisplayDate(item.dueDate)}'
        : item.isDueToday
            ? 'Due today'
            : formatDisplayDate(e.date);
    final alert = item.isOverdue ? p.badInk : (item.isDueToday ? p.warnInk : null);
    final name = e.name.isEmpty ? 'Planned payment' : e.name;
    final canPay = onPay != null && (e.transactionId ?? (e.id.isEmpty ? null : e.id)) != null;
    return Material(
      color: Colors.transparent,
      child: Container(
        constraints: const BoxConstraints(minHeight: 58),
        decoration: BoxDecoration(border: divider ? Border(top: BorderSide(color: p.border)) : null),
        child: Row(children: [
          if (canPay)
            Semantics(
              button: true,
              label: 'Mark $name as paid',
              excludeSemantics: true,
              onTap: () => onPay!(e),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => onPay!(e),
                child: MinTap(
                  child: Container(
                    width: 22,
                    height: 22,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(color: item.isOverdue ? p.bad : (item.isDueToday ? p.warn : p.borderStrong), width: 1.5),
                    ),
                  ),
                ),
              ),
            )
          else
            const SizedBox(width: 14),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _inter(15, FontWeight.w500, p.text)),
                const SizedBox(height: 2),
                Text(when, style: _inter(12, alert == null ? FontWeight.w400 : FontWeight.w600, alert ?? p.textMuted)),
              ]),
            ),
          ),
          const SizedBox(width: 10),
          Text(money(item.outflow), style: _inter(14, FontWeight.w600, p.text)),
          const SizedBox(width: 14),
        ]),
      ),
    );
  }
}

/// Dots.
class _Pattern extends CustomPainter {
  _Pattern(this.color);
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = color;
    for (var x = 2.0; x < size.width; x += 4) {
      for (var y = 2.0; y < size.height; y += 4) {
        canvas.drawCircle(Offset(x, y), 0.9, paint);
      }
    }
  }

  @override
  bool shouldRepaint(_Pattern old) => old.color != color;
}

/// web's AllowancePaceMeter: the unplanned allowance used so far against an
/// even pace for today. Shows nothing without an allowance.
class AllowancePaceMeter extends StatelessWidget {
  const AllowancePaceMeter({
    super.key,
    required this.unplannedAllowance,
    required this.totalUnplannedSpent,
    required this.daysElapsed,
    required this.daysInMonth,
    required this.currencySymbol,
  });
  final int unplannedAllowance, totalUnplannedSpent, daysElapsed, daysInMonth;
  final String currencySymbol;

  @override
  Widget build(BuildContext context) {
    final pace = getAllowancePace(
      unplannedAllowance: unplannedAllowance,
      totalUnplannedSpent: totalUnplannedSpent,
      daysElapsed: daysElapsed,
      daysInMonth: daysInMonth,
    );
    if (pace == null) return const SizedBox.shrink();
    final p = context.palette;
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    String whole(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    final over = pace.status == 'over';
    final (label, icon) = switch (pace.status) {
      'over' => ('Over pace', WebIcons.alertTriangle),
      'under' => ('Under pace', WebIcons.trendingDown),
      _ => ('On pace', WebIcons.checkCircle),
    };
    final statusFg = over ? p.warnInk : p.good;
    final statusBg = over ? p.warnSubtle : p.goodSubtle;
    final fill = over ? p.warn : p.indigo;
    return PlanCard(
      key: const ValueKey('allowance-pace'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Expanded(child: Semantics(header: true, child: Text('Unplanned allowance', style: _inter(13, FontWeight.w600, p.text)))),
          Container(
            height: 22,
            padding: const EdgeInsets.symmetric(horizontal: 9),
            decoration: BoxDecoration(color: statusBg, borderRadius: BorderRadius.circular(999)),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              WebIcon(icon, size: 12, color: statusFg),
              const SizedBox(width: 5),
              Text(label, style: _inter(11, FontWeight.w600, statusFg)),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        Wrap(crossAxisAlignment: WrapCrossAlignment.end, spacing: 6, children: [
          Text(whole(pace.spent), style: _inter(22, FontWeight.w700, p.text, letterSpacing: -0.44)),
          Padding(
            padding: const EdgeInsets.only(bottom: 3),
            child: Text('of ${whole(pace.allowance)} used', style: _inter(13, FontWeight.w400, p.textSecondary)),
          ),
        ]),
        const SizedBox(height: 10),
        Semantics(
          label: 'Allowance used: ${money(pace.spent)} of ${money(pace.allowance)}; expected by today ${money(pace.expectedByToday)}',
          child: SizedBox(
            height: 18,
            child: LayoutBuilder(builder: (context, c) {
              final w = c.maxWidth;
              return Stack(clipBehavior: Clip.none, alignment: Alignment.centerLeft, children: [
                Container(height: 10, decoration: BoxDecoration(color: fill.withAlpha(36), borderRadius: BorderRadius.circular(999))),
                Container(
                  height: 10,
                  width: (w * pace.usedRatio).clamp(4, w).toDouble(),
                  decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(999)),
                ),
                Positioned(
                  left: (w * pace.expectedRatio - 1.5).clamp(0, w - 3).toDouble(),
                  top: 0,
                  bottom: 0,
                  child: Container(
                    width: 3,
                    decoration: BoxDecoration(
                      color: p.text,
                      borderRadius: BorderRadius.circular(2),
                      border: Border.all(color: p.surface, width: 0.5),
                    ),
                  ),
                ),
              ]);
            }),
          ),
        ),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(
            child: Text.rich(TextSpan(style: _inter(12, FontWeight.w400, p.textSecondary), children: [
              const TextSpan(text: 'Expected by today '),
              TextSpan(text: money(pace.expectedByToday), style: _inter(12, FontWeight.w600, p.text)),
            ])),
          ),
          Text.rich(TextSpan(style: _inter(12, FontWeight.w400, p.textSecondary), children: [
            TextSpan(text: pace.left >= 0 ? 'Left ' : 'Over by '),
            TextSpan(text: money(pace.left.abs()), style: _inter(12, FontWeight.w600, p.text)),
          ])),
        ]),
      ]),
    );
  }
}
