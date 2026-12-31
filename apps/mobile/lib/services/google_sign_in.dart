import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api_service.dart';
import 'link_service.dart';

/// "Continue with Google" (ADR 0107). Google's page opens in the browser, and the server's page there
/// sends the user back with a budgetplanner://signin link, which MainActivity keeps until it is taken.
///
/// Any app can listen for that link, so this one keeps a secret: only its hash goes out, and the
/// server wants the secret itself to finish. On disk, because Android may close the app meanwhile.
const _channel = MethodChannel('budget_planner/links');
const _keyVerifier = 'budget_google_verifier';

String _prefix(bool connect) => connect ? 'connect:' : 'signin:';

/// Opens Google's page. [connect]: for the account that is signed in, not to sign in.
Future<void> openGoogle({required bool connect, required ApiService api}) async {
  final random = Random.secure();
  final verifier = base64Url.encode(List.generate(32, (_) => random.nextInt(256))).replaceAll('=', '');
  final challenge = base64Url.encode(sha256.convert(ascii.encode(verifier)).bytes).replaceAll('=', '');
  final url = await api.startGoogle(connect: connect, challenge: challenge);
  await (await SharedPreferences.getInstance()).setString(_keyVerifier, _prefix(connect) + verifier);
  if (!await openLink(url)) throw ApiException('Couldn\u2019t open the browser', 0);
}

/// What the user just came back with, once. Null when they didn't come from Google's page, or
/// when that was started for the other purpose ([connect]).
Future<({String code, String state, String verifier})?> takeGoogleReturn({required bool connect}) async {
  String? link;
  try {
    link = await _channel.invokeMethod<String>('takeSignInReturn');
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null;
  }
  final params = link == null ? null : Uri.tryParse(link)?.queryParameters;
  if (params == null) return null;
  final prefs = await SharedPreferences.getInstance();
  final kept = prefs.getString(_keyVerifier) ?? '';
  await prefs.remove(_keyVerifier);
  if (!kept.startsWith(_prefix(connect))) return null;
  return (code: params['code'] ?? '', state: params['state'] ?? '', verifier: kept.substring(_prefix(connect).length));
}
