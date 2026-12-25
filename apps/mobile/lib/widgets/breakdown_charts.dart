import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../engine/currency.dart';
import '../models/breakdown.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

/// The parts of the Details screen, drawn like web's BreakdownCharts.jsx.

const _shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
String monthName(BreakdownPeriod m, {bool withYear = false}) => '${_shortMonths[m.month - 1]}${withYear ? ' ${m.year}' : ''}';

/// 'Nov' from '2026-11'.
String monthNameOf(String key) => _shortMonths[int.parse(key.substring(5)) - 1];

String addDays(String iso, int n) => DateTime.parse('${iso}T00:00:00Z').add(Duration(days: n)).toIso8601String().substring(0, 10);

TextStyle _text(double size, Color color, [FontWeight weight = FontWeight.w400]) =>
    AppTypography.inter(fontSize: size, fontWeight: weight, color: color).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);

/// What a mark stands for; the colour follows it everywhere. Spending is the
/// accent, which the user can change; money in is plain ink.
enum Tone { accent, moneyIn, out, bill, before }

Color toneColor(AppPalette p, Tone t) => switch (t) {
      // Grey in dark, where a device accent can be nearly as light as white
      Tone.moneyIn => p.surface.computeLuminance() < 0.2 ? p.textMuted : p.text,
      Tone.accent || Tone.out => p.accent,
      Tone.bill => Color.lerp(p.surface, p.accent, 0.45)!,
      Tone.before => p.borderStrong,
    };

/// A solid card, titled when [title] is given, with the figures being pointed at in [meta].
class BreakdownCard extends StatelessWidget {
  const BreakdownCard({super.key, this.title, this.meta = const [], required this.child, this.padding = const EdgeInsets.all(14)});
  final String? title;
  final List<Widget> meta;
  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Container(
      padding: padding,
      decoration: BoxDecoration(color: p.surface, borderRadius: BorderRadius.circular(14), border: Border.all(color: p.border)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (title != null) ...[
          Semantics(header: true, child: Text(title!, style: _text(14, p.text, FontWeight.w600))),
          if (meta.isNotEmpty) ...[const SizedBox(height: 4), Wrap(spacing: 10, runSpacing: 2, children: meta)],
          const SizedBox(height: 12),
        ],
        child,
      ]),
    );
  }
}

/// Swatch, name and value: the legend and the readout in one.
class ToneKey extends StatelessWidget {
  const ToneKey(this.tone, this.label, {super.key, this.value, this.size = 12});
  final Tone tone;
  final String label;
  final String? value;
  final double size;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Text.rich(TextSpan(style: _text(size, p.textSecondary), children: [
      WidgetSpan(
        alignment: PlaceholderAlignment.middle,
        child: Container(
          width: 8,
          height: 8,
          margin: const EdgeInsets.only(right: 5),
          decoration: BoxDecoration(color: toneColor(p, tone), borderRadius: BorderRadius.circular(2)),
        ),
      ),
      TextSpan(text: label),
      if (value != null) TextSpan(text: ' $value', style: _text(size, p.text, FontWeight.w600)),
    ]));
  }
}

class MetaText extends StatelessWidget {
  const MetaText(this.text, {super.key, this.strong = false});
  final String text;
  final bool strong;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Text(text, style: _text(12, strong ? p.text : p.textMuted, strong ? FontWeight.w600 : FontWeight.w400));
  }
}

/// Which way a figure moved, and whether that is good news: an arrow, not only a colour.
class DeltaText extends StatelessWidget {
  const DeltaText(this.change, {super.key, required this.symbol, this.upIsGood = true, this.isMoney = true, this.against});
  final Change? change;
  final String symbol;
  final bool upIsGood, isMoney;
  final String? against;

