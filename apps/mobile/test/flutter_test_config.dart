import 'dart:async';

import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/theme/app_typography.dart';
import 'package:budget_mobile/widgets/month_menu.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Runs before every test file. Secure storage is a platform plugin, so each
/// test starts with an empty in-memory keychain and no cached token.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  // As in the app: fonts come from the bundle, never the network.
  AppTypography.useBundledFonts();
  setUp(() {
    // The day the fixtures were recorded, so their month is the one in force
    previewClock = () => DateTime(2026, 11, 21);
    FlutterSecureStorage.setMockInitialValues({});
    StorageService.resetTokenCache();
  });
  await testMain();
}
