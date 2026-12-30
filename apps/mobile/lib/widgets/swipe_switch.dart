import 'package:flutter/material.dart';

import 'fade.dart';
import 'motion.dart';
import 'springs.dart';

/// A sideways swipe anywhere on the page goes to the next view (right to left)
/// or the one before (web's useSwipeSwitch). What [builder] wraps in `moving`
/// follows the finger, leaves on that side, and the next one comes in from the
/// other. Lists that scroll sideways themselves keep their own drags.
class SwipeSwitch extends StatefulWidget {
  const SwipeSwitch({super.key, required this.canGo, required this.go, required this.builder});

  /// Whether there is a view [step] away; at an end the page only gives a little.
  final bool Function(int step) canGo;
  final void Function(int step) go;
  final Widget Function(BuildContext context, Widget Function(Widget child) moving) builder;

  /// Letting go past this much of the width switches, and so does a fling.
  static const threshold = 0.25;
  static const _fling = 500.0;

  /// How far a page goes before it is gone, of the width.
  static const _away = 0.6;

  @override
  State<SwipeSwitch> createState() => _SwipeSwitchState();
}

class _SwipeSwitchState extends State<SwipeSwitch> with SingleTickerProviderStateMixin {
  /// How far the page is aside, of the width.
  late final AnimationController _x = AnimationController.unbounded(vsync: this, value: 0);
  double _drag = 0;
  bool _isLeaving = false;

  double get _width => context.size?.width ?? 360;

  @override
  void dispose() {
    _x.dispose();
    super.dispose();
  }

  void _start(DragStartDetails _) {
    if (_isLeaving) return;
    _x.stop();
    _drag = _x.value;
  }

  void _update(DragUpdateDetails d) {
    if (_isLeaving) return;
    _drag += d.delta.dx / _width;
    _x.value = AppMotion.off(context) ? 0 : (widget.canGo(_drag < 0 ? 1 : -1) ? _drag : _drag * 0.2);
  }

  Future<void> _end([DragEndDetails? d]) async {
    if (_isLeaving) return;
    final speed = d?.primaryVelocity ?? 0;
    final isFling = speed.abs() > SwipeSwitch._fling && speed.sign == _drag.sign;
    final step = _drag < 0 ? 1 : -1;
    final switches = d != null && (_drag.abs() > SwipeSwitch.threshold || isFling) && widget.canGo(step);
    _drag = 0;
    if (AppMotion.off(context)) {
      if (switches) widget.go(step);
      return;
    }
    var velocity = switches ? speed / _width : 0.0;
    if (switches) {
      _isLeaving = true;
      // It leaves at the speed of the finger, but never slower than a small control moves
      final from = _x.value, to = -step * SwipeSwitch._away;
      final ms = ((to - from).abs() / (velocity.abs() < 3 ? 3 : velocity.abs()) * 1000).clamp(60, 180).round();
      try {
        await _x.animateTo(to, duration: Duration(milliseconds: ms), curve: Curves.easeOut).orCancel;
      } on TickerCanceled {
        return;
      }
      if (!mounted) return;
      widget.go(step);
      _x.value = -to;
      _isLeaving = false;
      velocity = 0;
    }
    _x.animateWith(AppSprings.to(0, from: _x.value, velocity: velocity));
  }

  Widget _moving(Widget child) => AnimatedBuilder(
        animation: _x,
        child: child,
        builder: (context, child) => FractionalTranslation(
          translation: Offset(_x.value, 0),
          child: Fade(opacity: (1 - _x.value.abs() / SwipeSwitch._away).clamp(0.0, 1.0), child: child),
        ),
      );

  @override
  Widget build(BuildContext context) => GestureDetector(
        behavior: HitTestBehavior.translucent,
        excludeFromSemantics: true, // the pills do the same for a screen reader
        onHorizontalDragStart: _start,
        onHorizontalDragUpdate: _update,
        onHorizontalDragEnd: _end,
        onHorizontalDragCancel: _end,
        child: widget.builder(context, _moving),
      );
}
