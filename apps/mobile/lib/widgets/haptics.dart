import 'package:flutter/services.dart';

/// The app's haptics: a light tick for every press (press_tick.dart) and for a
/// choice made by dragging, and a feel of their own for a gesture reaching the
/// point where letting go acts, something saved and something refused. Loading
/// and scrolling stay silent.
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

  /// How many have been played: a press stays quiet when what it did has already been felt.
  static int played = 0;

  static Future<void> _play(String kind, Future<void> Function() fallback) async {
    played++;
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
