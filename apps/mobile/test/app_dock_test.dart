import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/app_dock.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_device_auth.dart';

void main() {
  // The profile bubble's width used to spring below 0 while it tucked away,
  // which flashed a red error over the dock in debug builds.
  testWidgets('leaving Plan never gives the profile bubble a negative width', (tester) async {
    final tab = ValueNotifier(0);
    addTearDown(tab.dispose);
    await tester.pumpWidget(MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => BudgetProvider()),
        ChangeNotifierProvider(create: (_) => ThemeProvider()),
        ChangeNotifierProvider(create: (_) => AuthProvider()),
        ChangeNotifierProvider(
          create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity()),
        ),
      ],
      child: MaterialApp(
        theme: AppTheme.lightTheme,
        home: Scaffold(
          body: ValueListenableBuilder(
            valueListenable: tab,
            builder: (_, index, _) => AppDock(index: index, onTab: (i) => tab.value = i),
          ),
        ),
      ),
    ));

    // Every tab out of Plan and back, frame by frame through the animation.
    for (final to in [1, 0, 2, 0, 3]) {
      tab.value = to;
      await tester.pump();
      for (var frame = 0; frame < 40; frame++) {
        await tester.pump(const Duration(milliseconds: 16));
        expect(tester.takeException(), isNull, reason: 'going to tab $to, frame $frame');
      }
    }
  });
}
