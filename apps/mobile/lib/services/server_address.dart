import 'package:flutter/foundation.dart' show kReleaseMode;

/// Whether the app may send the password and login to [url]. A released app uses https
/// only, because Android's block on plain http doesn't cover Dart's own network code.
/// http stays allowed for this device itself (USB testing).
bool isAllowedServer(String url, {bool release = kReleaseMode}) {
  final uri = Uri.tryParse(url.trim());
  if (uri == null || uri.host.isEmpty) return false;
  if (uri.scheme == 'https') return true;
  if (uri.scheme != 'http') return false;
  return !release || uri.host == '127.0.0.1' || uri.host == 'localhost';
}
