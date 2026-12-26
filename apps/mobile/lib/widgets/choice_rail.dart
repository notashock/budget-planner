import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'motion.dart';
import 'glass.dart';
import 'haptics.dart';
import 'springs.dart';

/// One choice in a [ChoiceRail].
class RailOption<T> {
  const RailOption(this.value, this.label, {this.icon, this.key, this.enabled = true});
  final T value;
  final String label;
  final IconData? icon;
  final Key? key;
  final bool enabled;
}

/// A caption over a sideways row of glass pills: every option is on screen
/// (or a swipe away), so changing it is one tap instead of opening a picker.
class ChoiceRail<T> extends StatelessWidget {
  const ChoiceRail({
    super.key,
    required this.label,
    required this.options,
    required this.value,
    required this.onSelected,
    this.trailing = const [],
    this.action,
  });

  final String label;
  final List<RailOption<T>> options;
  final T? value;
  final ValueChanged<T> onSelected;

  /// Extra pills after the options (a "Pick date…" pill, say).
  final List<Widget> trailing;

  /// A small control on the caption line (Swap, say).
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Padding(
        padding: const EdgeInsets.only(left: 4, bottom: 2),
        child: Row(children: [
          Expanded(
            child: Text(label.toUpperCase(),
                style: AppTypography.inter(
                    fontSize: 11, fontWeight: FontWeight.w600, letterSpacing: 0.6, color: p.textMuted)),
          ),
          if (action != null) action!,
        ]),
      ),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none,
        child: Row(children: [
          for (final (i, o) in options.indexed) ...[
            if (i > 0) const SizedBox(width: 8),
            RailChip(
              key: o.key,
              label: o.label,
              icon: o.icon,
              selected: o.value == value,
              semanticsLabel: '$label: ${o.label}',
              onTap: o.enabled ? () => onSelected(o.value) : null,
            ),
          ],
          for (final t in trailing) ...[const SizedBox(width: 8), t],
        ]),
      ),
    ]);
  }
}

/// A glass pill: accent-filled when selected, frosted otherwise. 44 dp tall
/// to the touch, drawn 36. Choosing it fills it from where the finger was, with a
/// tick to feel; the fill fades when another is chosen.
class RailChip extends StatefulWidget {
  const RailChip(
      {super.key, required this.label, this.icon, this.selected = false, this.semanticsLabel, required this.onTap});

  final String label;

  /// What a screen reader says, as "When: Today"; defaults to [label].
  final String? semanticsLabel;
  final IconData? icon;
  final bool selected;
  final VoidCallback? onTap;

  @override
  State<RailChip> createState() => _RailChipState();
}

class _RailChipState extends State<RailChip> {
  /// Where the fill spreads from; null: the middle.
  Offset? _touched;

  @override
  void initState() {
    super.initState();
    if (widget.selected) _reveal();
  }

  @override
  void didUpdateWidget(RailChip old) {
    super.didUpdateWidget(old);
    if (widget.selected && !old.selected) _reveal();
  }

  /// Slides the selected pill into view within its own rail only (the
  /// sheet's vertical scroll stays put), so a preselected choice is never hidden.
  void _reveal() => WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        final position = Scrollable.maybeOf(context)?.position;
        final box = context.findRenderObject();
        if (position == null || box == null || position.axis != Axis.horizontal) return;
        position.ensureVisible(box,
            alignment: 0.5, duration: const Duration(milliseconds: 250), curve: Curves.easeOut);
      });

  @override
  Widget build(BuildContext context) {
    final RailChip(:label, :icon, :selected, :semanticsLabel, :onTap) = widget;
    final p = context.palette;
    final scheme = Theme.of(context).colorScheme;
    final tap = onTap == null
        ? null
        : () {
            if (!selected) Haptics.select();
            onTap();
          };
    return Semantics(
      button: true,
      selected: selected,
      enabled: onTap != null,
      label: semanticsLabel ?? label,
      excludeSemantics: true,
      onTap: tap, // excludeSemantics drops the detector's own action
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        // 4 dp above the pill belong to the touch area
        onTapDown: (d) => _touched = d.localPosition - const Offset(0, 4),
        onTap: tap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Center(
            widthFactor: 1,
            child: PressScale(
              enabled: onTap != null,
              child: SpringBuilder(
                value: selected ? 1 : 0,
                spring: selected ? AppSprings.spatial : AppSprings.settle,
                onSettled: () => _touched = null,
                builder: (context, t, _) {
                  final on = t.clamp(0.0, 1.0);
                  final fg = onTap == null ? p.textMuted : Color.lerp(p.text, scheme.onPrimary, (on * 1.6).clamp(0.0, 1.0))!;
                  return CustomPaint(
                    painter: _PillPainter(on: on, filling: selected, from: _touched, fill: scheme.primary, rest: p.glassFill, edge: p.glassEdge),
                    child: SizedBox(
                      height: 36,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 14.8),
                        child: Row(mainAxisSize: MainAxisSize.min, children: [
                          if (icon != null) ...[Icon(icon, size: 16, color: fg), const SizedBox(width: 6)],
                          Text(label,
                              maxLines: 1,
                              style: AppTypography.inter(
                                  fontSize: 14, fontWeight: selected ? FontWeight.w600 : FontWeight.w500, color: fg)),
                        ]),
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The pill under a chip's label, [on] (0 to 1) of the way to chosen.
class _PillPainter extends CustomPainter {
  const _PillPainter({required this.on, required this.filling, required this.from, required this.fill, required this.rest, required this.edge});
  final double on;
  final bool filling; // else fading
  final Offset? from;
  final Color fill, rest, edge;

  @override
  void paint(Canvas canvas, Size size) {
    final pill = RRect.fromRectAndRadius(Offset.zero & size, Radius.circular(size.height / 2));
    if (on > 0) {
      canvas.drawRRect(
        pill.shift(const Offset(0, 4)),
        Paint()
          ..color = fill.withValues(alpha: 70 / 255 * on)
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, Shadow.convertRadiusToSigma(12)),
      );
    }
    if (on < 1) canvas.drawRRect(pill, Paint()..color = rest);
    if (on >= 1) {
      canvas.drawRRect(pill, Paint()..color = fill);
      return;
    }
    if (on > 0 && !filling) {
      canvas.drawRRect(pill, Paint()..color = fill.withValues(alpha: on));
    } else if (on > 0) {
      final c = from ?? size.center(Offset.zero);
      // Far enough to cover the farthest corner
      final reach = Offset(c.dx > size.width / 2 ? c.dx : size.width - c.dx, size.height).distance;
      canvas
        ..save()
        ..clipRRect(pill)
        ..drawCircle(c, reach * on, Paint()..color = fill.withValues(alpha: (on * 2).clamp(0.0, 1.0)))
        ..restore();
    }
    canvas.drawRRect(
      pill.deflate(0.4),
      Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.8
        ..color = Color.lerp(edge, fill, on)!,
    );
  }

  @override
  bool shouldRepaint(_PillPainter old) =>
      old.on != on || old.filling != filling || old.from != from || old.fill != fill || old.rest != rest || old.edge != edge;
}