  @override
  Widget build(BuildContext context) {
    final c = change;
    if (c == null) return const SizedBox.shrink();
    final p = context.palette;
    final than = against ?? 'before';
    if (c.diff == 0 || c.pct == 0) {
      return Text('Same', semanticsLabel: 'Same as $than', style: _text(12, p.textMuted, FontWeight.w600));
    }
    final up = c.diff > 0;
    final pct = c.pct?.abs();
    final size = !isMoney
        ? '${c.diff.abs()}'
        : pct != null && pct < 1000
            ? '$pct%'
            : formatCurrencyWhole(c.diff.abs(), symbol: symbol);
    return Text(
      '${up ? '▲' : '▼'} $size',
      semanticsLabel: '$size ${up ? 'more' : 'less'} than $than',
      style: _text(12, up == upIsGood ? p.goodInk : p.badInk, FontWeight.w600),
    );
  }
}

/// A headline figure: its change at the top right, the amount it is measured against under it.
class StatCard extends StatelessWidget {
  const StatCard({super.key, required this.label, required this.value, this.delta, this.note, this.trend, this.tone = Tone.accent});
  final String label, value;
  final DeltaText? delta;
  final String? note;
  final List<int>? trend;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final d = delta, change = d?.change;
    return BreakdownCard(
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(label, style: _text(12, p.textSecondary, FontWeight.w500))),
          if (change != null) ...[const SizedBox(width: 6), d!],
        ]),
        const SizedBox(height: 4),
        FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(value, style: _text(22, p.text, FontWeight.w700))),
        const SizedBox(height: 4),
        SizedBox(
          width: double.infinity,
          child: Wrap(alignment: WrapAlignment.spaceBetween, spacing: 6, runSpacing: 2, children: [
            if (change != null) MetaText('vs ${d!.isMoney ? formatCurrencyWhole(change.previous, symbol: d.symbol) : change.previous}'),
            if (note != null) MetaText(note!) else if (change == null) const MetaText(''),
          ]),
        ),
        if ((trend?.length ?? 0) >= 2) ...[
          const SizedBox(height: 8),
          ExcludeSemantics(
            child: SizedBox(height: 28, width: double.infinity, child: CustomPaint(painter: _TrendPainter(trend!, p.borderStrong, toneColor(p, tone)))),
          ),
        ],
      ]),
    );
  }
}

class _TrendPainter extends CustomPainter {
  _TrendPainter(this.values, this.line, this.dot);
  final List<int> values;
  final Color line, dot;

  @override
  void paint(Canvas canvas, Size size) {
    const pad = 4.0;
    final lo = values.reduce(math.min), hi = values.reduce(math.max);
    Offset at(int i) => Offset(
          pad + i / (values.length - 1) * (size.width - 2 * pad),
          hi == lo ? size.height / 2 : pad + (1 - (values[i] - lo) / (hi - lo)) * (size.height - 2 * pad),
        );
    canvas.drawPath(Path()..addPolygon([for (var i = 0; i < values.length; i++) at(i)], false), _stroke(line));
    canvas.drawCircle(at(values.length - 1), 4, Paint()..color = dot);
  }

  @override
  bool shouldRepaint(_TrendPainter old) => old.values != values || old.line != line || old.dot != dot;
}

Paint _stroke(Color c) => Paint()
  ..color = c
  ..style = PaintingStyle.stroke
  ..strokeWidth = 2
  ..strokeJoin = StrokeJoin.round
  ..strokeCap = StrokeCap.round;

/// Round steps of 1, 2 or 5 covering both ends, about three of them (web's niceTicks).
List<int> niceTicks(int min, int max) {
  final lo = math.min(0, min), hi = math.max(max, 100);
  final raw = (hi - lo) / 3;
  final base = math.pow(10, (math.log(raw) / math.ln10).floor()).toDouble();
  final f = raw / base;
  final step = math.max(1, ((f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * base).round());
  final first = (lo / step).floor(), last = (hi / step).ceil();
  return [for (var i = first; i <= last; i++) i * step];
}

typedef _Draw = void Function(Canvas canvas, Rect plot, double Function(num value) y);

/// Grid lines with their amounts, labels under the plot, and marks from [draw].
/// [onPoint] gets how far across the plot a finger is, 0 to 1.
class _Plot extends StatelessWidget {
  const _Plot({required this.min, required this.max, required this.symbol, required this.labels, required this.draw, required this.semantics, this.onPoint});
  final int min, max;
  final String symbol, semantics;

  /// Text, how far across, and whether it stands out.
  final List<(String, double, bool)> labels;
  final _Draw draw;
  final ValueChanged<double>? onPoint;

  static const _left = 44.0;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Semantics(
      container: true,
      image: true,
      label: semantics,
      excludeSemantics: true,
      child: LayoutBuilder(builder: (context, box) {
        void point(Offset at) => onPoint?.call(((at.dx - _left) / (box.maxWidth - _left)).clamp(0.0, 1.0));
        return GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapUp: (d) => point(d.localPosition),
          onHorizontalDragUpdate: (d) => point(d.localPosition),
          child: RepaintBoundary(
            child: CustomPaint(
              size: Size(box.maxWidth, 176),
              painter: _PlotPainter(niceTicks(min, max), symbol, labels, draw, p, MediaQuery.textScalerOf(context).clamp(maxScaleFactor: 1.3)),
            ),
          ),
        );
      }),
    );
  }
}

