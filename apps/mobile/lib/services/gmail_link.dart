import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

import 'api_service.dart';
import 'link_service.dart';

/// Read-only Gmail access for bank emails (ADR 0094). Google's screens run in the browser;
/// the server's page there sends the user back with a budgetplanner://gmail link, which
/// MainActivity keeps until [finishGmail] takes it.
const _channel = MethodChannel('budget_planner/links');

/// Bumped when Gmail is connected or disconnected, so an open screen reads it again.
final gmailChanged = ValueNotifier<int>(0);

/// Opens Google's permission page. Throws [ApiException]; false when no browser opened.
Future<bool> connectGmail([ApiService? api]) async => openLink(await (api ?? ApiService()).connectGmail());

/// Finishes a connection the user just came back from. Null: they didn't come from there.
Future<String?> finishGmail([ApiService? api]) async {
  String? link;
  try {
    link = await _channel.invokeMethod<String>('takeGmailReturn');
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null;
  }
  final params = link == null ? null : Uri.tryParse(link)?.queryParameters;
  if (params == null) return null;
  try {
    await (api ?? ApiService()).finishGmail(code: params['code'] ?? '', state: params['state'] ?? '');
    return 'Gmail connected';
  } on ApiException catch (e) {
    return e.message;
  } finally {
    gmailChanged.value++;
  }
}
