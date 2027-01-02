import 'dart:async';

import 'package:flutter/gestures.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'haptics.dart';

/// A light tick for every press on something that can be pressed, in one place
/// for the whole app: buttons, tabs, rows, menus and sheets.
///
/// It ticks when the finger lifts off a tap, so starting a scroll on a row or
/// resting a hand on one is silent. When the press already gave a haptic of its
/// own (a chip, a switcher), that one is enough.
class PressTick extends StatefulWidget {
  const PressTick({super.key, required this.child});
  final Widget child;

  @override
  State<PressTick> createState() => _PressTickState();
}

class _PressTickState extends State<PressTick> {
  PointerDownEvent? _down;

  void _onDown(PointerDownEvent e) {
    // A second finger is a gesture, not a press
    _down = _down == null && e.kind == PointerDeviceKind.touch && _pressable(e) ? e : null;
  }

  void _onUp(PointerUpEvent e) {
    final down = _down;
    _down = null;
    if (down == null || down.pointer != e.pointer) return;
    if ((e.position - down.position).distance > kTouchSlop || e.timeStamp - down.timeStamp > kLongPressTimeout) return;
    final played = Haptics.played;
    // After the tap itself has been handled
    Timer.run(() {
      if (Haptics.played == played) Haptics.select();
    });
  }

  /// Whether a tap here does something. What can be tapped says so to screen
  /// readers, whichever widget it was made with.
  bool _pressable(PointerDownEvent e) {
    final hit = HitTestResult();
    WidgetsBinding.instance.hitTestInView(hit, e.position, e.viewId);
    var found = false;
    for (final entry in hit.path) {
      final target = entry.target;
      // A text field opens the keyboard, which has its own feel
      if (target is RenderMouseRegion && target.cursor == SystemMouseCursors.text) return false;
      found |= target is RenderSemanticsGestureHandler && target.onTap != null ||
          target is RenderSemanticsAnnotations && target.properties.onTap != null;
    }
    return found;
  }

  @override
  Widget build(BuildContext context) => Listener(
        behavior: HitTestBehavior.translucent,
        onPointerDown: _onDown,
        onPointerUp: _onUp,
        onPointerCancel: (_) => _down = null,
        child: widget.child,
      );
}
