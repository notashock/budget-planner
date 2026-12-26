import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show ValueNotifier, kIsWeb, visibleForTesting;
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_service.dart';

/// What the phone's SMS capture is doing right now.
class CaptureStatus {
  const CaptureStatus({
    this.smsAvailable = false,
    this.smsPermission = false,
    this.notificationPermission = false,
    this.locationAlways = false,
    this.batteryUnrestricted = false,
    this.autostartOff = false,
    this.enabled = false,
    this.hasToken = false,
    this.tokenRejected = false,
    this.owner = '',
    this.silent = false,
    this.trackedBanks = const [],
    this.ignoredBanks = const [],
    this.waiting = 0,
  });

  factory CaptureStatus.fromJson(Map<String, dynamic> j) => CaptureStatus(
    smsAvailable: j['smsAvailable'] == true,
    smsPermission: j['smsPermission'] == true,
    notificationPermission: j['notificationPermission'] == true,
    locationAlways: j['locationAlways'] == true,
    batteryUnrestricted: j['batteryUnrestricted'] == true,
    autostartOff: j['autostartOff'] == true,
    enabled: j['enabled'] == true,
    hasToken: j['hasToken'] == true,
    tokenRejected: j['tokenRejected'] == true,
    owner: '${j['owner'] ?? ''}',
    silent: j['silent'] == true,
    trackedBanks: [for (final b in (j['trackedBanks'] as List? ?? const [])) '$b'],
    ignoredBanks: [for (final b in (j['ignoredBanks'] as List? ?? const [])) '$b'],
    waiting: (j['waiting'] as num?)?.toInt() ?? 0,
  );

  /// The `sms` Android build (the `nosms` build and other platforms say false).
  final bool smsAvailable;
  final bool smsPermission;
  final bool notificationPermission;

  /// Precise location, also while the app is closed: detected payments get their place.
  final bool locationAlways;

  /// Android's battery saver leaves the app alone.
  final bool batteryUnrestricted;

  /// A Xiaomi phone that will not let a bank SMS wake the closed app.
  final bool autostartOff;
  final bool enabled;
  final bool hasToken;
  final bool tokenRejected;
  final String owner;
  final bool silent;
  final List<String> trackedBanks;
  final List<String> ignoredBanks;

  /// Captured on the phone and not answered yet.
  final int waiting;

  /// On, for this user, with a working token and permission to read SMS.
  bool isRunningFor(String? userId) => enabled && hasToken && !tokenRejected && smsPermission && owner == userId;
}

/// A bank found in the SMS inbox by discovery (plan section 3c). No message text.
class DiscoveredBank {
  DiscoveredBank.fromJson(Map<String, dynamic> j)
    : code = '${j['code']}',
      name = '${j['name']}',
      type = '${j['type'] ?? 'bank'}',
      known = j['known'] == true,
      senders = [for (final s in (j['senders'] as List? ?? const [])) '$s'],
      accounts = [
        for (final a in (j['accounts'] as List? ?? const []))
          (last4: '${(a as Map)['last4']}', instrument: '${a['instrument'] ?? 'account'}'),
      ],
      debits = (j['debits'] as num?)?.toInt() ?? 0,
      credits = (j['credits'] as num?)?.toInt() ?? 0,
      latest = DateTime.fromMillisecondsSinceEpoch((j['latest'] as num?)?.toInt() ?? 0),
      tracked = j['tracked'] == true,
      ignored = j['ignored'] == true;

  final String code;
  final String name;

  /// bank, card, wallet, or unknown (a sender that isn't in the seed list).
  final String type;
  final bool known;
  final List<String> senders;
  final List<({String last4, String instrument})> accounts;
  final int debits;
  final int credits;
  final DateTime latest;
  final bool tracked;
  final bool ignored;

  int get count => debits + credits;
}

