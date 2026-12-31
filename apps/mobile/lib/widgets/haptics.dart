import 'package:flutter/services.dart';

/// The app's haptics. Few on purpose: a gesture reaching the point where
/// letting go acts, something saved, something refused, and a tick for a choice
/// made in a form or a switcher. Opening a menu or a card, the dock's tabs and loading stay silent.
///
/// Android has a feel of its own for each (MainActivity.kt); older versions
/// fall back to Flutter's nearest one.
abstract final class Haptics {
  static const _channel = MethodChannel('budget_planner/haptics');

  /// A swipe crossed the point where letting go acts (or came back).
  static void threshold() => _play('threshold', HapticFeedback.selectionClick);

  /// A chip or a switcher's tab was chosen: the lightest one.
  static void select() => _play('select', HapticFeedback.selectionClick);

  /// Saved, paid, deleted or cancelled.
  static void confirm() => _play('confirm', HapticFeedback.lightImpact);

  /// It could not be done.
  static void reject() => _play('reject', HapticFeedback.heavyImpact);

  static Future<void> _play(String kind, Future<void> Function() fallback) async {
    try {
      if (await _channel.invokeMethod<bool>('perform', kind) == true) return;
    } on PlatformException {
      // the fallback below
    } on MissingPluginException {
      // not Android
    }
    await fallback();
  }
}
