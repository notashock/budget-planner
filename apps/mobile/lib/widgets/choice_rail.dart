import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'motion.dart';
import '../theme/app_tokens.dart';
import 'glass.dart';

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
/// to the touch, drawn 36.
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
    final fg = onTap == null ? p.textMuted : (selected ? scheme.onPrimary : p.text);
    final tap = onTap == null
        ? null
        : () {
            HapticFeedback.selectionClick();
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
        onTap: tap,
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Center(
            widthFactor: 1,
            child: PressScale(
              enabled: onTap != null,
              child: AnimatedContainer(
              duration: AppMotion.of(context, AppTokens.durFast),
              curve: AppTokens.easeOut,
              height: 36,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              decoration: BoxDecoration(
                color: selected ? scheme.primary : p.glassFill,
                borderRadius: BorderRadius.circular(18),
                border: Border.all(color: selected ? scheme.primary : p.glassEdge, width: 0.8),
                boxShadow: selected
                    ? [BoxShadow(color: scheme.primary.withAlpha(70), blurRadius: 12, offset: const Offset(0, 4))]
                    : null,
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                if (icon != null) ...[Icon(icon, size: 16, color: fg), const SizedBox(width: 6)],
                Text(label,
                    maxLines: 1,
                    style: AppTypography.inter(
                        fontSize: 14, fontWeight: selected ? FontWeight.w600 : FontWeight.w500, color: fg)),
              ]),
            ),
            ),
          ),
        ),
      ),
    );
  }
}