/// SMS capture from Flutter's side (docs/SMS_EMAIL_CAPTURE_PLAN.md, Phase 1).
///
/// The phone's capture runs in Kotlin without Flutter (android/app/src/main/
/// kotlin/.../capture): receiver, parser, queue, notification and background
/// send. This class only sets it up through the `budget_planner/capture`
/// channel: permissions, the capture token, the user's quick categories, bank
/// discovery, and the catch-up scan when the app opens.
class CaptureService {
  CaptureService._() {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'changed') changed.value++;
    });
  }

  /// Goes up each time a payment detected on this phone reached the server.
  final changed = ValueNotifier<int>(0);

  static final CaptureService instance = CaptureService._();

  static const _channel = MethodChannel('budget_planner/capture');
  static const _tokenIdKey = 'bp.capture.tokenId';
  static const _renewKey = 'bp.capture.renew';
  static const _templatesAtKey = 'bp.capture.templatesAt';

  ApiService? _apiOverride;
  ApiService get _api => _apiOverride ?? ApiService();

  @visibleForTesting
  set api(ApiService api) => _apiOverride = api;

  /// Tests stand in for an Android phone.
  @visibleForTesting
  static bool? debugSupported;

  /// Android only; whether SMS is in this build comes from [status].
  bool get isSupported => debugSupported ?? (!kIsWeb && Platform.isAndroid);

  Future<CaptureStatus> status() async {
    if (!isSupported) return const CaptureStatus();
    try {
      final raw = await _channel.invokeMethod<String>('status');
      return raw == null ? const CaptureStatus() : CaptureStatus.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } on MissingPluginException {
      return const CaptureStatus();
    }
  }

  /// Asks for SMS (and, on Android 13+, notification) permission. True when SMS was granted.
  Future<bool> requestPermissions() async => await _channel.invokeMethod<bool>('requestPermissions') ?? false;

  /// Asks for location "Allow all the time". True when it was given.
  Future<bool> requestLocation() async => await _channel.invokeMethod<bool>('requestLocation') ?? false;

  /// Opens Android's "run in the background?" question; read [status] for the answer.
  Future<void> requestBattery() => _channel.invokeMethod('requestBattery');

  /// Opens the phone maker's Autostart page (see [CaptureStatus.autostartOff]).
  Future<void> openAutostart() => _channel.invokeMethod('openAutostart');

  /// Turns capture on for [userId]: issues a capture token and hands it, the
  /// server address and the quick categories to the native side.
  Future<void> enable({
    required String userId,
    required List<String> quickCategories,
    required List<String> knownCategories,
  }) async {
    final issued = await _api.issueCaptureToken('Android phone');
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_tokenIdKey, '${issued['id']}');
    await _channel.invokeMethod('configure', {
      'enabled': true,
      'baseUrl': _api.baseUrl,
      'owner': userId,
      'token': '${issued['token']}',
      'quickCategories': quickCategories,
      'knownCategories': knownCategories,
    });
    await prefs.remove(_renewKey);
    unawaited(refreshTemplates(force: true));
  }

  /// This phone's capture token on the server, or null while capture is off.
  Future<String?> tokenId() async => (await SharedPreferences.getInstance()).getString(_tokenIdKey);

  /// Turns capture off: revokes the token on the server and wipes the phone's queue (C-27).
  Future<void> disable() async {
    if (!isSupported) return;
    final id = await tokenId();
    if (id != null && id.isNotEmpty) {
      try {
        await _api.revokeCaptureToken(id).timeout(const Duration(seconds: 5));
      } catch (_) {
        // Offline or already revoked: the phone forgets the token either way.
      }
    }
    await wipe();
  }

  /// The login ended without a sign-out (it expired, or the password was changed
  /// elsewhere). Capture and what is waiting stay for the same user, whose next
  /// sign-in gets a new token: the server may have cancelled this one.
  Future<void> loginEnded() async {
    if (!isSupported || await tokenId() == null) return;
    await (await SharedPreferences.getInstance()).setBool(_renewKey, true);
  }

  /// Forgets everything on the phone (sign-out, another user signs in: C-29).
  Future<void> wipe() async {
    if (!isSupported) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenIdKey);
    await prefs.remove(_renewKey);
    try {
      await _channel.invokeMethod('wipe');
    } on MissingPluginException {
      // Tests and other platforms
    }
  }

  Future<void> setSilent(bool silent) => _channel.invokeMethod('configure', {'silent': silent});

  /// Runs when the signed-in app opens: keeps the native side's server
  /// address and categories current, replaces a refused token, refreshes the
  /// bank list once a day, and 5 s after the first frame scans for bank SMS
  /// the receiver missed (plan rule 7).
  Future<void> syncOnOpen({
    required String userId,
    required List<String> quickCategories,
    required List<String> knownCategories,
  }) async {
    if (!isSupported) return;
    final s = await status();
    if (!s.smsAvailable || !s.enabled) return;
    if (s.owner != userId) {
      // Someone else's capture on this phone: never show or send it (C-29). Its
      // token is theirs, so this login could not cancel it on the server.
      await wipe();
      return;
    }
    await _channel.invokeMethod('configure', {
      'baseUrl': _api.baseUrl,
      'quickCategories': quickCategories,
      'knownCategories': knownCategories,
    });
    final renew = (await SharedPreferences.getInstance()).getBool(_renewKey) ?? false;
    if (renew || s.tokenRejected || !s.hasToken) {
      try {
        await enable(userId: userId, quickCategories: quickCategories, knownCategories: knownCategories);
      } catch (_) {
        // Offline: try again next open; the queue keeps everything.
      }
    }
    unawaited(refreshTemplates());
    await Future<void>.delayed(const Duration(seconds: 5));
    if (s.smsPermission) await catchUp();
  }

  /// Fetches the server's bank sender list at most once a day.
  Future<void> refreshTemplates({bool force = false}) async {
    final prefs = await SharedPreferences.getInstance();
    final last = prefs.getInt(_templatesAtKey) ?? 0;
    final now = DateTime.now().millisecondsSinceEpoch;
    if (!force && now - last < const Duration(days: 1).inMilliseconds) return;
    try {
      final json = await _api.getCaptureTemplates();
      await _channel.invokeMethod('setTemplates', {'json': json});
      await prefs.setInt(_templatesAtKey, now);
    } catch (_) {
      // The list built into the app keeps working.
    }
  }

  Future<int> catchUp() async => await _channel.invokeMethod<int>('catchUp') ?? 0;

  /// Finds the banks in the last 90 days of SMS (section 3c). Reads only bank-like senders.
  Future<List<DiscoveredBank>> discover() async {
    final raw = await _channel.invokeMethod<String>('discover');
    final list = raw == null ? const [] : jsonDecode(raw) as List;
    return [for (final b in list) DiscoveredBank.fromJson(Map<String, dynamic>.from(b as Map))];
  }

  /// Saves the user's choices on the phone and on the server (no message text).
  Future<void> saveBanks(Map<DiscoveredBank, bool> choices) async {
    final rows = [
      for (final e in choices.entries)
        {
          'code': e.key.code,
          'name': e.key.name,
          'senders': e.key.senders,
          'known': e.key.known,
          'status': e.value ? 'tracked' : 'ignored',
        },
    ];
    if (rows.isEmpty) return;
    await _channel.invokeMethod('setBanks', {'banks': rows});
    await _api.saveCaptureBanks([
      for (final r in rows)
        {
          'bankCode': '${r['code']}'.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9_]'), '_'),
          'senderHeaders': r['senders'],
          'status': r['status'],
        },
    ]);
  }

  /// Runs the phone's parser on a message, for "Test a message" in setup.
  Future<Map<String, dynamic>?> parse(String text, {String? sender}) async {
    final raw = await _channel.invokeMethod<String>('parse', {'text': text, 'sender': sender});
    if (raw == null) return null;
    final out = jsonDecode(raw) as Map<String, dynamic>;
    return {'bank': out['bank'], 'parsed': out['parsed']};
  }

  /// Items of [userId] still on the phone (not sent yet, or answered and waiting to send).
  Future<List<Map<String, dynamic>>> localQueue(String? userId) async {
    if (!isSupported || userId == null) return const [];
    // Another user's stay here until [syncOnOpen] wipes them
    if ((await status()).owner != userId) return const [];
    try {
      final raw = await _channel.invokeMethod<String>('queue');
      final list = raw == null ? const [] : jsonDecode(raw) as List;
      return [for (final i in list) Map<String, dynamic>.from(i as Map)];
    } on MissingPluginException {
      return const [];
    }
  }

  /// Answered in the app: close the matching notification and keep the phone's row in step.
  Future<void> markAnswered(String serverId) async {
    if (!isSupported) return;
    try {
      await _channel.invokeMethod('markAnswered', {'serverId': serverId});
    } on MissingPluginException {
      // Tests and other platforms
    }
  }

  /// Sends what is waiting now (WorkManager, when there is a network).
  Future<void> flush() async {
    if (!isSupported) return;
    await _channel.invokeMethod('flush');
  }

  /// "inbox" once when the app was opened from a capture notification.
  Future<String?> takeLaunchTarget() async {
    if (!isSupported) return null;
    try {
      return await _channel.invokeMethod<String>('takeLaunchTarget');
    } on MissingPluginException {
      return null;
    }
  }
}
