import 'package:flutter/material.dart';
import 'app_palette.dart';
import 'app_typography.dart';
import 'app_tokens.dart';

/// One menu look for every dropdown and pop-up menu on Android, after
/// Apple's pop-up menus and web's .app-dropdown-menu: a solid surface panel,
/// 12px corners, a hairline edge and a soft shadow; it opens under its trigger.
abstract final class AppMenu {
  static const radius = BorderRadius.all(Radius.circular(AppTokens.radiusCard));
  static const maxHeight = 360.0;

  static PopupMenuThemeData popupTheme(AppPalette p, {required bool isDark}) =>
      PopupMenuThemeData(
        // Dark: one step lighter than the page so the panel lifts without a
        // black halo round it.
        color: isDark ? p.surfaceSubtle : p.surface,
        surfaceTintColor: Colors.transparent,
        elevation: isDark ? 2 : 8,
        shadowColor: Colors.black.withAlpha(isDark ? 60 : 40),
        position: PopupMenuPosition.under,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(color: p.border, width: 0.5),
        ),
        menuPadding: const EdgeInsets.all(5),
        labelTextStyle: WidgetStatePropertyAll(
          AppTypography.inter(fontSize: 14, color: p.text),
        ),
      );

  static MenuThemeData menuTheme(AppPalette p) => MenuThemeData(
    style: MenuStyle(
      backgroundColor: WidgetStatePropertyAll(p.surface),
      surfaceTintColor: const WidgetStatePropertyAll(Colors.transparent),
      elevation: const WidgetStatePropertyAll(8),
      padding: const WidgetStatePropertyAll(EdgeInsets.all(5)),
      shape: WidgetStatePropertyAll(
        RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(color: p.border, width: 0.5),
        ),
      ),
    ),
  );

  /// For DropdownButtonFormField's own list: pass as dropdownColor and borderRadius.
  static Color dropdownColor(BuildContext context) {
    final p = context.palette;
    return p.bg.computeLuminance() < 0.2 ? p.surfaceSubtle : p.surface;
  }
}