class _PlotPainter extends CustomPainter {
  _PlotPainter(this.ticks, this.symbol, this.labels, this.draw, this.p, this.scaler);
  final List<int> ticks;
  final String symbol;
  final List<(String, double, bool)> labels;
  final _Draw draw;
  final AppPalette p;
  final TextScaler scaler;

  TextPainter _label(String text, {bool strong = false}) => TextPainter(
        text: TextSpan(text: text, style: _text(11, strong ? p.text : p.textMuted, strong ? FontWeight.w600 : FontWeight.w400)),
        textDirection: TextDirection.ltr,
        textScaler: scaler,
      )..layout();

  @override
  void paint(Canvas canvas, Size size) {
    final plot = Rect.fromLTRB(_Plot._left, 8, size.width, size.height - 22);
    double y(num v) => plot.bottom - (v - ticks.first) / (ticks.last - ticks.first) * plot.height;
    for (final t in ticks) {
      canvas.drawLine(Offset(plot.left, y(t)), Offset(plot.right, y(t)), Paint()..color = t == 0 ? p.borderStrong : p.borderSubtle);
      final label = _label(formatCompactCurrency(t, symbol: symbol));
      label.paint(canvas, Offset(plot.left - 6 - label.width, y(t) - label.height / 2));
    }
    draw(canvas, plot, y);
    for (final (text, at, strong) in labels) {
      final label = _label(text, strong: strong);
      final x = (plot.left + at * plot.width - label.width / 2).clamp(plot.left, plot.right - label.width);
      label.paint(canvas, Offset(x, plot.bottom + 6));
    }
  }

  @override
  bool shouldRepaint(_PlotPainter old) => true;
}

void _bar(Canvas canvas, double left, double width, double top, double bottom, Color color, {double radius = 3}) {
  if (bottom - top <= 0) return;
  final r = Radius.circular(math.min(radius, bottom - top));
  canvas.drawRRect(RRect.fromLTRBAndCorners(left, top, left + width, bottom, topLeft: r, topRight: r), Paint()..color = color);
}

