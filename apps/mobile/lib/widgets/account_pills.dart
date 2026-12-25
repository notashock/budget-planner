import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/physics.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';

import '../engine/plan_insights.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'glass.dart';
import 'motion.dart';
import 'web_icons.dart';

/// One account on Plan's filter strip.
class AccountPill {
  const AccountPill({required this.id, required this.label, this.amount, this.icon, this.hasBreach = false, this.headroom});

  final String id;
  final String label;

  /// Already formatted.
  final String? amount;
  final WebIconData? icon;
  final bool hasBreach;
  final Headroom? headroom;
}

/// Plan's account filter with Android's expressive motion: the pressed pill
/// swells into its neighbours, which give way, and letting go springs them all
/// back. Real springs, not timed curves, so a tap that lands mid-bounce carries
/// the speed on. The strip itself bounces at its ends.
///
/// Only edges, corners and colours move, all at paint time: nothing is laid
/// out again while a pill bounces.
class AccountPills extends StatefulWidget {
  const AccountPills({super.key, required this.pills, required this.selectedId, required this.onSelected});

  final List<AccountPill> pills;
  final String selectedId;
  final ValueChanged<String> onSelected;

  @override
  State<AccountPills> createState() => _AccountPillsState();
}

class _AccountPillsState extends State<AccountPills> with TickerProviderStateMixin {
  static const _gap = 6.0;

  // As on web (pillSprings.js): soft and without a bounce for movement; quick for colour.
  static final _spatial = SpringDescription.withDampingRatio(mass: 1, stiffness: 500, ratio: 0.9);
  static final _effects = SpringDescription.withDampingRatio(mass: 1, stiffness: 1600, ratio: 1);
  static const _tapKick = 10.0; // so a tap too short to swell the pill still gives a little

  final _motions = <String, _PillMotion>{};
  final _scroll = ScrollController();
  // Moves the strip itself: a scroll position's own animation ignores taps until it ends
  late final AnimationController _slide;
  Animatable<double> _slideTo = ConstantTween(0);
  String? _pressed;
  Offset _downAt = Offset.zero;

  bool get _still => AppMotion.of(context, const Duration(milliseconds: 1)) == Duration.zero;

  @override
  void initState() {
    super.initState();
    _slide = AnimationController(vsync: this)..addListener(() => _scroll.jumpTo(_slideTo.evaluate(_slide)));
    _sync();
  }

  void _sync() {
    final ids = {for (final p in widget.pills) p.id};
    _motions.removeWhere((id, m) {
      if (ids.contains(id)) return false;
      m.dispose();
      return true;
    });
    for (final id in ids) {
      _motions.putIfAbsent(id, () => _PillMotion(this, selected: id == widget.selectedId));
    }
    if (!ids.contains(_pressed)) _pressed = null;
  }

  @override
  void didUpdateWidget(AccountPills old) {
    super.didUpdateWidget(old);
    _sync();
    if (old.selectedId == widget.selectedId) return;
    for (final MapEntry(:key, :value) in _motions.entries) {
      _run(value.select, key == widget.selectedId ? 1 : 0, _effects);
    }
    _reveal();
  }

  void _run(AnimationController c, double target, SpringDescription spring, {double kick = 0}) {
    if (_still) {
      c.value = target;
    } else if (c.isAnimating || c.value != target || kick != 0) {
      c.animateWith(SpringSimulation(spring, c.value, target, c.velocity + kick, snapToEnd: true));
    }
  }

  void _press(String id, Offset at) {
    _release();
    _slide.stop();
    _pressed = id;
    _downAt = at;
    _run(_motions[id]!.press, 1, _spatial);
  }

  void _release() {
    final m = _motions[_pressed];
    _pressed = null;
    if (m != null) _run(m.press, 0, _spatial);
  }

  void _tap(String id) {
    HapticFeedback.selectionClick();
    if (!_still) _run(_motions[id]!.press, 0, _spatial, kick: _tapKick);
    // A second tap on the chosen pill finishes the slide its touch stopped
    id == widget.selectedId ? _reveal() : widget.onSelected(id);
  }

  /// Slides the chosen pill towards the middle of the strip.
  void _reveal() => WidgetsBinding.instance.addPostFrameCallback((_) {
        final box = _motions[widget.selectedId]?.key.currentContext?.findRenderObject();
        if (!mounted || box == null || !_scroll.hasClients) return;
        final p = _scroll.position;
        final to = RenderAbstractViewport.of(box).getOffsetToReveal(box, 0.5).offset;
        _slideTo = Tween<double>(begin: p.pixels, end: to.clamp(p.minScrollExtent, p.maxScrollExtent))
            .chain(CurveTween(curve: AppMotion.spring));
        _slide
          ..duration = AppMotion.of(context, const Duration(milliseconds: 450))
          ..forward(from: 0);
      });

  @override
  void dispose() {
    for (final m in _motions.values) {
      m.dispose();
    }
    _slide.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final pills = widget.pills;
    _PillMotion? at(int i) => i < 0 || i >= pills.length ? null : _motions[pills[i].id];
    return SizedBox(
      height: 38,
      child: RepaintBoundary(
        child: SingleChildScrollView(
          controller: _scroll,
          scrollDirection: Axis.horizontal,
          physics: const BouncingScrollPhysics(),
          child: Row(children: [
            for (final (i, pill) in pills.indexed) ...[
              if (i > 0) const SizedBox(width: _gap),
              Listener(
                key: ValueKey('account-pill-${pill.id}'),
                onPointerDown: (e) => _press(pill.id, e.position),
                // A drag scrolls the strip: let go of the pill
                onPointerMove: (e) {
                  if (_pressed != null && (e.position - _downAt).distance > kTouchSlop) _release();
                },
                onPointerUp: (_) => _release(),
                onPointerCancel: (_) => _release(),
                child: _Pill(
                  key: at(i)!.key,
                  pill: pill,
                  selected: pill.id == widget.selectedId,
                  motion: at(i)!,
                  before: at(i - 1),
                  after: at(i + 1),
                  onTap: () => _tap(pill.id),
                ),
              ),
            ],
          ]),
        ),
      ),
    );
  }
}

