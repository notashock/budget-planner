import 'package:flutter/material.dart';
import 'package:flutter/physics.dart';
import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import 'fade.dart';
import 'glass.dart';
import 'liquid.dart';

/// The app's motion, as on web's motion.css: quick (100–450 ms), a few
/// pixels at most, and none at all when the system asks for less motion.
/// Things that move ride a spring that sets off softly and slows into place
/// without a bounce; fades stay on a plain ease-out.
abstract final class AppMotion {
  /// AppSprings.settle as a curve: soft start, soft landing, never past its
  /// target (so it can also size things down to nothing).
  static const Curve spring = _SpringCurve();

  /// How long it takes for things that come in or grow, as web's --dur-spring.
  static const settle = Duration(milliseconds: 450);

  /// [d], or zero when the user turned animations off (Remove animations /
  /// reduce motion).
  static Duration of(BuildContext context, Duration d) => off(context) ? Duration.zero : d;

  static bool off(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;
}

class _SpringCurve extends Curve {
  const _SpringCurve();

  static final _sim = SpringSimulation(SpringDescription.withDampingRatio(mass: 1, stiffness: 400, ratio: 1), 0, 1, 0);

  @override
  double transformInternal(double t) {
    if (t >= 1) return 1;
    // By 0.45 s it has settled.
    return _sim.x(t * 0.45);
  }
}

/// Sinks its child a touch while pressed (scale 0.97), like web's :active.
class PressScale extends StatefulWidget {
  const PressScale({super.key, required this.child, this.enabled = true});
  final Widget child;
  final bool enabled;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> {
  bool _down = false;

  void _set(bool v) {
    if (widget.enabled && _down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) => Listener(
        onPointerDown: (_) => _set(true),
        onPointerUp: (_) => _set(false),
        onPointerCancel: (_) => _set(false),
        // Down softly, back up on a spring
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: AppMotion.of(context, _down ? AppTokens.durFast : AppTokens.durSlow),
          curve: _down ? AppTokens.easeOut : AppMotion.spring,
          child: widget.child,
        ),
      );
}

/// Fades its child up 6 px when it first appears; [index] staggers a list by
/// 20 ms a row (up to 100 ms). A row that a scroll brings in is simply there:
/// fading rows in under a moving finger is work on every frame of the scroll.
///
/// [staggerIn] wraps a page's sections so they settle in one after another.
List<Widget> staggerIn(List<Widget> children) =>
    [for (final (i, c) in children.indexed) FadeSlideIn(index: i, child: c)];

class FadeSlideIn extends StatefulWidget {
  const FadeSlideIn({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;

  @override
  State<FadeSlideIn> createState() => _FadeSlideInState();
}

class _FadeSlideInState extends State<FadeSlideIn> with SingleTickerProviderStateMixin {
  // The stagger is part of the animation (an Interval), not a timer.
  late final int _delayMs = 30 * widget.index.clamp(0, 6);
  late final AnimationController _c =
      AnimationController(vsync: this, duration: AppMotion.settle + Duration(milliseconds: _delayMs));
  late final double _start = _delayMs / (_delayMs + AppMotion.settle.inMilliseconds);
  late final Animation<double> _t = CurvedAnimation(parent: _c, curve: Interval(_start, 1, curve: AppTokens.easeOut));
  late final Animation<double> _move = CurvedAnimation(parent: _c, curve: Interval(_start, 1, curve: AppMotion.spring));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c.status != AnimationStatus.dismissed) return;
    if (AppMotion.of(context, AppTokens.durBase) == Duration.zero || _isScrolling()) {
      _c.value = 1;
    } else {
      _c.forward();
    }
  }

  /// Not Scrollable.of: that would tie every row to the list's position.
  bool _isScrolling() => context.findAncestorStateOfType<ScrollableState>()?.position.isScrollingNotifier.value ?? false;

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _c,
        builder: (context, child) => Fade(
          opacity: _t.value,
          child: Transform.translate(offset: Offset(0, 10 * (1 - _move.value)), child: child),
        ),
        child: widget.child,
      );
}

/// The tabs: shows [children] at [index] and keeps the rest alive. The new
/// screen pours in over the old one from the side of the tab that was tapped,
/// behind a liquid edge that starts at the dock (liquid.dart).
class TabPour extends StatefulWidget {
  const TabPour({super.key, required this.index, required this.children});
  final int index;
  final List<Widget> children;