/// Money in and out side by side for each month. A tap opens that month.
class MonthBars extends StatelessWidget {
  const MonthBars({super.key, required this.months, required this.isAccount, required this.selectedKey, required this.onSelect, required this.symbol});
  final List<BreakdownPeriod> months;
  final bool isAccount;
  final String? selectedKey;
  final ValueChanged<String> onSelect;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final (inKey, outKey) = isAccount ? ('moneyIn', 'moneyOut') : ('income', 'spent');
    final (inLabel, outLabel) = isAccount ? ('Money in', 'Money out') : ('Income', 'Spent');
    String money(int v) => formatCurrencyWhole(v, symbol: symbol);
    final n = months.length;
    final shown = months.where((m) => m.key == selectedKey).firstOrNull ?? months.last;
    return BreakdownCard(
      title: '$inLabel and ${outLabel.toLowerCase()}',
      meta: [
        MetaText(monthName(shown)),
        ToneKey(Tone.moneyIn, inLabel, value: money(shown[inKey])),
        ToneKey(Tone.out, outLabel, value: money(shown[outKey])),
      ],
      child: _Plot(
        min: 0,
        max: months.map((m) => math.max(m[inKey], m[outKey])).reduce(math.max),
        symbol: symbol,
        labels: [for (final (i, m) in months.indexed) (monthName(m), (i + 0.5) / n, m.key == selectedKey)],
        semantics: [for (final m in months) '${monthName(m)}: ${money(m[inKey])} in, ${money(m[outKey])} out'].join('. '),
        onPoint: (at) => onSelect(months[math.min(n - 1, (at * n).floor())].key),
        draw: (canvas, plot, y) {
          final slot = plot.width / n, w = math.min(slot * 0.36, 16.0);
          for (final (i, m) in months.indexed) {
            final mid = plot.left + (i + 0.5) * slot;
            if (m.key == selectedKey) {
              canvas.drawRRect(
                RRect.fromRectAndRadius(Rect.fromLTRB(mid - slot / 2, plot.top, mid + slot / 2, plot.bottom), const Radius.circular(6)),
                Paint()..color = p.surfaceSubtle,
              );
            }
            _bar(canvas, mid - 1 - w, w, y(math.max(0, m[inKey])), plot.bottom, toneColor(p, Tone.moneyIn));
            _bar(canvas, mid + 1, w, y(math.max(0, m[outKey])), plot.bottom, p.accent);
          }
        },
      ),
    );
  }
}

/// Everyday spending and bills for each day, with the everyday average as a dashed line.
class DayBars extends StatefulWidget {
  const DayBars({super.key, required this.month, required this.symbol});
  final BreakdownPeriod month;
  final String symbol;

  @override
  State<DayBars> createState() => _DayBarsState();
}

class _DayBarsState extends State<DayBars> {
  int? _at;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final m = widget.month;
    String money(int v) => formatCurrencyWhole(v, symbol: widget.symbol);
    final everyday = [for (final v in m.everydayByDay) math.max(0, v)], bills = [for (final v in m.billsByDay) math.max(0, v)];
    final length = m.lengthDays, at = _at;
    final biggest = m.biggestDay;
    return BreakdownCard(
      title: 'Spending by day',
      meta: [
        if (at != null) MetaText(formatDisplayDate(addDays(m.start, at))),
        ToneKey(Tone.out, 'Everyday', value: at == null ? null : money(everyday[at])),
        ToneKey(Tone.bill, 'Bills', value: at == null ? null : money(bills[at])),
        if (at == null && biggest != null) MetaText('Everyday high ${money(biggest.amount)} · ${formatDisplayDate(biggest.date, includeWeekday: false)}'),
      ],
      child: _Plot(
        min: 0,
        max: [for (var i = 0; i < everyday.length; i++) everyday[i] + bills[i]].fold(0, math.max),
        symbol: widget.symbol,
        labels: [for (final i in {0, 7, 14, 21, length - 1}) ('${int.parse(addDays(m.start, i).substring(8))}', (i + 0.5) / length, false)],
        semantics: '${money(m['perDay'])} a day on average.'
            '${biggest == null ? '' : ' Most on ${formatDisplayDate(biggest.date)}: ${money(biggest.amount)}.'}',
        onPoint: (x) {
          final i = math.min(length - 1, (x * length).floor());
          setState(() => _at = i < everyday.length ? i : null);
        },
        draw: (canvas, plot, y) {
          final slot = plot.width / length, w = slot * 0.72;
          for (var i = 0; i < everyday.length; i++) {
            final left = plot.left + i * slot + (slot - w) / 2;
            if (i == at) canvas.drawRect(Rect.fromLTWH(plot.left + i * slot, plot.top, slot, plot.height), Paint()..color = p.surfaceHover);
            final top = y(everyday[i]);
            _bar(canvas, left, w, top, plot.bottom, p.accent, radius: bills[i] > 0 ? 0 : 2);
            if (bills[i] > 0) _bar(canvas, left, w, y(everyday[i] + bills[i]), everyday[i] > 0 ? top - 1 : top, toneColor(p, Tone.bill), radius: 2);
          }
          if (m['perDay'] > 0) {
            final line = Paint()
              ..color = p.textSecondary
              ..strokeWidth = 1.5;
            for (var x = plot.left; x < plot.right; x += 7) {
              canvas.drawLine(Offset(x, y(m['perDay'])), Offset(math.min(x + 4, plot.right), y(m['perDay'])), line);
            }
          }
        },
      ),
    );
  }
}

