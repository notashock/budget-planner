import 'package:flutter/material.dart';
import '../services/storage_service.dart';
import '../theme/app_accent.dart';

class ThemeProvider with ChangeNotifier {
  ThemeMode _themeMode = ThemeMode.system;
  AppAccent _accent = AppAccent.mono;

  ThemeMode get themeMode => _themeMode;

  AppAccent get accent => _accent;

  Future<void> setAccent(AppAccent accent) async {
    _accent = accent;
    notifyListeners();
    await StorageService.setAccent(accent.name);
  }

  String get themeModeName {
    switch (_themeMode) {
      case ThemeMode.light:
        return 'light';
      case ThemeMode.dark:
        return 'dark';
      case ThemeMode.system:
        return 'system';
    }
  }

  Future<void> init() async {
    final mode = await StorageService.getThemeMode();
    switch (mode) {
      case 'light':
        _themeMode = ThemeMode.light;
        break;
      case 'dark':
        _themeMode = ThemeMode.dark;
        break;
      default:
        _themeMode = ThemeMode.system;
        break;
    }
    _accent = AppAccent.named(await StorageService.getAccent());
    notifyListeners();
  }

  Future<void> setTheme(ThemeMode mode) async {
    _themeMode = mode;
    await StorageService.setThemeMode(themeModeName);
    notifyListeners();
  }
}
