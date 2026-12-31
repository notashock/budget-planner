import 'package:flutter/material.dart';

import 'app_tokens.dart';

/// The design tokens per brightness, from packages/tokens/tokens.json, the
/// one source shared with the web app. Values come from the generated
/// `app_tokens.dart`; `test/design_tokens_test.dart` fails if it is stale.
///
/// Status colours change with the theme (lighter in dark mode, as on web) and
/// carry meaning: [good] money in / healthy, [bad] money out / breach, [warn]
/// close to the floor. The `*Ink` colours are for status text on its own
/// tint (`*Subtle`), where the plain colour is too light to read.
@immutable
class AppPalette extends ThemeExtension<AppPalette> {
  final Color bg, surface, surfaceSubtle, surfaceHover;
  final Color border, borderSubtle, borderStrong;
  final Color text, textSecondary, textMuted, accent;
  final Color good, goodSubtle, goodInk;
  final Color bad, badSubtle, badInk;
  final Color warn, warnSubtle, warnInk;
  final Color indigo, goal, cyan;

  const AppPalette({
    required this.bg,
    required this.surface,
    required this.surfaceSubtle,
    required this.surfaceHover,
    required this.border,
    required this.borderSubtle,
    required this.borderStrong,
    required this.text,
    required this.textSecondary,
    required this.textMuted,
    required this.accent,
    required this.good,
    required this.goodSubtle,
    required this.goodInk,
    required this.bad,
    required this.badSubtle,
    required this.badInk,
    required this.warn,
    required this.warnSubtle,
    required this.warnInk,
    required this.indigo,
    required this.goal,
    required this.cyan,
  });

  /// Light values from packages/tokens/tokens.json (via app_tokens.dart).
  static const light = AppPalette(
    bg: AppTokens.lightBg,
    surface: AppTokens.lightSurface,
    surfaceSubtle: AppTokens.lightSurfaceSubtle,
    surfaceHover: AppTokens.lightSurfaceHover,
    border: AppTokens.lightBorder,
    borderSubtle: AppTokens.lightBorderSubtle,
    borderStrong: AppTokens.lightBorderStrong,
    text: AppTokens.lightText,
    textSecondary: AppTokens.lightTextSecondary,
    textMuted: AppTokens.lightTextMuted,
    accent: AppTokens.lightBrand,
    good: AppTokens.lightGood,
    goodSubtle: AppTokens.lightGoodSubtle,
    goodInk: AppTokens.lightGoodInk,
    bad: AppTokens.lightBad,
    badSubtle: AppTokens.lightBadSubtle,
    badInk: AppTokens.lightBadInk,
    warn: AppTokens.lightWarn,
    warnSubtle: AppTokens.lightWarnSubtle,
    warnInk: AppTokens.lightWarnInk,
    indigo: AppTokens.lightIndigo,
    goal: AppTokens.lightGoal,
    cyan: AppTokens.lightCatCyan,
  );

  /// Dark values from packages/tokens/tokens.json (via app_tokens.dart).
  static const dark = AppPalette(
    bg: AppTokens.darkBg,
    surface: AppTokens.darkSurface,
    surfaceSubtle: AppTokens.darkSurfaceSubtle,
    surfaceHover: AppTokens.darkSurfaceHover,
    border: AppTokens.darkBorder,
    borderSubtle: AppTokens.darkBorderSubtle,
    borderStrong: AppTokens.darkBorderStrong,
    text: AppTokens.darkText,
    textSecondary: AppTokens.darkTextSecondary,
    textMuted: AppTokens.darkTextMuted,
    accent: AppTokens.darkBrand,
    good: AppTokens.darkGood,
    goodSubtle: AppTokens.darkGoodSubtle,
    goodInk: AppTokens.darkGoodInk,
    bad: AppTokens.darkBad,
    badSubtle: AppTokens.darkBadSubtle,
    badInk: AppTokens.darkBadInk,
    warn: AppTokens.darkWarn,
    warnSubtle: AppTokens.darkWarnSubtle,
    warnInk: AppTokens.darkWarnInk,
    indigo: AppTokens.darkIndigo,
    goal: AppTokens.darkGoal,
    cyan: AppTokens.darkCatCyan,
  );

  /// Whether the accent is a grey: the default black and white, or a phone whose
  /// own colour is one. Marks told apart by hue then need lightness instead.
  bool get isMono {
    final c = [accent.r, accent.g, accent.b]..sort();
    return c.last - c.first < 0.05;
  }

  /// The palette of the nearest theme; the light one if a test pumps a bare
  /// MaterialApp without the app's theme.
  static AppPalette of(BuildContext context) => Theme.of(context).extension<AppPalette>() ?? light;

  @override
  AppPalette copyWith({Color? accent}) => AppPalette(
        bg: bg,
        surface: surface,
        surfaceSubtle: surfaceSubtle,
        surfaceHover: surfaceHover,
        border: border,
        borderSubtle: borderSubtle,
        borderStrong: borderStrong,
        text: text,
        textSecondary: textSecondary,
        textMuted: textMuted,
        accent: accent ?? this.accent,
        good: good,
        goodSubtle: goodSubtle,
        goodInk: goodInk,
        bad: bad,
        badSubtle: badSubtle,
        badInk: badInk,
        warn: warn,
        warnSubtle: warnSubtle,
        warnInk: warnInk,
        indigo: indigo,
        goal: goal,
        cyan: cyan,
      );

  @override
  AppPalette lerp(AppPalette? other, double t) {
    if (other == null) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return AppPalette(
      bg: l(bg, other.bg),
      surface: l(surface, other.surface),
      surfaceSubtle: l(surfaceSubtle, other.surfaceSubtle),
      surfaceHover: l(surfaceHover, other.surfaceHover),
      border: l(border, other.border),
      borderSubtle: l(borderSubtle, other.borderSubtle),
      borderStrong: l(borderStrong, other.borderStrong),
      text: l(text, other.text),
      textSecondary: l(textSecondary, other.textSecondary),
      textMuted: l(textMuted, other.textMuted),
      accent: l(accent, other.accent),
      good: l(good, other.good),
      goodSubtle: l(goodSubtle, other.goodSubtle),
      goodInk: l(goodInk, other.goodInk),
      bad: l(bad, other.bad),
      badSubtle: l(badSubtle, other.badSubtle),
      badInk: l(badInk, other.badInk),
      warn: l(warn, other.warn),
      warnSubtle: l(warnSubtle, other.warnSubtle),
      warnInk: l(warnInk, other.warnInk),
      indigo: l(indigo, other.indigo),
      goal: l(goal, other.goal),
      cyan: l(cyan, other.cyan),
    );
  }
}

extension AppPaletteContext on BuildContext {
  /// The design tokens for the current theme (light or dark).
  AppPalette get palette => AppPalette.of(this);
}