/// The average of each weekday; the dearest one stands out.
class WeekdayBars extends StatelessWidget {
  const WeekdayBars({super.key, required this.weekdays, required this.symbol});
  final List<int?> weekdays;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final top = weekdays.fold<int>(0, (m, v) => math.max(m, v ?? 0));
    if (top <= 0) return const SizedBox.shrink();
    const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    Widget label(String text, bool strong) => FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(text, style: _text(11, strong ? p.text : p.textMuted, strong ? FontWeight.w600 : FontWeight.w400)),
        );
    return BreakdownCard(
      title: 'Average by weekday',
      child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        for (final (i, v) in weekdays.indexed) ...[
          if (i > 0) const SizedBox(width: 6),
          Expanded(
            child: Column(children: [
              label(v == null ? '–' : formatCompactCurrency(math.max(0, v), symbol: symbol), v == top),
              const SizedBox(height: 6),
              Container(
                width: 24,
                height: math.max(2, 110 * math.max(0, v ?? 0) / top),
                decoration: BoxDecoration(
                  color: v == top ? p.accent : toneColor(p, Tone.bill),
                  borderRadius: const BorderRadius.vertical(top: Radius.circular(4)),
                ),
              ),
              const SizedBox(height: 6),
              label(names[i], v == top),
            ]),
          ),
        ],
      ]),
    );
  }
}

List<int> _runningTotal(List<int> values) {
  var total = 0;
  return [for (final v in values) total += v];
}

/// One or two lines over the same steps; [pointed] is marked on each.
Widget _lines(BuildContext context, {
  required List<(Tone, List<int>)> series,
  required int count,
  required int? pointed,
  required ValueChanged<int> onPoint,
  required String symbol,
  required (String, String) ends,
  required String semantics,
}) {
  final p = context.palette;
  final all = [for (final (_, v) in series) ...v];
  return _Plot(
    min: all.reduce(math.min),
    max: all.reduce(math.max),
    symbol: symbol,
    labels: [(ends.$1, 0, false), (ends.$2, 1, false)],
    semantics: semantics,
    onPoint: (x) => onPoint((x * (count - 1)).round()),
    draw: (canvas, plot, y) {
      double x(int i) => plot.left + (count > 1 ? i / (count - 1) : 0.5) * (plot.width - 5);
      if (pointed != null) {
        canvas.drawLine(Offset(x(pointed), plot.top), Offset(x(pointed), plot.bottom), Paint()..color = p.borderStrong);
      }
      for (final (tone, values) in series) {
        canvas.drawPath(Path()..addPolygon([for (final (i, v) in values.indexed) Offset(x(i), y(v))], false), _stroke(toneColor(p, tone)));
        final i = pointed ?? values.length - 1;
        if (i >= values.length || (pointed == null && tone == Tone.before)) continue;
        canvas.drawCircle(Offset(x(i), y(values[i])), 6, Paint()..color = p.surface);
        canvas.drawCircle(Offset(x(i), y(values[i])), 4, Paint()..color = toneColor(p, tone));
      }
    },
  );
}

/// This month's spending adding up, over the month before.
class PaceLines extends StatefulWidget {
  const PaceLines({super.key, required this.month, required this.symbol});
  final BreakdownPeriod month;
  final String symbol;

  @override
  State<PaceLines> createState() => _PaceLinesState();
}

class _PaceLinesState extends State<PaceLines> {
  int? _at;

