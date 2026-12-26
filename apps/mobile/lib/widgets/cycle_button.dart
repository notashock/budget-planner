import 'package:flutter/material.dart';
import 'haptics.dart';
import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import 'motion.dart';
import '../theme/app_typography.dart';

/// The option after [value] in [options], wrapping round.
T nextCycleValue<T>(List<(T, String)> options, T value) {
  final i = options.indexWhere((o) => o.$1 == value);
  return options[(i + 1) % options.length].$1;
}

/// Small dots under a cycling control: one per option, the current one filled.
class CycleDots extends StatelessWidget {
  const CycleDots({super.key, required this.count, required this.index});
  final int count;
  final int index;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      for (var i = 0; i < count; i++)
        AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          margin: const EdgeInsets.symmetric(horizontal: 1.5),
          width: i == index ? 9 : 3,
          height: 3,
          decoration: BoxDecoration(
            color: i == index ? p.accent : p.textMuted.withAlpha(90),
            borderRadius: BorderRadius.circular(2),
          ),
        ),
    ]);
  }
}

/// One control for a small set of options (2 to 4), as on web's CycleButton:
/// each tap moves to the next option and wraps round, so the choice takes one
/// control's room instead of a row of segments. [label] names the field for
/// screen readers ("Rollover: Fixed").
class CycleButton<T> extends StatelessWidget {
  const CycleButton({
    super.key,
    required this.options,
    required this.value,
    required this.onChanged,
    required this.label,
    this.enabled = true,
    this.tint,
    this.ink,
  });

  final List<(T, String)> options;
  final T value;
  final ValueChanged<T> onChanged;
  final String label;
  final bool enabled;

  /// Colours for a choice that stands out (a refund): the pill, and its label.
  final Color? tint, ink;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final index = options.indexWhere((o) => o.$1 == value).clamp(0, options.length - 1);
    final current = options[index];
    final next = options[(index + 1) % options.length];
    return Semantics(
      button: true,
      label: '$label: ${current.$2}',
      hint: 'Tap for ${next.$2}',
      excludeSemantics: true,
      child: PressScale(
        enabled: enabled,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: enabled
              ? () {
                  Haptics.select();
                  onChanged(next.$1);
                }
              : null,
          // A small pill in a full-size touch area
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 44, minWidth: 48),
            child: Center(
              widthFactor: 1,
              heightFactor: 1,
              child: AnimatedSize(
                duration: AppMotion.of(context, AppTokens.durBase),
                curve: AppMotion.spring,
                child: Container(
                  constraints: const BoxConstraints(minHeight: 30),
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                  decoration: ShapeDecoration(
                    color: tint?.withAlpha(28) ?? p.surfaceSubtle,
                    shape: StadiumBorder(side: BorderSide(color: tint?.withAlpha(110) ?? p.border, width: 0.8)),
                  ),
                  child: Column(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
                    SwapLabel(
                      child: Text(current.$2,
                          key: ValueKey(current.$2),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.inter(fontSize: 12.5, height: 1.2, fontWeight: FontWeight.w600, color: ink ?? p.text)),
                    ),
                    if (options.length > 1) ...[
                      const SizedBox(height: 2),
                      CycleDots(count: options.length, index: index),
                    ],
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