  @override
  State<TabPour> createState() => _TabPourState();
}

class _TabPourState extends State<TabPour> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 380), value: 1)
    ..addStatusListener((status) {
      if (status == AnimationStatus.completed && mounted) setState(() => _leaving = null);
    });
  late final CurvedAnimation _t = CurvedAnimation(parent: _c, curve: AppMotion.spring);

  /// The screen underneath while the new one comes in.
  int? _leaving;
  double _dir = 1;

  /// The leaving screen's own blur: in the shared one the dock would show the
  /// old screen through its glass until the switch ends.
  final _leavingBlur = BackdropKey();

  @override
  void didUpdateWidget(TabPour old) {
    super.didUpdateWidget(old);
    if (old.index == widget.index) return;
    if (AppMotion.off(context)) {
      _leaving = null;
      _c.value = 1;
      return;
    }
    _leaving = old.index;
    _dir = widget.index > old.index ? 1 : -1;
    _c.forward(from: 0);
  }

  @override
  void dispose() {
    _t.dispose();
    _c.dispose();
    super.dispose();
  }

  // No Opacity here: the screens hold glass headers (BackdropFilter), and a
  // backdrop blur inside a faded layer samples an empty offscreen buffer, which
  // showed as a pattern over the background on Android.
  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final shared = BackdropGroup.of(context)?.backdropKey;
    final leaving = _leaving;

    // The same widgets around a screen at rest and in motion, so it keeps its state.
    Widget screen(int i) {
      final coming = i == widget.index, moving = leaving != null && (coming || i == leaving);
      return Offstage(
        key: ValueKey(i),
        offstage: !coming && i != leaving,
        child: IgnorePointer(
          ignoring: !coming,
          child: ExcludeSemantics(
            excluding: !coming,
            child: ClipPath(
              clipper: moving && coming ? LiquidClipper(_t, _dir) : null,
              clipBehavior: moving && coming ? Clip.antiAlias : Clip.none,
              child: AnimatedBuilder(
                animation: _t,
                builder: (context, child) => Transform.translate(
                  offset: Offset(!moving ? 0 : _dir * (coming ? 36 * (1 - _t.value) : -24 * _t.value), 0),
                  child: child,
                ),
                child: BackdropGroup(
                  backdropKey: i == leaving ? _leavingBlur : shared,
                  // Opaque, to cover the screen underneath. Its own layer: the
                  // slide moves the finished picture instead of painting the
                  // whole screen again on every frame.
                  child: RepaintBoundary(child: ColoredBox(color: p.bg, child: widget.children[i])),
                ),
              ),
            ),
          ),
        ),
      );
    }

    return Stack(fit: StackFit.expand, children: [
      for (var i = 0; i < widget.children.length; i++)
        if (i != widget.index && i != leaving) screen(i),
      if (leaving != null) screen(leaving),
      screen(widget.index),
      if (leaving != null)
        IgnorePointer(
          child: CustomPaint(
            key: const ValueKey('tab-pour-rim'),
            painter: LiquidRimPainter(_t, _dir, shade: p.glassShadow, rim: p.border),
          ),
        ),
    ]);
  }
}

/// Swaps text (or any small child) with a quick fade and a 4 px slide, for
/// tap-to-cycle labels.
class SwapLabel extends StatelessWidget {
  const SwapLabel({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedSwitcher(
        duration: AppMotion.of(context, AppTokens.durFast),
        switchInCurve: AppMotion.spring,
        switchOutCurve: AppTokens.easeOut,
        layoutBuilder: (current, previous) => Stack(alignment: Alignment.center, children: [...previous, ?current]),
        transitionBuilder: (child, a) => FadeTransition(
          opacity: a,
          child: SlideTransition(
            position: Tween(begin: const Offset(0, 0.25), end: Offset.zero).animate(a),
            child: child,
          ),
        ),
        child: child,
      );
}