  @override
  Widget build(BuildContext context) {
    final m = widget.month;
    String money(int v) => formatCurrencyWhole(v, symbol: widget.symbol);
    final now = _runningTotal([for (final (i, v) in m.everydayByDay.indexed) v + m.billsByDay[i]]);
    if (now.isEmpty) return const SizedBox.shrink();
    final c = m.comparison;
    final before = c == null || c.spentByDay.isEmpty ? null : _runningTotal(c.spentByDay);
    final previous = c == null ? '' : monthNameOf(c.key);
    final day = _at ?? now.length - 1;
    final count = math.max(m.lengthDays, before?.length ?? 0);
    int beforeAt(int i) => before![math.min(i, before.length - 1)];
    return BreakdownCard(
      title: 'Spending so far',
      meta: [
        MetaText('Day ${day + 1}'),
        ToneKey(Tone.out, monthName(m), value: day < now.length ? money(now[day]) : '–'),
        if (before != null) ToneKey(Tone.before, previous, value: money(beforeAt(day))),
      ],
      child: _lines(
        context,
        series: [if (before != null) (Tone.before, before), (Tone.out, now)],
        count: count,
        pointed: _at,
        onPoint: (i) => setState(() => _at = i),
        symbol: widget.symbol,
        ends: ('Day 1', 'Day $count'),
        semantics: '${money(now.last)} spent by day ${now.length}'
            '${before == null ? '' : ', against ${money(beforeAt(now.length - 1))} in $previous'}',
      ),
    );
  }
}

/// Net worth (or one account's balance) at the end of each month.
class BalanceLine extends StatefulWidget {
  const BalanceLine({super.key, required this.title, required this.months, required this.symbol});
  final String title, symbol;
  final List<BreakdownPeriod> months;

  @override
  State<BalanceLine> createState() => _BalanceLineState();
}

class _BalanceLineState extends State<BalanceLine> {
  int? _at;

  @override
  Widget build(BuildContext context) {
    final months = widget.months;
    String money(BreakdownPeriod m) => formatCurrencyWhole(m['endBalance'], symbol: widget.symbol);
    final shown = months[_at ?? months.length - 1];
    return BreakdownCard(
      title: widget.title,
      meta: [MetaText(monthName(shown, withYear: true)), MetaText(money(shown), strong: true)],
      child: _lines(
        context,
        series: [(Tone.accent, [for (final m in months) m['endBalance']])],
        count: months.length,
        pointed: _at,
        onPoint: (i) => setState(() => _at = i),
        symbol: widget.symbol,
        ends: (monthName(months.first), monthName(months.last)),
        semantics: '${money(months.first)} in ${monthName(months.first, withYear: true)}, ${money(months.last)} in ${monthName(months.last, withYear: true)}',
      ),
    );
  }
}

/// Categories largest first. The mark on each bar is where it stood before.
class CategoryRows extends StatelessWidget {
  const CategoryRows({super.key, required this.categories, required this.against, required this.symbol});
  final List<CategoryAmount> categories;
  final String? against;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final top = categories.fold<int>(0, (m, c) => math.max(m, math.max(c.amount, c.previous ?? 0)));
    if (top <= 0) return const SizedBox.shrink();
    final total = categories.fold<int>(0, (s, c) => s + math.max(0, c.amount));
    return BreakdownCard(
      title: 'Categories',
      meta: [
        if (categories.any((c) => c.previous != null))
          Row(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 2, height: 10, color: p.text),
            const SizedBox(width: 5),
            MetaText(against ?? ''),
          ]),
      ],
      child: Column(children: [
        for (final (i, c) in categories.indexed) ...[
          if (i > 0) const SizedBox(height: 14),
          MergeSemantics(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(
                  child: Text.rich(
                    TextSpan(text: c.name, children: [
                      if (c.count > 0)
                        TextSpan(
                          text: '  ${c.count} ${c.count == 1 ? 'entry' : 'entries'} · ${(math.max(0, c.amount) / math.max(1, total) * 100).round()}%',
                          style: _text(12, p.textMuted),
                        ),
                    ]),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: _text(13, p.text),
                  ),
                ),
                const SizedBox(width: 8),
                Text(formatCurrencyWhole(c.amount, symbol: symbol), style: _text(13, p.text, FontWeight.w600)),
              ]),
              const SizedBox(height: 5),
              Row(children: [
                Expanded(
                  child: SizedBox(
                    height: 12,
                    child: CustomPaint(
                      painter: _ShareBar(math.max(0, c.amount) / top, (c.previous ?? 0) > 0 ? c.previous! / top : null, p),
                    ),
                  ),
                ),
                if (c.previous != null)
                  Container(
                    constraints: const BoxConstraints(minWidth: 64),
                    alignment: AlignmentDirectional.centerEnd,
                    child: DeltaText(
                      Change(
                        previous: c.previous!,
                        diff: c.amount - c.previous!,
                        pct: c.previous! > 0 ? ((c.amount - c.previous!) / c.previous! * 100).round() : null,
                      ),
                      symbol: symbol,
                      upIsGood: false,
                      against: against,
                    ),
                  ),
              ]),
            ]),
          ),
        ],
      ]),
    );
  }
}

