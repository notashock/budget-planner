import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

enum AuthFieldKind { email, password, newPassword, code }

/// A borderless email, password or emailed-code input for a grouped row, used on
/// sign-in and in Settings.
class AuthField extends StatelessWidget {
  const AuthField(this.kind, {super.key, required this.controller, this.enabled = true});

  final AuthFieldKind kind;
  final TextEditingController controller;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final (hint, keyboard, autofill) = switch (kind) {
      AuthFieldKind.email => ('you@example.com', TextInputType.emailAddress, AutofillHints.email),
      AuthFieldKind.password => ('Required', TextInputType.visiblePassword, AutofillHints.password),
      AuthFieldKind.newPassword => ('At least 8 characters', TextInputType.visiblePassword, AutofillHints.newPassword),
      AuthFieldKind.code => ('6 digits', TextInputType.number, AutofillHints.oneTimeCode),
    };
    return TextField(
      controller: controller,
      enabled: enabled,
      obscureText: kind == AuthFieldKind.password || kind == AuthFieldKind.newPassword,
      keyboardType: keyboard,
      autofillHints: [autofill],
      inputFormatters: [
        if (kind == AuthFieldKind.code) ...[FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
      ],
      style: AppTypography.inter(fontSize: 16, color: enabled ? p.text : p.textMuted),
      decoration: InputDecoration.collapsed(
        hintText: hint,
        hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
      ).copyWith(
        constraints: const BoxConstraints(minHeight: 44),
        contentPadding: const EdgeInsets.symmetric(vertical: 12),
        filled: false,
        enabledBorder: InputBorder.none,
        focusedBorder: InputBorder.none,
        disabledBorder: InputBorder.none,
      ),
    );
  }
}
