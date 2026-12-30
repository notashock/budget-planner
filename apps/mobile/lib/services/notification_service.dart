import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/timezone.dart' as tz;

import '../engine/daily_brief.dart';

/// Android notifications for the morning summary and bill reminders, set on
/// the phone itself (no server push): see [planBriefs] for what they say.
class NotificationService {
  NotificationService({FlutterLocalNotificationsPlugin? plugin}) : _plugin = plugin ?? FlutterLocalNotificationsPlugin();

  final FlutterLocalNotificationsPlugin _plugin;
  bool _ready = false;

  static bool get isSupported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  AndroidFlutterLocalNotificationsPlugin? get _android =>
      _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();

  static const _morning = AndroidNotificationDetails(
    'morning_summary',
    'Morning summary',
    channelDescription: 'Safe to spend today and the bills coming up',
    importance: Importance.defaultImportance,
    priority: Priority.defaultPriority,
    icon: 'ic_stat_notify',
    // Amounts stay hidden on the lock screen until the phone is unlocked.
    visibility: NotificationVisibility.private,
    styleInformation: BigTextStyleInformation(''),
  );

  static const _bills = AndroidNotificationDetails(
    'bill_reminders',
    'Bill reminders',
    channelDescription: 'The evening before a planned bill is due',
    importance: Importance.high,
    priority: Priority.high,
    icon: 'ic_stat_notify',
    visibility: NotificationVisibility.private,
    styleInformation: BigTextStyleInformation(''),
  );

  static const _salary = AndroidNotificationDetails(
    'salary_reminders',
    'Salary reminders',
    channelDescription: 'Around the day your salary is expected',
    importance: Importance.high,
    priority: Priority.high,
    icon: 'ic_stat_notify',
    visibility: NotificationVisibility.private,
    styleInformation: BigTextStyleInformation(''),
  );

  Future<bool> _init() async {
    if (_ready) return true;
    if (!isSupported) return false;
    try {
      await _plugin.initialize(
        settings: const InitializationSettings(android: AndroidInitializationSettings('ic_stat_notify')),
      );
      _ready = true;
    } catch (e) {
      debugPrint('Notifications unavailable: $e');
    }
    return _ready;
  }

  /// Android 13+ asks the user once; older versions allow by default.
  Future<bool> requestPermission() async {
    if (!await _init()) return false;
    return await _android?.requestNotificationsPermission() ?? false;
  }

  Future<bool> enabled() async {
    if (!await _init()) return false;
    return await _android?.areNotificationsEnabled() ?? false;
  }

  /// Replaces every summary and reminder this app set with [briefs].
  Future<void> replaceAll(List<ScheduledBrief> briefs) async {
    if (!await _init()) return;
    try {
      await cancelAll();
      for (final b in briefs) {
        await _plugin.zonedSchedule(
          id: b.id,
          // The local wall time as an instant; Dart's DateTime already applies the phone's zone.
          scheduledDate: tz.TZDateTime.from(b.at, tz.UTC),
          notificationDetails: NotificationDetails(
            android: switch (b.kind) { BriefKind.morning => _morning, BriefKind.bill => _bills, BriefKind.salary => _salary },
          ),
          // Inexact: no exact-alarm permission needed, and Android may batch it by a few minutes.
          androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
          title: b.title,
          body: b.body,
        );
      }
    } catch (e) {
      debugPrint('Could not set notifications: $e');
    }
  }

  /// Removes the ones this app set (sign-out, or both switches off).
  Future<void> cancelAll() async {
    if (!await _init()) return;
    final pending = await _plugin.pendingNotificationRequests();
    for (final p in pending) {
      if (p.id >= kMorningIdBase && p.id < kSalaryIdBase + 100) await _plugin.cancel(id: p.id);
    }
  }
}