class _ShareBar extends CustomPainter {
  _ShareBar(this.share, this.before, this.p);
  final double share;
  final double? before;
  final AppPalette p;

  @override
  void paint(Canvas canvas, Size size) {
    RRect bar(double w) => RRect.fromRectAndRadius(Rect.fromLTWH(0, 2, w, size.height - 4), const Radius.circular(4));
    canvas.drawRRect(bar(size.width), Paint()..color = p.surfaceSubtle);
    if (share > 0) canvas.drawRRect(bar(math.max(3, size.width * share)), Paint()..color = p.accent);
    if (before case final b?) {
      final x = (size.width * b).clamp(2.0, size.width - 2);
      canvas.drawRect(Rect.fromLTRB(x - 2, 0, x + 2, size.height), Paint()..color = p.surface);
      canvas.drawRect(Rect.fromLTRB(x - 1, 0, x + 1, size.height), Paint()..color = p.text);
    }
  }

  @override
  bool shouldRepaint(_ShareBar old) => old.share != share || old.before != before || old.p != p;
}

/// The bills that come every month, in date order, with what the fixed and the variable ones add up to.
class RepeatingBills extends StatelessWidget {
  const RepeatingBills({super.key, required this.bills, required this.symbol});
  final List<RepeatingBill> bills;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    String money(int v) => formatCurrencyWhole(v, symbol: symbol);
    Widget? total(String label, bool isFixed) {
      final list = bills.where((b) => b.isFixed == isFixed);
      if (list.isEmpty) return null;
      return Text.rich(TextSpan(text: '$label ', style: _text(12, p.textSecondary), children: [
        TextSpan(text: money(list.fold(0, (s, b) => s + b.amount)), style: _text(12, p.text, FontWeight.w600)),
      ]));
    }

    return BreakdownCard(
      title: 'Repeating bills',
      meta: [?total('Fixed', true), ?total('Variable', false)],
      child: Column(children: [
        for (final (i, b) in bills.indexed) ...[
          if (i > 0) const SizedBox(height: 12),
          MergeSemantics(
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(b.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: _text(13, p.text)),
                  Text('${formatDisplayDate(b.date, includeWeekday: false)} · ${b.isFixed ? 'Fixed' : 'Variable'}', style: _text(12, p.textMuted)),
                ]),
              ),
              const SizedBox(width: 8),
              Text(money(b.amount), style: _text(13, p.text, FontWeight.w600)),
            ]),
          ),
        ],
      ]),
    );
  }
}

