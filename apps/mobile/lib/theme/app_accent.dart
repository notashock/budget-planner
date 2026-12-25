import 'package:flutter/material.dart';

import 'app_tokens.dart';

/// The accents to pick from in Settings, as on web (utils/accents.js). The
/// colours come from packages/tokens/tokens.json.
enum AppAccent {
  /// The default: black on the light theme, white on the dark one.
  mono,
  green,
  blue,
  purple,
  pink,

  /// The phone's own colours (Material You, Android 12+).
  device;

  /// A saved choice; black and white for none or an unknown one.
  static AppAccent named(String? name) => values.asNameMap()[name] ?? mono;

  AccentToken? get token => AppTokens.accents[name];

  String get label => switch (this) {
        mono => 'Black & white',
        device => 'Device',
        _ => token!.label,
      };

  /// This accent's colour, or null to keep the theme's black and white.
  /// [device] is the phone's own colour, if it has one.
  Color? color(Brightness brightness, {Color? device}) => switch (this) {
        AppAccent.device => device,
        _ => brightness == Brightness.dark ? token?.dark : token?.light,
      };

  /// The text colour on [color], where the design tokens set one.
  Color? onColor(Brightness brightness) => brightness == Brightness.dark ? token?.onDark : token?.onLight;
}
