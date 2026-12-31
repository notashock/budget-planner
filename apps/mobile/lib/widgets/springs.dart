import 'package:flutter/material.dart';
import 'package:flutter/physics.dart';

import '../theme/app_palette.dart';
import 'add_button_scroll.dart';
import 'fade.dart';
import 'motion.dart';

/// The app's springs, as on web (components/motion/springs.js): damped just
/// short of critical, so things set off softly, slow into place and do not
/// bounce. [settle] never passes its target at all, for things that go away.
abstract final class AppSprings {
  static final spatialFast = SpringDescription.withDampingRatio(mass: 1, stiffness: 700, ratio: 0.9);
  static final spatial = SpringDescription.withDampingRatio(mass: 1, stiffness: 300, ratio: 0.9);
  static final spatialSlow = SpringDescription.withDampingRatio(mass: 1, stiffness: 160, ratio: 0.9);
  static final settle = SpringDescription.withDampingRatio(mass: 1, stiffness: 400, ratio: 1);

  /// Still enough to stop, for values that run between 0 and 1.
  static const _still = Tolerance(distance: 0.002, velocity: 0.02);

  static SpringSimulation to(double end, {required double from, double velocity = 0, SpringDescription? spring, Tolerance tolerance = _still}) =>
      SpringSimulation(spring ?? spatial, from, end, velocity, tolerance: tolerance, snapToEnd: true);
}

/// Rebuilds while [value] springs to its new target. A change on the way keeps
/// the speed it had, so nothing jerks when it is interrupted.
class SpringBuilder extends StatefulWidget {
  const SpringBuilder({super.key, required this.value, this.from, this.spring, this.onSettled, required this.builder, this.child});

  final double value;

  /// Where it starts the first time; null starts at [value], at rest.
  final double? from;
  final SpringDescription? spring;
  final VoidCallback? onSettled;
  final Widget Function(BuildContext context, double value, Widget? child) builder;
  final Widget? child;

  @override
  State<SpringBuilder> createState() => _SpringBuilderState();
}

class _SpringBuilderState extends State<SpringBuilder> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController.unbounded(vsync: this, value: widget.from ?? widget.value);
  bool _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) return;
    _started = true;
    if (_c.value != widget.value) _run();
  }

  @override
  void didUpdateWidget(SpringBuilder old) {
    super.didUpdateWidget(old);
    if (old.value != widget.value) _run();
  }

  void _run() {
    if (AppMotion.off(context)) {
      _c.value = widget.value;
      return;
    }
    _c
        .animateWith(AppSprings.to(widget.value, from: _c.value, velocity: _c.velocity, spring: widget.spring))
        .then((_) => mounted ? widget.onSettled?.call() : null);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      AnimatedBuilder(animation: _c, builder: (context, child) => widget.builder(context, _c.value, child), child: widget.child);
}

/// Cuts its child to [factor] of its height, from the top, and fades it with it.
class _Fold extends StatelessWidget {
  const _Fold({required this.factor, required this.live, required this.child});
  final double factor;

  /// False while it goes away: it can no longer be tapped or read out.
  final bool live;
  final Widget child;

  @override
  Widget build(BuildContext context) => IgnorePointer(
        ignoring: !live,
        child: ExcludeSemantics(
          excluding: !live,
          child: ClipRect(
            clipBehavior: factor == 1 ? Clip.none : Clip.hardEdge,
            child: Align(
              alignment: Alignment.topCenter,
              heightFactor: factor < 0 ? 0 : factor,
              child: Fade(opacity: factor.clamp(0.0, 1.0), child: SizedBox(width: double.infinity, child: child)),
            ),
          ),
        ),
      );
}

/// Unfolds [child] in place and folds it away again when it turns null. It is
/// only built while some of it shows.
class FoldOpen extends StatefulWidget {
  const FoldOpen({super.key, required this.child, this.reveal = false});
  final Widget? child;

  /// Scroll the opened part into view, clear of the dock, and keep the + away while it is open.
  final bool reveal;

  @override
  State<FoldOpen> createState() => _FoldOpenState();
}

class _FoldOpenState extends State<FoldOpen> {
  late Widget? _last = widget.child;
  final _body = GlobalKey();

  @override
  void didUpdateWidget(FoldOpen old) {
    super.didUpdateWidget(old);
    _last = widget.child ?? _last;
    // At once, and again when the list has its full length (the last rows)
    if (widget.reveal && old.child == null && widget.child != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _reveal());
      _add = AddButtonScroll.of(context)?..hold(this);
    } else if (widget.child == null) {
      _release();
    }
  }

  AddButtonScrollState? _add;

  void _release() {
    _add?.release(this);
    _add = null;
  }

  @override
  void dispose() {
    _release();
    super.dispose();
  }

  void _reveal() {
    final box = _body.currentContext?.findRenderObject();
    if (!mounted || widget.child == null || box is! RenderBox || !box.hasSize) return;
    final dock = MediaQuery.paddingOf(context).bottom;
    box.showOnScreen(
      rect: Rect.fromLTWH(0, 0, box.size.width, box.size.height + dock + 12),
      duration: AppMotion.of(context, const Duration(milliseconds: 320)),
      curve: Curves.easeOutCubic,
    );
  }

  @override
  Widget build(BuildContext context) {
    final open = widget.child != null;
    return SpringBuilder(
      value: open ? 1 : 0,
      spring: open ? AppSprings.spatial : AppSprings.settle,
      onSettled: () {
        if (widget.child == null) {
          setState(() => _last = null);
        } else if (widget.reveal) {
          _reveal();
        }
      },
      builder: (context, t, child) =>
          child == null || (!open && t <= 0) ? const SizedBox(width: double.infinity) : _Fold(factor: t, live: open, child: child),
      child: _last == null ? null : KeyedSubtree(key: _body, child: _last!),
    );
  }
}

