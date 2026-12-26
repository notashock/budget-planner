import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show ScrollDirection;

/// Hides the + while something is being viewed: the user scrolls down through a
/// screen, an entry is open, or a search is on. It comes back on scrolling up
/// (not during a search), when what was opened closes, and on another tab.
class AddButtonScroll extends StatefulWidget {
  const AddButtonScroll({super.key, required this.visible, required this.child});

  final ValueNotifier<bool> visible;
  final Widget child;

  /// The nearest one above [context], to [AddButtonScrollState.hold] the + away.
  static AddButtonScrollState? of(BuildContext context) =>
      context.getInheritedWidgetOfExactType<_Scope>()?.state;

  @override
  State<AddButtonScroll> createState() => AddButtonScrollState();
}

class AddButtonScrollState extends State<AddButtonScroll> {
  bool _down = false;
  Object? _holder;
  bool _firm = false;

  @override
  void initState() {
    super.initState();
    widget.visible.addListener(_shown);
  }

  @override
  void dispose() {
    widget.visible.removeListener(_shown);
    super.dispose();
  }

  // Brought back, by a scroll or by another tab: nothing holds it any more
  void _shown() {
    if (!widget.visible.value) return;
    _down = false;
    _holder = null;
  }

  /// Keeps the + away while [by] is being viewed. A [firm] hold outlasts scrolling up.
  void hold(Object by, {bool firm = false}) => _afterFrame(() {
        _holder = by;
        _firm = firm;
        widget.visible.value = false;
      });

  /// [by] is no longer viewed. Does nothing once something else is.
  void release(Object by) => _afterFrame(() {
        if (_holder != by) return;
        _holder = null;
        widget.visible.value = !_down;
      });

  // Called while widgets are being built or removed, when nothing may be marked to rebuild
  void _afterFrame(VoidCallback change) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) change();
    });
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  bool _onScroll(UserScrollNotification n) {
    // Chip rows and card shelves scroll sideways: not reading down the page
    if (n.metrics.axis != Axis.vertical || n.direction == ScrollDirection.idle) return false;
    if (n.direction == ScrollDirection.reverse) {
      _down = true;
      widget.visible.value = false;
    } else if (_holder != null && _firm) {
      _down = false;
    } else {
      widget.visible.value = true;
    }
    return false;
  }

  @override
  Widget build(BuildContext context) => _Scope(
        state: this,
        child: NotificationListener<UserScrollNotification>(onNotification: _onScroll, child: widget.child),
      );
}

class _Scope extends InheritedWidget {
  const _Scope({required this.state, required super.child});
  final AddButtonScrollState state;

  @override
  bool updateShouldNotify(_Scope old) => false;
}
