import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';

import 'motion.dart';

/// Moves from one form to another when [page] changes: a picture of the old one
/// slides out and fades while the new one slides in after it, from the right
/// for a higher page and from the left for a lower one. The fields are never
/// built twice, so focus and what was typed stay as they are.
class FormSwitch extends StatefulWidget {
  const FormSwitch({super.key, required this.page, this.enter = false, required this.child});

  final int page;

  /// Slide in when first shown too (it replaces another form).
  final bool enter;
  final Widget child;

  static const travel = 32.0;

  @override
  State<FormSwitch> createState() => _FormSwitchState();
}

class _FormSwitchState extends State<FormSwitch> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: AppMotion.settle, value: widget.enter ? 0 : 1)
    ..addStatusListener((s) {
      if (s == AnimationStatus.completed) setState(_dropPicture);
    });
  late final _move = CurvedAnimation(parent: _c, curve: AppMotion.spring);
  late final _in = CurvedAnimation(parent: _c, curve: const Interval(0.16, 0.66, curve: Curves.easeOut));
  late final _out = CurvedAnimation(parent: _c, curve: const Interval(0, 0.27, curve: Curves.easeOut));
  final _boundary = GlobalKey();
  ui.Image? _picture;
  double _scale = 1;
  double _dir = 1;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_c.value == 0 && !_c.isAnimating) AppMotion.off(context) ? _c.value = 1 : _c.forward();
  }

  @override
  void didUpdateWidget(FormSwitch old) {
    super.didUpdateWidget(old);
    if (old.page == widget.page || AppMotion.off(context)) return;
    _dir = widget.page > old.page ? 1 : -1;
    _dropPicture();
    _takePicture();
    _c.forward(from: 0);
  }

  /// The old form as last painted.
  void _takePicture() {
    final box = _boundary.currentContext?.findRenderObject();
    if (box is! RenderRepaintBoundary || !box.hasSize || box.size.isEmpty) return;
    var painted = true;
    assert(() {
      painted = !box.debugNeedsPaint;
      return true;
    }());
    if (!painted) return;
    _scale = MediaQuery.devicePixelRatioOf(context);
    try {
      _picture = box.toImageSync(pixelRatio: _scale);
    } catch (_) {
      _picture = null; // too tall to picture: the new form still slides in
    }
  }

  void _dropPicture() {
    _picture?.dispose();
    _picture = null;
  }

  @override
  void dispose() {
    _dropPicture();
    _move.dispose();
    _in.dispose();
    _out.dispose();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _Coming(move: _move, dir: _dir, child: AnimatedBuilder(
        animation: _c,
        builder: (context, child) => Stack(clipBehavior: Clip.none, children: [
          if (_picture case final picture?)
            Positioned(
              left: -_dir * FormSwitch.travel * _move.value,
              top: 0,
              child: IgnorePointer(
                child: RawImage(
                  image: picture,
                  scale: _scale,
                  opacity: AlwaysStoppedAnimation(1 - _out.value),
                ),
              ),
            ),
          Opacity(
            opacity: _in.value,
            child: Transform.translate(offset: Offset(_dir * FormSwitch.travel * (1 - _move.value), 0), child: child),
          ),
        ]),
        child: SizedBox(width: double.infinity, child: RepaintBoundary(key: _boundary, child: widget.child)),
      ));
}

/// A form's fields, one under the other. While a [FormSwitch] brings them in,
/// each sets off a little further out than the one above, so they close up as
/// they arrive. They are only moved, never painted again.
class FormRows extends StatelessWidget {
  const FormRows({super.key, required this.children});
  final List<Widget> children;

  static const _lag = 8.0, _most = 40.0;

  @override
  Widget build(BuildContext context) {
    final coming = _Coming.of(context);
    var row = 0;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final child in children)
          if (coming == null || child is SizedBox)
            child
          else
            _Row(coming: coming, lag: math.min(_lag * row++, _most), child: child),
      ],
    );
  }
}

class _Row extends StatelessWidget {
  const _Row({required this.coming, required this.lag, required this.child});
  final _Coming coming;
  final double lag;
  final Widget child;

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: coming.move,
        builder: (context, child) => Transform.translate(offset: Offset(coming.dir * lag * (1 - coming.move.value), 0), child: child),
        child: RepaintBoundary(child: child),
      );
}

class _Coming extends InheritedWidget {
  const _Coming({required this.move, required this.dir, required super.child});
  final Animation<double> move;
  final double dir;

  static _Coming? of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<_Coming>();

  @override
  bool updateShouldNotify(_Coming old) => old.dir != dir || old.move != move;
}

/// What the entry sheet lends a form with its own amount (a person's money, an
/// investment), so that changing the kind keeps the very same amount field,
/// with its focus and the keyboard, and only the fields under it move.
class EntrySheetParts {
  const EntrySheetParts({required this.amount, required this.amountKey, required this.amountFocus, required this.fields});
  final TextEditingController amount;
  final GlobalKey amountKey;
  final FocusNode amountFocus;

  /// Puts the fields under the amount in the sheet's [FormSwitch].
  final Widget Function(Widget fields) fields;
}