class _Entry {
  _Entry(this.child);
  Widget child;
  AnimationController? motion;
  bool leaving = false;
  Key get key => child.key!;
}

/// A list whose rows unfold when they are added and fold away when they are
/// removed, while the rest slide to make room. Every child needs a key.
///
/// Many changes at once (another month, a search) are a new list, not an edit:
/// past [maxMoves], or when [still] changes, the rows are simply shown.
class MotionList extends StatefulWidget {
  const MotionList({super.key, required this.children, this.still}) : _sliver = false;
  const MotionList.sliver({super.key, required this.children, this.still}) : _sliver = true;

  final List<Widget> children;
  final Object? still;
  final bool _sliver;

  static const maxMoves = 12;

  @override
  State<MotionList> createState() => _MotionListState();
}

class _MotionListState extends State<MotionList> with TickerProviderStateMixin {
  late List<_Entry> _entries = [for (final c in widget.children) _Entry(c)];

  @override
  void didUpdateWidget(MotionList old) {
    super.didUpdateWidget(old);
    final next = {for (final c in widget.children) c.key!: c};
    final now = {for (final e in _entries) e.key: e};
    final added = next.keys.where((k) => !now.containsKey(k)).length;
    final gone = _entries.where((e) => !e.leaving && !next.containsKey(e.key)).toList();
    if (AppMotion.off(context) || old.still != widget.still || added + gone.length > MotionList.maxMoves) {
      for (final e in _entries) {
        e.motion?.dispose();
      }
      _entries = [for (final c in widget.children) _Entry(c)];
      return;
    }

    final merged = <_Entry>[];
    for (final c in widget.children) {
      final e = now[c.key!];
      if (e == null) {
        merged.add(_Entry(c)..motion = AnimationController.unbounded(vsync: this, value: 0));
        _run(merged.last);
      } else {
        merged.add(e..child = c);
        if (e.leaving) {
          e.leaving = false; // Undo: back from wherever it had got to
          _run(e);
        }
      }
    }
    // A row on its way out keeps its place, after the row it stood under
    _Entry? above;
    for (final e in _entries) {
      if (!next.containsKey(e.key)) {
        merged.insert(above == null ? 0 : merged.indexOf(above) + 1, e);
        if (!e.leaving) {
          e.leaving = true;
          e.motion ??= AnimationController.unbounded(vsync: this, value: 1);
          _run(e);
        }
      }
      above = e;
    }
    _entries = merged;
  }

  void _run(_Entry e) {
    final c = e.motion!;
    c
        .animateWith(AppSprings.to(e.leaving ? 0 : 1,
            from: c.value, velocity: c.velocity, spring: e.leaving ? AppSprings.settle : AppSprings.spatial))
        .then((_) {
      if (!mounted || e.motion != c) return;
      setState(() {
        if (e.leaving) _entries.remove(e);
        e.motion = null;
      });
      c.dispose();
    });
  }

  @override
  void dispose() {
    for (final e in _entries) {
      e.motion?.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rows = [
      for (final e in _entries)
        AnimatedBuilder(
          key: ValueKey<Key>(e.key),
          animation: e.motion ?? kAlwaysCompleteAnimation,
          builder: (context, child) => _Fold(factor: e.motion?.value ?? 1, live: !e.leaving, child: child!),
          child: e.child,
        ),
    ];
    return widget._sliver
        ? SliverList.list(children: rows)
        : Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: rows);
  }
}

/// Lights its child up in the accent for a moment when [value] changes: the
/// row that was just edited.
class UpdateGlow extends StatefulWidget {
  const UpdateGlow({super.key, required this.value, required this.child});
  final Object value;
  final Widget child;

  @override
  State<UpdateGlow> createState() => _UpdateGlowState();
}

class _UpdateGlowState extends State<UpdateGlow> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 900), value: 1);

  @override
  void didUpdateWidget(UpdateGlow old) {
    super.didUpdateWidget(old);
    if (old.value != widget.value && !AppMotion.off(context)) _c.forward(from: 0);
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final accent = context.palette.accent;
    return AnimatedBuilder(
      animation: _c,
      builder: (context, child) => DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: _c.value == 1
            ? const BoxDecoration() // nothing to paint over a row at rest
            : BoxDecoration(color: accent.withValues(alpha: 0.16 * (1 - Curves.easeInOut.transform(_c.value)))),
        child: child,
      ),
      child: widget.child,
    );
  }
}

/// An amount that counts to its new value when it changes. The first value is
/// simply there.
class RollingAmount extends StatefulWidget {
  const RollingAmount({super.key, required this.value, required this.format, required this.style});
  final int value;
  final String Function(int value) format;
  final TextStyle style;

  @override
  State<RollingAmount> createState() => _RollingAmountState();
}

class _RollingAmountState extends State<RollingAmount> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController.unbounded(vsync: this, value: 1);
  late int _from = widget.value;

  int get _shown => _c.value >= 1 ? widget.value : (_from + (widget.value - _from) * _c.value).round();

  @override
  void didUpdateWidget(RollingAmount old) {
    super.didUpdateWidget(old);
    if (old.value == widget.value) return;
    _from = _c.value >= 1 ? old.value : (_from + (old.value - _from) * _c.value).round();
    if (AppMotion.off(context)) {
      _c.value = 1;
    } else {
      _c.value = 0;
      _c.animateWith(AppSprings.to(1, from: 0, spring: SpringDescription.withDampingRatio(mass: 1, stiffness: 200, ratio: 1)));
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      AnimatedBuilder(animation: _c, builder: (context, _) => Text(widget.format(_shown), style: widget.style));
}
