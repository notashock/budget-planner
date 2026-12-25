import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import '../widgets/glass.dart';
import 'app_form.dart';
import 'app_palette.dart';
import 'app_tokens.dart';
import 'app_typography.dart';

/// Material 3 themes built from the shared design tokens (upgrade plan 3.1).
class AppTheme {
  /// Card corners, as `--card-radius` on web.
  static const double cardRadius = AppTokens.radiusCard; // same as web

  static ThemeData get lightTheme => build(Brightness.light);
  static ThemeData get darkTheme => build(Brightness.dark);

  /// [accent] replaces the default black and white accent (buttons, focus,
  /// selection) with the one picked in Settings, and [onAccent] is the text on it
  /// (worked out when not given). [darkAccent] is the same accent's colour on dark,
  /// for the light theme's dark message bar. Neutrals and the good / bad / warn
  /// colours never change: they carry meaning.
  static ThemeData build(Brightness brightness, {Color? accent, Color? onAccent, Color? darkAccent}) {
    final isDark = brightness == Brightness.dark;
    final base = isDark ? AppPalette.dark : AppPalette.light;
    final p = accent == null ? base : base.copyWith(accent: accent);
    // Text on the accent: white or deep ink, whichever contrasts more.
    const ink = AppTokens.darkBrandContrast;
    final l = p.accent.computeLuminance();
    onAccent ??= (1.05 / (l + 0.05)) >= ((l + 0.05) / (ink.computeLuminance() + 0.05)) ? Colors.white : ink;

    return ThemeData(
      useMaterial3: true,
      brightness: brightness,
      extensions: [p],
      // Pages sit on the GlassBackdrop each route paints (GlassPageTransitions)
      scaffoldBackgroundColor: Colors.transparent,
      colorScheme: ColorScheme(
        brightness: brightness,
        primary: p.accent,
        onPrimary: onAccent,
        secondary: p.accent,
        onSecondary: onAccent,
        error: p.bad,
        onError: Colors.white,
        surface: p.surface,
        onSurface: p.text,
        onSurfaceVariant: p.textSecondary,
        surfaceContainerLowest: p.bg,
        surfaceContainerLow: p.surface,
        surfaceContainer: p.surfaceSubtle,
        surfaceContainerHigh: p.surfaceSubtle,
        surfaceContainerHighest: p.surfaceHover,
        outline: p.border,
        outlineVariant: p.borderSubtle,
      ),
      dividerColor: p.border,
      // Presses read as a soft highlight, not Material's spreading ripple
      // (the ripple left a grey blotch round pills and tabs).
      splashFactory: NoSplash.splashFactory,
      splashColor: Colors.transparent,
      highlightColor: p.text.withValues(alpha: isDark ? 0.06 : 0.04),
      hoverColor: p.text.withValues(alpha: 0.03),
      // Dialogs: the same panel as menus and sheets, no tint, no heavy shadow.
      dialogTheme: DialogThemeData(
        backgroundColor: isDark ? p.surfaceSubtle : p.surface,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(20))),
        titleTextStyle: AppTypography.inter(fontSize: 17, fontWeight: FontWeight.w600, color: p.text),
        contentTextStyle: AppTypography.inter(fontSize: 14, height: 1.4, color: p.textSecondary),
      ),
      // Apple-style switch: white thumb, accent track when on, no outline.
      switchTheme: SwitchThemeData(
        // Dark on black and white's near-white track
        thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) && p.isMono ? onAccent : Colors.white),
        trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? p.accent : p.surfaceHover),
        trackOutlineColor: const WidgetStatePropertyAll(Colors.transparent),
        thumbIcon: const WidgetStatePropertyAll(null),
      ),
      // Android 14+ predictive back: the page follows the back gesture
      pageTransitionsTheme: const PageTransitionsTheme(builders: {
        TargetPlatform.android: GlassPageTransitions(PredictiveBackPageTransitionsBuilder()),
        TargetPlatform.iOS: GlassPageTransitions(CupertinoPageTransitionsBuilder()),
        TargetPlatform.windows: GlassPageTransitions(ZoomPageTransitionsBuilder()),
        TargetPlatform.linux: GlassPageTransitions(ZoomPageTransitionsBuilder()),
        TargetPlatform.macOS: GlassPageTransitions(CupertinoPageTransitionsBuilder()),
      }),
      cardTheme: CardThemeData(
        color: p.glassFill,
        elevation: 0,
        margin: EdgeInsets.zero,
        shape: RoundedRectangleBorder(
          side: BorderSide(color: p.glassEdge, width: 0.8),
          borderRadius: const BorderRadius.all(Radius.circular(cardRadius)),
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: Colors.transparent,
        foregroundColor: p.text,
        elevation: 0,
        scrolledUnderElevation: 0,
        systemOverlayStyle: isDark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      ),
      bottomNavigationBarTheme: BottomNavigationBarThemeData(
        backgroundColor: p.bg,
        selectedItemColor: p.text,
        unselectedItemColor: p.textMuted,
        type: BottomNavigationBarType.fixed,
        elevation: 0,
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        elevation: 0,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(14))),
        backgroundColor: isDark ? p.surfaceHover : p.text,
        contentTextStyle: AppTypography.inter(fontSize: 14, color: isDark ? p.text : p.bg),
        // The light theme's bar is dark, where its own (dark) accent can't be read
        actionTextColor: isDark ? p.accent : darkAccent ?? AppPalette.dark.accent,
      ),
      // Web's buttons (base.css): 8px radius, .btn-primary brand fill at 600,
      // plain buttons on the surface with a 1px border at 500. No elevation.
      elevatedButtonTheme: ElevatedButtonThemeData(style: _button(bg: p.accent, fg: onAccent, weight: FontWeight.w600)),
      filledButtonTheme: FilledButtonThemeData(style: _button(bg: p.accent, fg: onAccent, weight: FontWeight.w600)),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: _button(bg: p.surface, fg: p.text, weight: FontWeight.w500).copyWith(
          side: WidgetStatePropertyAll(BorderSide(color: p.border)),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: p.text,
          shape: RoundedRectangleBorder(borderRadius: AppForm.radius),
          textStyle: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w500),
        ),
      ),
      canvasColor: p.surface,
      // Web's .modal-content on phones: surface, 18px top corners, 1px top border.
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: p.surface,
        surfaceTintColor: Colors.transparent,
        modalBackgroundColor: p.surface,
        // No edge line: a hairline round a sheet shows down its sides and
        // bottom on phones and looks like a frame. The scrim separates it.
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(28))),
      ),
      inputDecorationTheme: AppForm.inputTheme(isDark: isDark, accent: p.accent),
      chipTheme: AppForm.chipTheme(isDark: isDark, onSelected: onAccent),
      textTheme: _textTheme(p, isDark: isDark),
    );
  }

  /// Inter everywhere, at its own spacing: Material's type scale widens body
  /// text and labels, which web does not.
  static TextTheme _textTheme(AppPalette p, {required bool isDark}) {
    final t = GoogleFonts.interTextTheme((isDark ? ThemeData.dark() : ThemeData.light()).textTheme)
        .apply(bodyColor: p.text, displayColor: p.text);
    TextStyle? tight(TextStyle? s) => s?.copyWith(letterSpacing: 0);
    return t.copyWith(
      titleLarge: tight(t.titleLarge),
      titleMedium: tight(t.titleMedium),
      titleSmall: tight(t.titleSmall),
      bodyLarge: tight(t.bodyLarge),
      bodyMedium: tight(t.bodyMedium),
      bodySmall: tight(t.bodySmall),
      labelLarge: tight(t.labelLarge),
      labelMedium: tight(t.labelMedium),
      labelSmall: tight(t.labelSmall),
    );
  }

  static ButtonStyle _button({required Color bg, required Color fg, required FontWeight weight}) =>
      ElevatedButton.styleFrom(
        backgroundColor: bg,
        foregroundColor: fg,
        elevation: 0,
        minimumSize: const Size(0, AppForm.controlHeight),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        shape: RoundedRectangleBorder(borderRadius: AppForm.radius),
        textStyle: AppTypography.inter(fontSize: 14, fontWeight: weight),
      );
}
