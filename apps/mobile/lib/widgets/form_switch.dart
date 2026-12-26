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
  late final _in = CurvedAnimation(parent: _c, curve: const Interval(0.1, 0.7, curve: Curves.easeOut));
  late final _out = CurvedAnimation(parent: _c, curve: const Interval(0, 0.4, curve: Curves.easeOut));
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
  Widget build(BuildContext context) => AnimatedBuilder(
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
      );
}

/// Brings its height to that of the new form on a spring when [page] changes.
/// Any other change of height (a note, a banner) is taken at once, so what was
/// added can be reached straight away.
class FormHeight extends StatefulWidget {
  const FormHeight({super.key, required this.page, required this.child});
  final int page;
  final Widget child;

  @override
  State<FormHeight> createState() => _FormHeightState();
}

class _FormHeightState extends State<FormHeight> with SingleTickerProviderStateMixin {
  late final _c = AnimationController(vsync: this, duration: AppMotion.settle, value: 1);
  late final _t = CurvedAnimation(parent: _c, curve: AppMotion.spring);
  double _from = 0;

  @override
  void didUpdateWidget(FormHeight old) {
    super.didUpdateWidget(old);
    if (old.page == widget.page || AppMotion.off(context)) return;
    final box = context.findRenderObject();
    if (box is! RenderBox || !box.hasSize) return;
    _from = box.size.height;
    _c.forward(from: 0);
  }

  @override
  void dispose() {
    _t.dispose();
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => _EasedHeight(t: _t, from: _from, child: widget.child);
}

class _EasedHeight extends SingleChildRenderObjectWidget {
  const _EasedHeight({required this.t, required this.from, super.child});
  final Animation<double> t;
  final double from;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderEasedHeight(t, from);

  @override
  void updateRenderObject(BuildContext context, _RenderEasedHeight renderObject) => renderObject.from = from;
}

class _RenderEasedHeight extends RenderProxyBox {
  _RenderEasedHeight(this.t, this._from);
  final Animation<double> t;

  double _from;
  set from(double v) {
    if (v == _from) return;
    _from = v;
    markNeedsLayout();
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    t.addListener(markNeedsLayout);
  }

  @override
  void detach() {
    t.removeListener(markNeedsLayout);
    super.detach();
  }

  @override
  void performLayout() {
    child!.layout(constraints, parentUsesSize: true);
    final to = child!.size;
    size = t.value >= 1 ? to : constraints.constrain(Size(to.width, _from + (to.height - _from) * t.value));
  }
}
