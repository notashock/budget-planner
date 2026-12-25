import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/screens/settings_screen.dart';
import 'package:budget_mobile/theme/app_accent.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_device_auth.dart';
import 'helpers/real_fonts.dart';

void main() {
  Future<ThemeProvider> saved(Map<String, Object> prefs) async {
    SharedPreferences.setMockInitialValues(prefs);
    final theme = ThemeProvider();
    await theme.init();
    return theme;
  }

  test('starts black and white, and keeps device colours for whoever had them on', () async {
    expect((await saved({})).accent, AppAccent.mono);
    expect((await saved({'budget_device_colors': true})).accent, AppAccent.device);
    expect((await saved({'budget_device_colors': true, 'budget_accent': 'pink'})).accent, AppAccent.pink);
  });

  testWidgets('Settings shows every accent; a tap picks and remembers one', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(360, 1800);
    addTearDown(tester.view.reset);
    final handle = tester.ensureSemantics();
    await tester.runAsync(loadAppFonts);
    final theme = await saved({});

    await tester.pumpWidget(MultiProvider(
      providers: [
        ChangeNotifierProvider.value(value: theme),
        ChangeNotifierProvider(create: (_) => AuthProvider()),
        ChangeNotifierProvider(
          create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity()),
        ),
      ],
      child: MaterialApp(theme: AppTheme.lightTheme, home: const SettingsScreen()),
    ));
    await tester.pump();
    expect(find.text('Black & white'), findsOneWidget);
    await expectLater(tester, meetsGuideline(androidTapTargetGuideline));

    await tester.tap(find.byKey(const ValueKey('accent-blue')));
    await tester.pump();
    expect(theme.accent, AppAccent.blue);
    expect(find.text('Blue'), findsOneWidget);
    expect((await SharedPreferences.getInstance()).getString('budget_accent'), 'blue');
    handle.dispose();
  });
}
