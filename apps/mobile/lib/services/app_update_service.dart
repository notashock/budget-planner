import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;

/// A published Android build on GitHub releases (the "Release Android APK"
/// workflow attaches `budget-planner-<version>.apk` and its `.sha256`).
class AppRelease {
  const AppRelease({
    required this.tag,
    required this.version,
    required this.build,
    required this.prerelease,
    required this.apkUrl,
    required this.sha256Url,
    required this.apkBytes,
  });

  final String tag;
  final String version;

  /// The Android versionCode, read from the release notes ("(build 57)").
  final int build;
  final bool prerelease;
  final String apkUrl;
  final String sha256Url;
  final int apkBytes;
}

/// This install's version, from Android.
class InstalledApp {
  const InstalledApp({required this.versionName, required this.build, required this.cacheDir});
  final String versionName;
  final int build;
  final String cacheDir;

  bool get isTestBuild => versionName.contains('-');
}

/// The newest release above [currentBuild], or null. Releases without an APK,
/// a checksum or a build number in their notes (the hand-made first ones) are
/// skipped; test builds count only when [includeTests] is set.
AppRelease? pickUpdate(List<dynamic> releases, {required int currentBuild, required bool includeTests}) {
  AppRelease? best;
  for (final r in releases.whereType<Map<String, dynamic>>()) {
    if (r['draft'] == true) continue;
    final pre = r['prerelease'] == true;
    if (pre && !includeTests) continue;
    final build = int.tryParse(RegExp(r'\(build (\d+)\)').firstMatch('${r['body'] ?? ''}')?.group(1) ?? '');
    if (build == null || build <= currentBuild) continue;
    Map<String, dynamic>? apk, sum;
    for (final a in (r['assets'] as List? ?? const []).whereType<Map<String, dynamic>>()) {
      final name = '${a['name']}';
      if (name.endsWith('.apk')) apk = a;
      if (name.endsWith('.apk.sha256')) sum = a;
    }
    if (apk == null || sum == null) continue;
    if (best != null && best.build >= build) continue;
    final tag = '${r['tag_name']}';
    best = AppRelease(
      tag: tag,
      version: tag.startsWith('v') ? tag.substring(1) : tag,
      build: build,
      prerelease: pre,
      apkUrl: '${apk['browser_download_url']}',
      sha256Url: '${sum['browser_download_url']}',
      apkBytes: (apk['size'] as num?)?.toInt() ?? 0,
    );
  }
  return best;
}

/// Finds, downloads, checks and installs app updates. Android only.
class AppUpdateService {
  AppUpdateService({http.Client? client}) : _client = client ?? http.Client();

  static const _channel = MethodChannel('budget_planner/app_update');
  static const _releasesUrl = 'https://api.github.com/repos/notashock/budget-planner/releases?per_page=30';

  final http.Client _client;

  static bool get isSupported => !kIsWeb && Platform.isAndroid;

  Future<InstalledApp> installed() async {
    final m = await _channel.invokeMapMethod<String, dynamic>('info') ?? const {};
    return InstalledApp(
      versionName: '${m['versionName'] ?? ''}',
      build: (m['buildNumber'] as num?)?.toInt() ?? 0,
      cacheDir: '${m['cacheDir'] ?? ''}',
    );
  }

  Future<AppRelease?> latest({required int currentBuild, required bool includeTests}) async {
    final res = await _client.get(Uri.parse(_releasesUrl), headers: const {
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'budget-planner-android',
    }).timeout(const Duration(seconds: 20));
    if (res.statusCode != 200) throw Exception('GitHub answered ${res.statusCode}');
    return pickUpdate(jsonDecode(res.body) as List<dynamic>, currentBuild: currentBuild, includeTests: includeTests);
  }

  /// Downloads the APK to the app's cache, reporting progress 0..1, and
  /// returns its path once its SHA-256 matches the published one.
  Future<String> download(AppRelease release, String cacheDir, void Function(double) onProgress) async {
    final sumRes = await _client.get(Uri.parse(release.sha256Url)).timeout(const Duration(seconds: 20));
    if (sumRes.statusCode != 200) throw Exception("Couldn't get the checksum (${sumRes.statusCode})");
    final expected = sumRes.body.trim().split(RegExp(r'\s+')).first.toLowerCase();
    if (!RegExp(r'^[0-9a-f]{64}$').hasMatch(expected)) throw Exception('The published checksum looks wrong');

    final dir = Directory('$cacheDir/updates');
    if (dir.existsSync()) dir.deleteSync(recursive: true);
    dir.createSync(recursive: true);
    final file = File('${dir.path}/budget-planner-${release.build}.apk');

    final res = await _client.send(http.Request('GET', Uri.parse(release.apkUrl)));
    if (res.statusCode != 200) throw Exception('Download failed (${res.statusCode})');
    final total = res.contentLength ?? release.apkBytes;
    final digest = _DigestSink();
    final hasher = sha256.startChunkedConversion(digest);
    final out = file.openWrite();
    var received = 0;
    try {
      await for (final chunk in res.stream.timeout(const Duration(seconds: 60))) {
        out.add(chunk);
        hasher.add(chunk);
        received += chunk.length;
        if (total > 0) onProgress(received / total);
      }
    } finally {
      await out.close();
      hasher.close();
    }
    if (digest.value.toString() != expected) {
      file.deleteSync();
      throw Exception("The download didn't match its checksum, so it wasn't installed");
    }
    return file.path;
  }

  Future<bool> canInstall() async => await _channel.invokeMethod<bool>('canInstall') ?? false;

  Future<void> openInstallSettings() => _channel.invokeMethod('openInstallSettings');

  /// Hands the APK to Android's installer. Android shows its confirm screen
  /// when it needs one; on success this app is closed and replaced.
  Future<void> install(String path) => _channel.invokeMethod('install', {'path': path});
}

class _DigestSink implements Sink<Digest> {
  late Digest value;
  @override
  void add(Digest data) => value = data;
  @override
  void close() {}
}
