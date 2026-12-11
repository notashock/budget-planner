import 'package:flutter/material.dart';
import '../theme/app_tokens.dart';

/// The app's motion, as on web's motion.css: quick (100–320 ms), a few
/// pixels at most, and none at all when the system asks for less motion.
abstract final class AppMotion {
  /// [d], or zero when the user turned animations off (Remove animations /
  /// reduce motion).
  static Duration of(BuildContext context, Duration d) =>
      MediaQuery.maybeDisableAnimationsOf(context) ?? false ? Duration.zero : d;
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
        child: AnimatedScale(
          scale: _down ? 0.97 : 1,
          duration: AppMotion.of(context, AppTokens.durInstant),
          curve: AppTokens.easeOut,
          child: widget.child,
        ),
      );
}

/// Fades its child up 6 px when it first appears; [index] staggers a list by
/// 20 ms a row (up to 100 ms).
class FadeSlideIn extends StatefulWidget {
  const FadeSlideIn({super.key, required this.child, this.index = 0});
  final Widget child;
  final int index;

  @override
  State<FadeSlideIn> createState() => _FadeSlideInState();
}

class _FadeSlideInState extends State<FadeSlideIn> with SingleTickerProviderStateMixin {
  // The stagger is part of the animation (an Interval), not a timer.
  late final int _delayMs = 20 * widget.index.clamp(0, 5);
  late final AnimationController _c =
      AnimationController(vsync: this, duration: AppTokens.durBase + Duration(milliseconds: _delayMs));
  late final Animation<double> _t = CurvedAnimation(
    parent: _c,
    curve: Interval(_delayMs / (_delayMs + AppTokens.durBase.inMilliseconds), 1, curve: AppTokens.easeOut),
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c.status != AnimationStatus.dismissed) return;
    if (AppMotion.of(context, AppTokens.durBase) == Duration.zero) {
      _c.value = 1;
    } else {
      _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: _t,
        builder: (context, child) => Opacity(
          opacity: _t.value,
          child: Transform.translate(offset: Offset(0, 6 * (1 - _t.value)), child: child),
        ),
        child: widget.child,
      );
}

/// Plays a short fade-up each time [index] changes (tab switches), keeping
/// the child (an IndexedStack) and its state as it is.
class TabFade extends StatefulWidget {
  const TabFade({super.key, required this.index, required this.child});
  final int index;
  final Widget child;

  @override
  State<TabFade> createState() => _TabFadeState();
}

class _TabFadeState extends State<TabFade> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: AppTokens.durBase, value: 1);
  late final Animation<double> _t = CurvedAnimation(parent: _c, curve: AppTokens.easeOut);

  @override
  void didUpdateWidget(TabFade old) {
    super.didUpdateWidget(old);
    if (old.index != widget.index && AppMotion.of(context, AppTokens.durBase) != Duration.zero) {
      _c.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  // No Opacity here: the screens hold glass headers (BackdropFilter), and a
  // backdrop blur inside a faded layer samples an empty offscreen buffer, which
  // showed as a pattern over the background on Android. A scrim in the page's
  // own background colour fades out over the new screen instead.
  @override
  Widget build(BuildContext context) {
    final bg = Theme.of(context).scaffoldBackgroundColor;
    return AnimatedBuilder(
      animation: _t,
      builder: (context, child) {
        final t = _t.value;
        return Stack(fit: StackFit.passthrough, children: [
          Transform.translate(offset: Offset(0, 6 * (1 - t)), child: child),
          if (t < 1)
            Positioned.fill(
              child: IgnorePointer(child: ColoredBox(key: const ValueKey('tab-fade-scrim'), color: bg.withValues(alpha: 0.6 * (1 - t)))),
            ),
        ]);
      },
      child: widget.child,
    );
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
        switchInCurve: AppTokens.easeOut,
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
