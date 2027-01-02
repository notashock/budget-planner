import 'package:flutter/material.dart';

import '../engine/engine.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'glass.dart';

/// The big amount at the top of every entry form.
class EntryAmount extends StatelessWidget {
  const EntryAmount({super.key, required this.controller, required this.symbolColor, this.fieldKey, this.inputKey, this.focusNode, this.autofocus = false, this.trailing});
  final TextEditingController controller;
  final Color symbolColor;
  final Key? fieldKey;

  /// The input itself, when it moves from one form to another with its focus.
  final GlobalKey? inputKey;
  final FocusNode? focusNode;
  final bool autofocus;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    TextStyle big(Color c) => AppTypography.inter(fontSize: 40, fontWeight: FontWeight.w700, color: c, letterSpacing: -1);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      decoration: BoxDecoration(
        color: p.glassFill,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: p.glassEdge, width: 0.8),
      ),
      child: Row(children: [
        Text(moneySymbol, style: AppTypography.inter(fontSize: 30, fontWeight: FontWeight.w500, color: symbolColor)),
        const SizedBox(width: 6),
        Expanded(
          child: KeyedSubtree(
            key: fieldKey,
            child: TextField(
            key: inputKey,
            controller: controller,
            focusNode: focusNode,
            autofocus: autofocus,
            autofillHints: const <String>[],
            textInputAction: TextInputAction.next,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            style: big(p.text).copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
            decoration: InputDecoration.collapsed(hintText: '0', hintStyle: big(p.textMuted))
                .copyWith(focusedBorder: InputBorder.none, enabledBorder: InputBorder.none, filled: false),
            ),
          ),
        ),
        ?trailing,
      ]),
    );
  }
}

/// The line above the amount. As tall with nothing at its end as with a
/// control there, so the amount is at the same height in every kind of entry.
class EntryAmountLabel extends StatelessWidget {
  const EntryAmountLabel(this.text, {super.key, this.trailing});
  final String text;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 44),
        child: Row(children: [
          Expanded(
            child: Text(text, style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: context.palette.textSecondary)),
          ),
          ?trailing,
        ]),
      );
}

/// The save button of every entry form: a pill at the right end of the footer.
class EntrySubmit extends StatelessWidget {
  const EntrySubmit({super.key, required this.label, required this.onPressed, this.positive = false});
  final String label;
  final VoidCallback? onPressed;
  final bool positive;

  @override
  Widget build(BuildContext context) => FilledButton(
        style: FilledButton.styleFrom(
          shape: const StadiumBorder(),
          minimumSize: const Size(120, 50),
          padding: const EdgeInsets.symmetric(horizontal: 28),
          textStyle: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600),
          backgroundColor: positive ? context.palette.goodInk : null,
          foregroundColor: positive ? Colors.white : null,
        ),
        onPressed: onPressed,
        child: Text(label),
      );
}

/// What stops an entry from being saved, above the save button.
class EntryError extends StatelessWidget {
  const EntryError(this.message, {super.key});
  final String message;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Semantics(
          liveRegion: true,
          child: Text(message, style: AppTypography.inter(fontSize: 13, color: context.palette.badInk)),
        ),
      );
}
