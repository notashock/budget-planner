// Generated from packages/tokens/tokens.json by `npm run tokens`. Do not edit by hand.
// ignore_for_file: constant_identifier_names
import 'package:flutter/material.dart';

/// Design tokens shared with the web app (apps/web/src/styles/tokens.css).
abstract final class AppTokens {
  /// The accents the user can pick; the default is black and white (`lightBrand`, `darkBrand`).
  static const accents = <String, AccentToken>{
    'green': AccentToken('Green', Color(0xFF047857), Color(0xFFFFFFFF), Color(0xFF34D399), Color(0xFF052E16)),
    'blue': AccentToken('Blue', Color(0xFF1D4ED8), Color(0xFFFFFFFF), Color(0xFF60A5FA), Color(0xFF0B1736)),
    'purple': AccentToken('Purple', Color(0xFF6D28D9), Color(0xFFFFFFFF), Color(0xFFA78BFA), Color(0xFF1A0B3B)),
    'pink': AccentToken('Pink', Color(0xFFA3188A), Color(0xFFFFFFFF), Color(0xFFF07AD8), Color(0xFF33052A)),
  };

  static const lightBg = Color(0xFFFCFCFD);
  static const lightSurface = Color(0xFFFFFFFF);
  static const lightSurfaceSubtle = Color(0xFFF4F4F6);
  static const lightSurfaceHover = Color(0xFFECECEE);
  static const lightBorder = Color(0xFFE4E4E7);
  static const lightBorderSubtle = Color(0xFFF0F0F3);
  static const lightBorderStrong = Color(0xFFD4D4D8);
  static const lightText = Color(0xFF09090B);
  static const lightTextSecondary = Color(0xFF52525B);
  static const lightTextMuted = Color(0xFF67676F);
  static const lightBrand = Color(0xFF09090B);
  static const lightBrandContrast = Color(0xFFFFFFFF);
  static const lightBrandSubtle = Color(0x1209090B);
  static const lightGood = Color(0xFF10B981);
  static const lightGoodSubtle = Color(0x1410B981);
  static const lightGoodBorder = Color(0x3810B981);
  static const lightGoodInk = Color(0xFF047857);
  static const lightBad = Color(0xFFF43F5E);
  static const lightBadSubtle = Color(0x14F43F5E);
  static const lightBadBorder = Color(0x38F43F5E);
  static const lightBadInk = Color(0xFFBE123C);
  static const lightWarn = Color(0xFFF59E0B);
  static const lightWarnSubtle = Color(0x14F59E0B);
  static const lightWarnBorder = Color(0x38F59E0B);
  static const lightWarnInk = Color(0xFFB45309);
  static const lightIndigo = Color(0xFF6366F1);
  static const lightIndigoSubtle = Color(0x146366F1);
  static const lightIndigoBorder = Color(0x386366F1);
  static const lightIndigoInk = Color(0xFF4F46E5);
  static const lightGoal = Color(0xFFEA580C);
  static const lightCatGreen = Color(0xFF10B981);
  static const lightCatIndigo = Color(0xFF6366F1);
  static const lightCatAmber = Color(0xFFF59E0B);
  static const lightCatCyan = Color(0xFF06B6D4);
  static const lightCatYellow = Color(0xFFEAB308);
  static const lightCatPink = Color(0xFFEC4899);
  static const lightCatBlue = Color(0xFF3B82F6);
  static const lightGlass = Color(0xB8FFFFFF);
  static const lightGlassSheet = Color(0xF0F8F9FA);
  static const lightGlassEdge = Color(0x0F000000);
  static const lightScrim = Color(0x99000000);
  static const lightScrimLight = Color(0x47000000);
  static const darkBg = Color(0xFF09090B);
  static const darkSurface = Color(0xFF111114);
  static const darkSurfaceSubtle = Color(0xFF18181C);
  static const darkSurfaceHover = Color(0xFF222226);
  static const darkBorder = Color(0xFF27272A);
  static const darkBorderSubtle = Color(0xFF1C1C20);
  static const darkBorderStrong = Color(0xFF3F3F46);
  static const darkText = Color(0xFFF4F4F5);
  static const darkTextSecondary = Color(0xFFA1A1AA);
  static const darkTextMuted = Color(0xFF8A8A93);
  static const darkBrand = Color(0xFFF4F4F5);
  static const darkBrandContrast = Color(0xFF09090B);
  static const darkBrandSubtle = Color(0x1FF4F4F5);
  static const darkGood = Color(0xFF34D399);
  static const darkGoodSubtle = Color(0x1A34D399);
  static const darkGoodBorder = Color(0x4034D399);
  static const darkGoodInk = Color(0xFF6EE7B7);
  static const darkBad = Color(0xFFFB7185);
  static const darkBadSubtle = Color(0x1AFB7185);
  static const darkBadBorder = Color(0x40FB7185);
  static const darkBadInk = Color(0xFFFDA4AF);
  static const darkWarn = Color(0xFFFBBF24);
  static const darkWarnSubtle = Color(0x1AFBBF24);
  static const darkWarnBorder = Color(0x40FBBF24);
  static const darkWarnInk = Color(0xFFFCD34D);
  static const darkIndigo = Color(0xFF818CF8);
  static const darkIndigoSubtle = Color(0x1A818CF8);
  static const darkIndigoBorder = Color(0x40818CF8);
  static const darkIndigoInk = Color(0xFFA5B4FC);
  static const darkGoal = Color(0xFFFB923C);
  static const darkCatGreen = Color(0xFF34D399);
  static const darkCatIndigo = Color(0xFF818CF8);
  static const darkCatAmber = Color(0xFFFBBF24);
  static const darkCatCyan = Color(0xFF22D3EE);
  static const darkCatYellow = Color(0xFFFACC15);
  static const darkCatPink = Color(0xFFF472B6);
  static const darkCatBlue = Color(0xFF60A5FA);
  static const darkGlass = Color(0xB818181C);
  static const darkGlassSheet = Color(0xE018181C);
  static const darkGlassEdge = Color(0x14FFFFFF);
  static const darkScrim = Color(0x99000000);
  static const darkScrimLight = Color(0x73000000);

  static const radiusControl = 8.0;
  static const radiusCard = 12.0;
  static const radiusSheet = 20.0;
  static const space1 = 4.0;
  static const space2 = 8.0;
  static const space3 = 12.0;
  static const space4 = 16.0;
  static const space5 = 20.0;
  static const space6 = 24.0;
  static const space8 = 32.0;
  static const fontSizeCaption = 12.0;
  static const fontSizeBody = 15.0;
  static const fontSizeTitle = 20.0;
  static const fontSizeLargeTitle = 32.0;
  static const fontSizeHero = 44.0;
  static const blurGlass = 20.0;
  static const durInstant = Duration(milliseconds: 100);
  static const durFast = Duration(milliseconds: 160);
  static const durBase = Duration(milliseconds: 220);
  static const durSlow = Duration(milliseconds: 320);
  static const easeOut = Cubic(0.20, 0.80, 0.20, 1.00);
  static const easeInOut = Cubic(0.40, 0.00, 0.20, 1.00);
  static const easeSpring = Cubic(0.32, 0.72, 0.00, 1.00);
  static const touchTarget = 44.0;
}

/// One accent: its colour in each theme, and the text colour that reads on it.
class AccentToken {
  const AccentToken(this.label, this.light, this.onLight, this.dark, this.onDark);
  final String label;
  final Color light, onLight, dark, onDark;
}