/// Where the period's income went, as one bar.
class IncomeSplit extends StatelessWidget {
  const IncomeSplit({super.key, required this.period, required this.against, required this.symbol});
  final BreakdownPeriod period;
  final String? against;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final c = period.comparison;
    final left = period['income'] - period['spent'] - period['invested'];
    final parts = [
      (Tone.bill, 'Bills', period['bills'], c?['bills'], false),
      (Tone.out, 'Everyday', period['everyday'], c?['everyday'], false),
      (Tone.moneyIn, 'Invested', period['invested'], c?['invested'], true),
      (Tone.before, 'Left over', left, null, true),
    ].where((x) => x.$3 > 0).toList();
    if (parts.isEmpty) return const SizedBox.shrink();
    final total = parts.fold<int>(0, (s, x) => s + x.$3);
    return BreakdownCard(
      title: left > 0 ? 'Where income went' : 'Where money went',
      child: Column(children: [
        SizedBox(
          height: 12,
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            for (final (i, x) in parts.indexed) ...[
              if (i > 0) const SizedBox(width: 2),
              Expanded(
                flex: x.$3,
                child: DecoratedBox(decoration: BoxDecoration(color: toneColor(p, x.$1), borderRadius: BorderRadius.circular(3))),
              ),
            ],
          ]),
        ),
        const SizedBox(height: 4),
        for (final (tone, label, amount, change, upIsGood) in parts)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: MergeSemantics(
              child: Row(children: [
                Expanded(flex: 4, child: ToneKey(tone, label, size: 13)),
                Expanded(flex: 2, child: Text('${(amount / total * 100).round()}%', textAlign: TextAlign.end, style: _text(12, p.textMuted))),
                Expanded(
                  flex: 4,
                  child: Text(formatCurrencyWhole(amount, symbol: symbol), textAlign: TextAlign.end, style: _text(13, p.text, FontWeight.w600)),
                ),
                if (c != null)
                  Expanded(
                    flex: 3,
                    child: Align(
                      alignment: AlignmentDirectional.centerEnd,
                      child: DeltaText(change, symbol: symbol, upIsGood: upIsGood, against: against),
                    ),
                  ),
              ]),
            ),
          ),
      ]),
    );
  }
}

typedef Fact = ({String label, String value, String? note, bool isBad});

/// Plain name and value rows.
class FactList extends StatelessWidget {
  const FactList({super.key, required this.title, required this.facts});
  final String title;
  final List<Fact> facts;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return BreakdownCard(
      title: title,
      child: Column(children: [
        for (final (i, f) in facts.indexed)
          Padding(
            padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
            child: MergeSemantics(
              child: Row(children: [
                Expanded(child: Text(f.label, style: _text(13, p.textSecondary))),
                const SizedBox(width: 8),
                Expanded(
                  child: Text.rich(
                    TextSpan(children: [
                      TextSpan(text: f.value, style: _text(13, f.isBad ? p.badInk : p.text, FontWeight.w600)),
                      if (f.note != null) TextSpan(text: '  ${f.note}', style: _text(12, p.textMuted)),
                    ]),
                    textAlign: TextAlign.end,
                  ),
                ),
              ]),
            ),
          ),
      ]),
    );
  }
}

/// The year's charts as numbers.
class MonthTable extends StatelessWidget {
  const MonthTable({super.key, required this.months, required this.isAccount, required this.symbol});
  final List<BreakdownPeriod> months;
  final bool isAccount;
  final String symbol;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final columns = isAccount
        ? [('Money in', 'moneyIn'), ('Money out', 'moneyOut'), ('Balance', 'endBalance')]
        : [('Income', 'income'), ('Spent', 'spent'), ('Saved', 'saved'), ('Net worth', 'endBalance')];
    Widget cell(String text, TextStyle style, {bool first = false}) => Padding(
          padding: EdgeInsets.fromLTRB(first ? 0 : 6, 9, 0, 9),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: first ? AlignmentDirectional.centerStart : AlignmentDirectional.centerEnd,
            child: Text(text, style: style),
          ),
        );
    return BreakdownCard(
      padding: const EdgeInsets.fromLTRB(14, 4, 14, 4),
      child: Table(
        columnWidths: const {0: FlexColumnWidth(0.6)},
        defaultVerticalAlignment: TableCellVerticalAlignment.middle,
        children: [
          TableRow(children: [
            cell('Month', _text(12, p.textMuted, FontWeight.w500), first: true),
            for (final (label, _) in columns) cell(label, _text(12, p.textMuted, FontWeight.w500)),
          ]),
          for (final m in months.reversed)
            TableRow(
              decoration: BoxDecoration(border: Border(top: BorderSide(color: p.borderSubtle))),
              children: [
                cell(monthName(m), _text(13, p.text, FontWeight.w600), first: true),
                for (final (_, key) in columns)
                  cell(formatCurrencyWhole(m[key], symbol: symbol), _text(13, key == 'saved' && m[key] < 0 ? p.badInk : p.text)),
              ],
            ),
        ],
      ),
    );
  }
}
