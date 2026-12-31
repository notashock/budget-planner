import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'storage_service.dart';

/// An installed app that says it opens UPI payment links.
class UpiApp {
  const UpiApp({required this.package, required this.name, this.icon});
  final String package;
  final String name;
  final Uint8List? icon;
}

/// What the UPI app said on the way back. Many say nothing, even after a payment.
enum UpiResult { paid, failed, unknown }

/// A payment handed to a UPI app that has no answer yet.
class PendingPayment {
  const PendingPayment({required this.amount, required this.name, required this.at});
  final int amount; // minor units
  final String name;
  final DateTime at;
}

/// The phone's side of scan and pay (android/.../UpiPay.kt).
abstract final class UpiService {
  static const _channel = MethodChannel('budget_planner/upi');

  static bool get isSupported => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// What the scanned QR says; null when the user closed the scanner.
  /// Throws a [PlatformException] when it can't open ('downloading': not on the phone yet).
  static Future<String?> scan() => _channel.invokeMethod<String>('scan');

  /// The UPI apps on this phone, read again each time so new ones just appear.
  /// The one used last comes first.
  static Future<List<UpiApp>> apps() async {
    final rows = await _channel.invokeListMethod<Map<Object?, Object?>>('apps') ?? const [];
    final last = (await SharedPreferences.getInstance()).getString(StorageService.keyUpiApp);
    final apps = [
      for (final r in rows) UpiApp(package: r['package']! as String, name: r['name']! as String, icon: r['icon'] as Uint8List?),
    ]..sort((a, b) {
        if (a.package == last) return -1;
        if (b.package == last) return 1;
        return a.name.toLowerCase().compareTo(b.name.toLowerCase());
      });
    return apps;
  }

  /// Opens [link] on [app]'s payment page and waits for the user to come back.
  static Future<UpiResult> pay(UpiApp app, String link) async {
    await _remember(app);
    final reply = await _channel.invokeMethod<String>('pay', {'package': app.package, 'link': link});
    return readReply(reply);
  }

  /// Opens [app] itself, for a payee it won't take from another app.
  static Future<bool> open(UpiApp app) async {
    await _remember(app);
    return await _channel.invokeMethod<bool>('open', app.package) ?? false;
  }

  /// `txnId=…&responseCode=00&Status=SUCCESS&txnRef=…` (UPI linking spec).
  @visibleForTesting
  static UpiResult readReply(String? reply) {
    final status = RegExp(r'(?:^|&)status=([^&]*)', caseSensitive: false).firstMatch(reply ?? '')?[1]?.toUpperCase();
    return switch (status) {
      'SUCCESS' => UpiResult.paid,
      'FAILURE' || 'FAILED' => UpiResult.failed,
      _ => UpiResult.unknown,
    };
  }

  static Future<void> _remember(UpiApp app) async =>
      (await SharedPreferences.getInstance()).setString(StorageService.keyUpiApp, app.package);

  /// Kept on the phone while the UPI app is open: Android may close this app meanwhile.
  static Future<void> setPending(PendingPayment? payment) async {
    final prefs = await SharedPreferences.getInstance();
    if (payment == null) {
      await prefs.remove(StorageService.keyPendingPayment);
    } else {
      await prefs.setString(
        StorageService.keyPendingPayment,
        jsonEncode({'amount': payment.amount, 'name': payment.name, 'at': payment.at.toIso8601String()}),
      );
    }
  }

  static Future<PendingPayment?> pending() async {
    final raw = (await SharedPreferences.getInstance()).getString(StorageService.keyPendingPayment);
    if (raw == null) return null;
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      return PendingPayment(amount: j['amount'] as int, name: j['name'] as String, at: DateTime.parse(j['at'] as String));
    } catch (_) {
      return null; // unreadable: nothing to ask about
    }
  }
}
