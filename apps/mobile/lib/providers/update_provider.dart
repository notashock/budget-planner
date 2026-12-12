import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../services/app_update_service.dart';

enum UpdateStatus { idle, checking, upToDate, available, downloading, installing, failed }

/// App updates from GitHub releases: a manual check in the You sheet, and,
/// with "Update automatically" on, a quiet check on launch and on return to
/// the app (at most every few hours) that downloads a newer build and opens
/// Android's installer by itself.
class UpdateProvider extends ChangeNotifier {
  UpdateProvider({AppUpdateService? service}) : _service = service ?? AppUpdateService();

  static const _keyAuto = 'budget_auto_update';
  static const _keyTests = 'budget_update_include_tests';
  static const _keyLastCheck = 'budget_update_last_check';
  static const autoInterval = Duration(hours: 6);

  final AppUpdateService _service;

  bool get isSupported => AppUpdateService.isSupported;
  InstalledApp? installed;
  bool autoUpdate = false;

  /// Defaults to on when this install is itself a test build (every build so
  /// far is one), so the check finds something to compare with.
  bool includeTests = false;

  UpdateStatus status = UpdateStatus.idle;
  AppRelease? available;
  double progress = 0;
  String? error;

  bool get busy => status == UpdateStatus.checking || status == UpdateStatus.downloading || status == UpdateStatus.installing;

  Future<void> init() async {
    if (!isSupported) return;
    try {
      installed = await _service.installed();
    } catch (_) {
      return;
    }
    final prefs = await SharedPreferences.getInstance();
    autoUpdate = prefs.getBool(_keyAuto) ?? false;
    includeTests = prefs.getBool(_keyTests) ?? (installed?.isTestBuild ?? false);
    notifyListeners();
  }

  Future<void> setAutoUpdate(bool on) async {
    autoUpdate = on;
    notifyListeners();
    (await SharedPreferences.getInstance()).setBool(_keyAuto, on);
  }

  Future<void> setIncludeTests(bool on) async {
    includeTests = on;
    available = null;
    status = UpdateStatus.idle;
    notifyListeners();
    (await SharedPreferences.getInstance()).setBool(_keyTests, on);
  }

  Future<bool> canInstall() => _service.canInstall();
  Future<void> openInstallSettings() => _service.openInstallSettings();

  /// Looks for a newer build. Returns it, or null when up to date or failed.
  Future<AppRelease?> check() async {
    final app = installed;
    if (app == null || busy) return null;
    status = UpdateStatus.checking;
    error = null;
    notifyListeners();
    try {
      available = await _service.latest(currentBuild: app.build, includeTests: includeTests);
      status = available == null ? UpdateStatus.upToDate : UpdateStatus.available;
      (await SharedPreferences.getInstance()).setInt(_keyLastCheck, DateTime.now().millisecondsSinceEpoch);
    } catch (e) {
      _fail("Couldn't check for updates", e);
    }
    notifyListeners();
    return available;
  }

  /// Downloads [available], checks it and opens the installer.
  Future<void> downloadAndInstall() async {
    final app = installed, release = available;
    if (app == null || release == null || busy) return;
    status = UpdateStatus.downloading;
    progress = 0;
    error = null;
    notifyListeners();
    try {
      final path = await _service.download(release, app.cacheDir, (p) {
        // Repaint in whole percents, not on every network chunk.
        if ((p * 100).floor() != (progress * 100).floor()) {
          progress = p;
          notifyListeners();
        }
      });
      status = UpdateStatus.installing;
      notifyListeners();
      await _service.install(path);
      // Android takes it from here: its confirm screen, or a quiet install
      // that closes this app.
    } catch (e) {
      _fail("Couldn't install the update", e);
      notifyListeners();
    }
  }

  /// On launch and on return to the app: with auto update on, and the last
  /// check over [autoInterval] ago, check and install a newer build.
  Future<void> autoCheck() async {
    if (!isSupported || !autoUpdate || busy || installed == null) return;
    final prefs = await SharedPreferences.getInstance();
    final last = DateTime.fromMillisecondsSinceEpoch(prefs.getInt(_keyLastCheck) ?? 0);
    if (DateTime.now().difference(last) < autoInterval) return;
    if (await check() != null) await downloadAndInstall();
  }

  void _fail(String what, Object e) {
    status = UpdateStatus.failed;
    final detail = e is PlatformException ? (e.message ?? e.code) : '$e'.replaceFirst('Exception: ', '');
    error = detail.isEmpty ? what : '$what: $detail';
  }
}
