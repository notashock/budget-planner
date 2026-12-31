import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';

/// Exact typography tokens matching apps/web/src/index.css:
/// Inter for everything; amounts use its tabular figures so digits line up.
class AppTypography {
  /// The shell's three sizes (Apple-style plan §6, tokens.css --fs-title/body/caption).
  static const double titleSize = 32, bodySize = 15, captionSize = 12;

  /// Fonts ship in the app (`google_fonts/`, upgrade plan 2.5): no network
  /// fetch on first launch and no font swap on a slow connection. A weight
  /// that is not bundled throws in debug instead of being downloaded.
  static void useBundledFonts() {
    GoogleFonts.config.allowRuntimeFetching = false;
    LicenseRegistry.addLicense(() async* {
      yield LicenseEntryWithLineBreaks(['Inter'], await rootBundle.loadString('google_fonts/OFL-Inter.txt'));
    });
  }

  /// Styles already made: a row asks for the same few each time it is built,
  /// and GoogleFonts looks the font up again on every call.
  static final _styles = <(double, FontWeight, Color?, double, double?, bool), TextStyle>{};

  static TextStyle _inter(double size, FontWeight weight, Color? color, double spacing, double? height, bool tabular) {
    if (_styles.length > 500) _styles.clear(); // colours that animate make many
    return _styles[(size, weight, color, spacing, height, tabular)] ??= GoogleFonts.inter(
      fontSize: size,
      fontWeight: weight,
      color: color,
      letterSpacing: spacing,
      height: height,
      fontFeatures: tabular ? const [FontFeature.tabularFigures()] : null,
    );
  }

  // Sans-serif / Inter styles
  static TextStyle inter({
    double fontSize = 13.0,
    FontWeight fontWeight = FontWeight.normal,
    Color? color,
    // Not null: a null would inherit Material's wider default spacing
    double letterSpacing = 0,
    double? height,
  }) => _inter(fontSize, fontWeight, color, letterSpacing, height, false);

  // Amounts: Inter with tabular figures
  static TextStyle mono({
    double fontSize = 13.0,
    FontWeight fontWeight = FontWeight.normal,
    Color? color,
    // Not null: a null would inherit Material's wider default spacing
    double letterSpacing = 0,
    double? height,
  }) => _inter(fontSize, fontWeight, color, letterSpacing, height, true);

  // Common Typography Hierarchy
  static TextStyle hero({Color? color}) => GoogleFonts.inter(
        fontSize: 26.0,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.6,
        color: color,
      );

  static TextStyle sectionHeader({Color? color}) => GoogleFonts.inter(
        fontSize: 11.5,
        fontWeight: FontWeight.w700,
        letterSpacing: 0.8,
        color: color,
      );

  static TextStyle cardTitle({Color? color}) => GoogleFonts.inter(
        fontSize: 14.0,
        fontWeight: FontWeight.w600,
        letterSpacing: -0.2,
        color: color,
      );

  static TextStyle label({Color? color}) => GoogleFonts.inter(
        fontSize: 12.0,
        fontWeight: FontWeight.w500,
        color: color,
      );

  static TextStyle subtext({Color? color}) => GoogleFonts.inter(
        fontSize: 11.0,
        fontWeight: FontWeight.w400,
        color: color,
      );

  static TextStyle pill({Color? color}) => GoogleFonts.inter(
        fontSize: 11.0,
        fontWeight: FontWeight.w600,
        color: color,
      );

  static TextStyle tabularAmount({
    double fontSize = 14.0,
    FontWeight fontWeight = FontWeight.w600,
    Color? color,
  }) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: fontWeight,
        color: color,
      );
}