class _PillMotion {
  _PillMotion(TickerProvider vsync, {required bool selected})
      : press = AnimationController.unbounded(vsync: vsync),
        select = AnimationController.unbounded(vsync: vsync, value: selected ? 1 : 0);

  final key = GlobalKey();
  final AnimationController press;
  final AnimationController select;

  void dispose() {
    press.dispose();
    select.dispose();
  }
}

class _Pill extends StatelessWidget {
  const _Pill({
    super.key,
    required this.pill,
    required this.selected,
    required this.motion,
    required this.before,
    required this.after,
    required this.onTap,
  });

  final AccountPill pill;
  final bool selected;
  final _PillMotion motion;
  final _PillMotion? before;
  final _PillMotion? after;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final h = pill.headroom;
    final edges = _Edges(motion.press, before?.press, after?.press);
    return Semantics(
      selected: selected,
      button: true,
      child: Material(
        type: MaterialType.transparency,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(17),
          splashFactory: NoSplash.splashFactory,
          highlightColor: Colors.transparent,
          child: CustomPaint(
            painter: _PillPainter(
              edges: edges,
              select: motion.select,
              fill: p.glassFill,
              selectedFill: p.accent,
              border: pill.hasBreach ? p.bad : p.border,
              bar: h == null ? null : switch (h.status) { 'breached' => p.bad, 'warning' => p.warn, _ => p.good },
              barRatio: h == null ? 0 : math.max(0.06, h.ratio).clamp(0, 1).toDouble(),
            ),
            child: AnimatedBuilder(
              animation: edges.listenable,
              builder: (_, child) => Transform.translate(offset: Offset(edges.shift, 0), child: child),
              child: AnimatedBuilder(
                animation: motion.select,
                builder: (_, _) => _content(p, Theme.of(context).colorScheme.onPrimary, motion.select.value.clamp(0, 1).toDouble()),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _content(AppPalette p, Color onAccent, double t) {
    final fg = Color.lerp(p.textSecondary, onAccent, t)!;
    // One weight either way, so choosing a pill never changes its width
    TextStyle style(FontWeight w, Color c) => AppTypography.inter(fontSize: 12, fontWeight: w, color: c);
    return Container(
      constraints: const BoxConstraints(minHeight: 34),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (pill.icon != null) ...[WebIcon(pill.icon!, size: 12, color: fg), const SizedBox(width: 6)],
        Text(pill.label, style: style(FontWeight.w600, fg)),
        if (pill.amount != null) ...[
          const SizedBox(width: 6),
          Text(pill.amount!, style: style(FontWeight.w700, fg.withValues(alpha: fg.a * (0.8 + 0.2 * t)))),
        ],
        if (pill.hasBreach) ...[const SizedBox(width: 6), WebIcon(WebIcons.alertTriangle, size: 10, color: p.bad)],
      ]),
    );
  }
}

/// How far a pill's edges have moved: out when it is pressed, in when the pill
/// next to it is. The strip's outer ends stay put.
class _Edges {
  _Edges(this.own, this.before, this.after) : listenable = Listenable.merge([own, before, after]);

  static const grow = 7.0;
  final AnimationController own;
  final AnimationController? before;
  final AnimationController? after;
  final Listenable listenable;

  double get left => before == null ? 0 : (before!.value - own.value) * grow;
  double get right => after == null ? 0 : (own.value - after!.value) * grow;
  double get shift => (left + right) / 2;
}

class _PillPainter extends CustomPainter {
  _PillPainter({
    required this.edges,
    required this.select,
    required this.fill,
    required this.selectedFill,
    required this.border,
    required this.bar,
    required this.barRatio,
  }) : super(repaint: Listenable.merge([edges.listenable, select]));

  final _Edges edges;
  final AnimationController select;
  final Color fill;
  final Color selectedFill;
  final Color border;
  final Color? bar;
  final double barRatio;

  @override
  void paint(Canvas canvas, Size size) {
    final t = select.value.clamp(0.0, 1.0);
    final rect = Rect.fromLTRB(edges.left, 0, size.width + edges.right, size.height);
    // Corners tighten while the pill is held
    final radius = size.height / 2 - 6 * edges.own.value.clamp(0.0, 1.2);
    final shape = RRect.fromRectAndRadius(rect, Radius.circular(radius));
    canvas.drawRRect(shape, Paint()..color = Color.lerp(fill, selectedFill, t)!);
    if (bar != null) {
      canvas
        ..save()
        ..clipRRect(shape)
        ..drawRect(Rect.fromLTWH(rect.left, rect.bottom - 2, rect.width * barRatio, 2), Paint()..color = bar!)
        ..restore();
    }
    canvas.drawRRect(
      shape.deflate(0.5),
      Paint()
        ..style = PaintingStyle.stroke
        ..color = Color.lerp(border, selectedFill, t)!,
    );
  }

  @override
  bool shouldRepaint(_PillPainter old) =>
      old.edges.own != edges.own ||
      old.edges.before != edges.before ||
      old.edges.after != edges.after ||
      old.fill != fill ||
      old.selectedFill != selectedFill ||
      old.border != border ||
      old.bar != bar ||
      old.barRatio != barRatio;
}
