import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../engine/engine.dart';
import '../theme/app_palette.dart';
import 'app_date_picker.dart';
import '../theme/app_typography.dart';
import 'glass.dart';

/// Apple-style grouped rows for sheet forms (the entry sheet's look): one
/// solid rounded group, hairlines between rows, the label on the left and
/// the value filling the right of the row.
class FormGroup extends StatelessWidget {
  const FormGroup({super.key, required this.children, this.footer});
  final List<Widget> children;

  /// A short muted note under the group.
  final String? footer;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Material(
        color: p.glassFill,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: Column(children: [
          for (final (i, c) in children.indexed) ...[
            if (i > 0) Divider(height: 0.5, thickness: 0.5, indent: 16, color: p.border),
            c,
          ],
        ]),
      ),
      if (footer != null)
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
          child: Text(footer!, style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textMuted)),
        ),
    ]);
  }
}

/// One row of a [FormGroup]: [label] on the left, [child] on the right.
class FormRow extends StatelessWidget {
  const FormRow({super.key, required this.label, required this.child, this.labelWidth = 120});
  final String label;
  final Widget child;
  final double labelWidth;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        child: Row(children: [
          SizedBox(width: labelWidth, child: Text(label, style: AppTypography.inter(fontSize: 16, color: p.text))),
          Expanded(child: Align(alignment: Alignment.centerRight, child: child)),
        ]),
      ),
    );
  }
}

/// A borderless input that fills a [FormRow] (no boxed field, no counter).
class RowInput extends StatelessWidget {
  const RowInput({
    super.key,
    required this.controller,
    required this.hint,
    this.maxLength,
    this.keyboardType,
    this.words = false,
    this.onChanged,
    this.prefix,
  });

  final TextEditingController controller;
  final String hint;
  final int? maxLength;
  final TextInputType? keyboardType;
  final bool words;
  final ValueChanged<String>? onChanged;

  /// Shown before the value (a currency symbol, say).
  final String? prefix;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return TextField(
      controller: controller,
      autofillHints: const <String>[],
      textAlign: TextAlign.end,
      keyboardType: keyboardType,
      onChanged: onChanged,
      textCapitalization: words ? TextCapitalization.words : TextCapitalization.sentences,
      inputFormatters: [if (maxLength != null) LengthLimitingTextInputFormatter(maxLength)],
      style: AppTypography.inter(fontSize: 16, color: p.text),
      decoration: InputDecoration.collapsed(
        hintText: hint,
        hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
      ).copyWith(
        constraints: const BoxConstraints(minHeight: 44),
        contentPadding: const EdgeInsets.symmetric(vertical: 12),
        filled: false,
        focusedBorder: InputBorder.none,
        enabledBorder: InputBorder.none,
        prefixText: prefix,
        prefixStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
      ),
    );
  }
}

/// A compact date field (web's DatePicker compact): label, the date or [empty],
/// a clear button when [empty] is set, and the app's calendar on tap.
class RowDate extends StatelessWidget {
  const RowDate({super.key, required this.label, required this.value, required this.onChanged, this.empty, this.notBefore});
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime?> onChanged;
  final String? empty;
  final DateTime? notBefore;

  String _ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final v = value;
    final p = context.palette;
    final text = v == null ? empty ?? '' : formatDisplayDate(_ymd(v), includeWeekday: false);
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () async {
        final floor = notBefore;
        final start = v ?? (floor == null ? DateTime.now() : floor.add(const Duration(days: 7)));
        final picked = await showAppDatePicker(context, start);
        if (picked == null) return;
        if (floor != null && picked.isBefore(DateTime(floor.year, floor.month, floor.day))) return;
        onChanged(picked);
      },
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 44),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Flexible(
            child: Text(text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 16, color: v == null ? p.textMuted : p.text)),
          ),
          const SizedBox(width: 8),
          if (v != null && empty != null)
            Semantics(
              button: true,
              label: 'Remove date',
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onChanged(null),
                child: Padding(padding: const EdgeInsets.all(4), child: Icon(Icons.close, size: 16, color: p.textSecondary)),
              ),
            )
          else
            Icon(Icons.calendar_today_outlined, size: 16, color: p.textSecondary),
        ]),
      ),
    );
  }
}
