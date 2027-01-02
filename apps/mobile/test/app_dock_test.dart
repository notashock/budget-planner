import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/app_dock.dart';
import 'package:budget_mobile/widgets/glass.dart';
import 'package:budget_mobile/widgets/you_sheet.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_device_auth.dart';

Future<ValueNotifier<int>> _pumpDock(WidgetTester tester) async {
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
  return tab;
}

void main() {
  // The profile bubble's width used to spring below 0 while it tucked away,
  // which flashed a red error over the dock in debug builds.
  testWidgets('leaving Plan never gives the profile bubble a negative width', (tester) async {
    final tab = await _pumpDock(tester);

    // Every tab out of Plan and back, frame by frame through the animation.
    for (final to in [1, 0, 2, 0, 3, 0, 4]) {
      tab.value = to;
      await tester.pump();
      for (var frame = 0; frame < 40; frame++) {
        await tester.pump(const Duration(milliseconds: 16));
        expect(tester.takeException(), isNull, reason: 'going to tab $to, frame $frame');
      }
    }
  });

  testWidgets("nothing clips the profile bubble's round shadow into a square", (tester) async {
    await _pumpDock(tester);
    await tester.pumpAndSettle();
    final bubble = find.ancestor(of: find.byType(ProfileButton), matching: find.byType(Glass));
    expect(bubble, findsOneWidget);
    expect(
      find.ancestor(of: bubble, matching: find.descendant(of: find.byType(AppDock), matching: find.byType(ClipRect))),
      findsNothing,
    );
  });

  testWidgets('a swipe along the dock opens the tab it is let go on, a short one the next', (tester) async {
    final tab = await _pumpDock(tester);
    final dock = find.byKey(const ValueKey('dock-tab-Plan'));
    final slot = tester.getSize(dock).width;

    final finger = await tester.startGesture(tester.getCenter(dock));
    for (var i = 0; i < 8; i++) {
      await finger.moveBy(Offset(slot * 2.2 / 8, 0));
      await tester.pump(const Duration(milliseconds: 60));
    }
    expect(tab.value, 0, reason: 'nothing opens before the finger lifts');
    await tester.pump(const Duration(milliseconds: 300));
    await finger.up();
    await tester.pumpAndSettle();
    expect(tab.value, 2);

    await tester.fling(find.byKey(const ValueKey('dock-tab-Detected')), Offset(-slot * 0.5, 0), 900);
    await tester.pumpAndSettle();
    expect(tab.value, 1);

    await tester.drag(find.byKey(const ValueKey('dock-tab-Detected')), const Offset(-900, 0));
    await tester.pumpAndSettle();
    expect(tab.value, 0, reason: 'it stops at the first tab');
  });
}
