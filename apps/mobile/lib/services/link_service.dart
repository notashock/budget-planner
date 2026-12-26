import 'package:flutter/services.dart';

const _channel = MethodChannel('budget_planner/links');

/// Opens [url] in its app or the browser (MainActivity.kt); false when nothing could.
Future<bool> openLink(String url) async {
  try {
    return await _channel.invokeMethod<bool>('open', url) ?? false;
  } on PlatformException {
    return false;
  } on MissingPluginException {
    return false;
  }
}
