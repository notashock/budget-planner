import 'app_tokens.dart';

/// Neutral tokens (packages/tokens/tokens.json), for code that picks
/// light or dark itself (`isDark ? AppColors.darkText : AppColors.lightText`).
/// New code reads `context.palette` (app_palette.dart), which also has the
/// status colours (good / bad / warn) that change with the theme.
class AppColors {
  // :root
  static const lightBg = AppTokens.lightBg;
  static const lightSurface = AppTokens.lightSurface;
  static const lightSurfaceSubtle = AppTokens.lightSurfaceSubtle;
  static const lightSurfaceHover = AppTokens.lightSurfaceHover;
  static const lightBorder = AppTokens.lightBorder;
  static const lightBorderSubtle = AppTokens.lightBorderSubtle;
  static const lightBorderStrong = AppTokens.lightBorderStrong;
  static const lightText = AppTokens.lightText;
  static const lightTextSecondary = AppTokens.lightTextSecondary;
  static const lightTextMuted = AppTokens.lightTextMuted;
  static const lightAccent = AppTokens.lightBrand;

  // [data-theme="dark"]
  static const darkBg = AppTokens.darkBg;
  static const darkSurface = AppTokens.darkSurface;
  static const darkSurfaceSubtle = AppTokens.darkSurfaceSubtle;
  static const darkSurfaceHover = AppTokens.darkSurfaceHover;
  static const darkBorder = AppTokens.darkBorder;
  static const darkBorderSubtle = AppTokens.darkBorderSubtle;
  static const darkBorderStrong = AppTokens.darkBorderStrong;
  static const darkText = AppTokens.darkText;
  static const darkTextSecondary = AppTokens.darkTextSecondary;
  static const darkTextMuted = AppTokens.darkTextMuted;
  static const darkAccent = AppTokens.darkBrand;

  static const darkBackground = darkBg;
  static const lightBackground = lightBg;
}
