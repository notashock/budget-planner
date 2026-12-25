import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import '../theme/app_typography.dart';
import 'min_tap.dart';
import 'motion.dart';
import 'springs.dart';

/// One segment of a [SegmentedPill].
class PillSegment<T> {
  const PillSegment({required this.value, required this.label, this.key, this.trailing, this.semanticsLabel});

  final T value;
  final String label;
  final Key? key;

  /// Drawn after the label (a count badge); told whether the segment is active.
  final Widget Function(bool active)? trailing;

  /// Read by screen readers instead of [label] (e.g. "Paid, 12").
  final String? semanticsLabel;
}

/// An Apple-style segmented control: a recessed track and one raised thumb
/// that springs to the chosen segment, stretching towards it: the edge in front
/// leads and the one behind catches up. No ink splash and no shadow
/// pop, so a tap reads as one smooth move. In dark mode the thumb is lighter
/// than the track (the old tabs drew a darker `surface` box with a black
/// shadow, which looked like a blackout around the button).
class SegmentedPill<T> extends StatefulWidget {
  const SegmentedPill({
    super.key,
    required this.segments,
    required this.value,
    required this.onChanged,
    this.expand = true,
    this.height = 34,
    this.fontSize = 13,
    this.semanticsLabel,
    this.flush = false,
  });

  final List<PillSegment<T>> segments;
  final T value;
  final ValueChanged<T> onChanged;

  /// true: segments share the width equally. false: each hugs its label and
  /// the control scrolls sideways when it does not fit.
  final bool expand;
  final double height;
  final double fontSize;
  final String? semanticsLabel;

  /// Part of a card: no track of its own, only a mark behind the chosen segment.
  final bool flush;

  @override
  State<SegmentedPill<T>> createState() => _SegmentedPillState<T>();
}

class _SegmentedPillState<T> extends State<SegmentedPill<T>> {
  final _stack = GlobalKey();
  late List<GlobalKey> _keys = _newKeys();
  List<Rect>? _rects;
  bool _forward = true; // the thumb's last move was to the right

  List<GlobalKey> _newKeys() => [for (final _ in widget.segments) GlobalKey()];

  @override
  void didUpdateWidget(SegmentedPill<T> old) {
    super.didUpdateWidget(old);
    if (old.segments.length != widget.segments.length) {
      _keys = _newKeys();
      _rects = null;
    }
    int at(T v) => widget.segments.indexWhere((s) => s.value == v);
    if (old.value != widget.value) _forward = at(widget.value) > at(old.value);
  }

  void _measure() {
    final stack = _stack.currentContext?.findRenderObject() as RenderBox?;
    if (stack == null || !stack.hasSize) return;
    final rects = <Rect>[];
    for (final k in _keys) {
      final box = k.currentContext?.findRenderObject() as RenderBox?;
      if (box == null || !box.hasSize) return;
      rects.add(box.localToGlobal(Offset.zero, ancestor: stack) & box.size);
    }
    final old = _rects;
    final same = old != null && old.length == rects.length && [for (var i = 0; i < rects.length; i++) old[i] == rects[i]].every((s) => s);
    if (!same && mounted) {
      setState(() => _rects = rects);
    }
  }

  @override
  Widget build(BuildContext context) {
    WidgetsBinding.instance.addPostFrameCallback((_) => _measure());
    final p = context.palette;
    final dark = p.bg.computeLuminance() < 0.2;
    final active = widget.segments.indexWhere((s) => s.value == widget.value);
    final rect = (_rects != null && active >= 0 && active < _rects!.length) ? _rects![active] : null;
    final thumbColor = widget.flush
        ? p.surfaceSubtle
        : dark
            ? Color.alphaBlend(const Color(0x1FFFFFFF), p.surfaceSubtle)
            : p.surface;

    final row = Row(
      mainAxisSize: widget.expand ? MainAxisSize.max : MainAxisSize.min,
      children: [
        for (final (i, s) in widget.segments.indexed)
          if (widget.expand) Expanded(child: _segment(p, i, s, i == active)) else _segment(p, i, s, i == active),
      ],
    );

    // The whole control is 48 dp tall so every segment is a full tap target;
    // the track and thumb are drawn [height] tall in the middle of it.
    final inset = (MinTap.size - widget.height) / 2;
    final pad = widget.flush ? 4.0 : 3.0;
    final track = Stack(
      key: _stack,
      children: [
        if (!widget.flush)
        Positioned(
          left: 0,
          right: 0,
          top: inset,
          bottom: inset,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: p.surfaceSubtle,
              border: Border.all(color: p.border),
              borderRadius: BorderRadius.circular(widget.height / 2.6),
            ),
          ),
        ),
        if (rect != null)
          SpringBuilder(
            value: rect.left,
            spring: _forward ? AppSprings.spatialSlow : AppSprings.spatial,
            builder: (context, left, thumb) => SpringBuilder(
              value: rect.right,
              spring: _forward ? AppSprings.spatial : AppSprings.spatialSlow,
              builder: (context, right, thumb) => Positioned(
                key: const ValueKey('segmented-thumb'),
                left: left,
                top: inset + pad,
                width: (right - left).clamp(0.0, double.infinity),
                height: widget.height - 2 * pad,
                child: thumb!,
              ),
              child: thumb,
            ),
            child: IgnorePointer(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: thumbColor,
                  borderRadius: BorderRadius.circular((widget.height - 6) / 2.6),
                  border: dark && !widget.flush ? Border.all(color: const Color(0x14FFFFFF), width: 0.5) : null,
                  boxShadow: dark || widget.flush
                      ? null
                      : const [
                          BoxShadow(color: Color(0x14000000), blurRadius: 4, offset: Offset(0, 1)),
                          BoxShadow(color: Color(0x0A000000), blurRadius: 1, offset: Offset(0, 0.5)),
                        ],
                ),
              ),
            ),
          ),
        Padding(padding: EdgeInsets.symmetric(horizontal: pad), child: row),
      ],
    );

    final sized = SizedBox(height: MinTap.size, child: track);
    return Semantics(
      container: true,
      label: widget.semanticsLabel,
      child: widget.expand ? sized : SingleChildScrollView(scrollDirection: Axis.horizontal, child: sized),
    );
  }

  Widget _segment(AppPalette p, int i, PillSegment<T> s, bool active) {
    final dur = AppMotion.of(context, AppTokens.durBase);
    return Semantics(
      selected: active,
      button: true,
      label: s.semanticsLabel ?? s.label,
      excludeSemantics: true,
      onTap: () => widget.onChanged(s.value),
      child: GestureDetector(
        key: s.key,
        behavior: HitTestBehavior.opaque,
        onTap: () {
          if (!active) widget.onChanged(s.value);
        },
        child: Container(
          key: _keys[i],
          height: MinTap.size,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          alignment: Alignment.center,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              AnimatedDefaultTextStyle(
                duration: dur,
                curve: AppTokens.easeOut,
                style: AppTypography.inter(
                  fontSize: widget.fontSize,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                  color: active ? p.text : p.textSecondary,
                ),
                child: Text(s.label, maxLines: 1),
              ),
              if (s.trailing != null) ...[const SizedBox(width: 6), s.trailing!(active)],
            ],
          ),
        ),
      ),
    );
  }
}
