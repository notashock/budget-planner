import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart' show CustomSemanticsAction;

import '../theme/app_palette.dart';
import 'haptics.dart';
import 'motion.dart';
import 'springs.dart';

/// A transaction row with swipe actions (upgrade plan 3.7): swipe right to
/// mark paid, left to edit. It moves like an Android notification: it follows
/// the finger, ticks where letting go acts, and glides back from the speed it
/// was let go at. The row never slides away by itself; the action decides what
/// happens next. Both actions are also screen-reader actions, since TalkBack
/// users can't swipe a row.
class SwipeRow extends StatefulWidget {
  const SwipeRow({
    super.key,
    required this.id,
    required this.child,
    this.onMarkPaid,
    this.onEdit,
  });

  final String id;
  final Widget child;

  /// Swipe right (start to end). Null: not offered.
  final VoidCallback? onMarkPaid;

  /// Swipe left (end to start). Null: not offered.
  final VoidCallback? onEdit;

  /// Letting go past this much of the row's width acts, and so does a fling.
  static const threshold = 0.35;
  static const _fling = 700.0;

  @override
  State<SwipeRow> createState() => _SwipeRowState();
}

class _SwipeRowState extends State<SwipeRow> with SingleTickerProviderStateMixin {
  late final AnimationController _x;
  double _drag = 0; // where the finger is; the row lags behind it past the threshold
  int _side = 0; // 1: marking paid, -1: editing
  bool _armed = false;

  double get _limit => (context.size?.width ?? 360) * SwipeRow.threshold;

  @override
  void initState() {
    super.initState();
    _x = AnimationController.unbounded(vsync: this, value: 0);
  }

  @override
  void dispose() {
    _x.dispose();
    super.dispose();
  }

  void _start(DragStartDetails _) {
    _drag = _x.value;
    _x.stop();
    _armed = false;
  }

  void _update(DragUpdateDetails d) {
    _drag = (_drag + d.delta.dx).clamp(widget.onEdit == null ? 0 : double.negativeInfinity, widget.onMarkPaid == null ? 0 : double.infinity);
    final limit = _limit, far = _drag.abs();
    _side = _drag.sign.toInt();
    // Past the threshold it pulls back, like a stretched spring
    _x.value = _side * (far <= limit ? far : limit + (far - limit) * 0.35);
    if ((far >= limit) != _armed) {
      setState(() => _armed = !_armed);
      Haptics.threshold();
    }
  }

  void _end([DragEndDetails? d]) {
    final v = d?.velocity.pixelsPerSecond.dx ?? 0;
    final along = v * _side;
    final act = d != null && _side != 0 && along > -SwipeRow._fling && (_armed || (along > SwipeRow._fling && _drag.abs() > 24));
    final action = _side > 0 ? widget.onMarkPaid : widget.onEdit;
    if (AppMotion.off(context)) {
      _x.value = 0;
    } else {
      // Never flung much further out, nor so fast home that it swings past
      final x = _x.value, home = x.abs() * math.sqrt(AppSprings.settle.stiffness);
      _x.animateWith(AppSprings.to(0,
          from: x,
          velocity: v.clamp(x > 0 ? -home : -900.0, x > 0 ? 900.0 : home),
          spring: AppSprings.settle,
          tolerance: const Tolerance(distance: 0.3, velocity: 10)));
    }
    if (_armed) setState(() => _armed = false);
    if (act) action?.call();
  }

  @override
  Widget build(BuildContext context) {
    final onMarkPaid = widget.onMarkPaid, onEdit = widget.onEdit;
    final semantics = Semantics(
      customSemanticsActions: {
        if (onMarkPaid != null) const CustomSemanticsAction(label: 'Mark paid'): onMarkPaid,
        if (onEdit != null) const CustomSemanticsAction(label: 'Edit'): onEdit,
      },
      child: widget.child,
    );
    if (onMarkPaid == null && onEdit == null) return semantics;

    final p = context.palette;
    Widget bg(Alignment align, Color color, IconData icon, String label) => Container(
          alignment: align,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(10)),
          // Grows a little when letting go would act
          child: SpringBuilder(
            value: _armed ? 1.08 : 1,
            spring: AppSprings.spatialFast,
            builder: (context, s, child) => Transform.scale(scale: s, alignment: align, child: child),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(icon, size: 18, color: Colors.white),
                const SizedBox(width: 6),
                Text(label, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600)),
              ],
            ),
          ),
        );

    return GestureDetector(
      excludeFromSemantics: true, // the actions above are the screen reader's way
      onHorizontalDragStart: _start,
      onHorizontalDragUpdate: _update,
      onHorizontalDragEnd: _end,
      onHorizontalDragCancel: _end,
      child: AnimatedBuilder(
        animation: _x,
        builder: (context, child) {
          final x = _x.value;
          return Stack(children: [
            // Only the strip the row has uncovered, on the side it was swiped from
            if (x * _side > 0)
              Positioned.fill(
                child: ClipRect(
                  clipper: _Uncovered(x),
                  child: _side > 0
                      ? bg(Alignment.centerLeft, p.goodInk, Icons.check_circle_outline, 'Mark paid')
                      : bg(Alignment.centerRight, p.textSecondary, Icons.edit_outlined, 'Edit'),
                ),
              ),
            Transform.translate(offset: Offset(x, 0), child: child),
          ]);
        },
        child: semantics,
      ),
    );
  }
}

class _Uncovered extends CustomClipper<Rect> {
  const _Uncovered(this.x);
  final double x;

  @override
  Rect getClip(Size size) =>
      x > 0 ? Rect.fromLTWH(0, 0, x, size.height) : Rect.fromLTWH(size.width + x, 0, -x, size.height);

  @override
  bool shouldReclip(_Uncovered old) => old.x != x;
}
