import 'dart:convert';

import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/screens/settings_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_device_auth.dart';
import 'helpers/fake_font_http.dart';

/// "Sign out everywhere" asks first, and signs this phone out only once the server
/// has cancelled the logins.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  late List<String> requests;
  late AuthProvider auth;
  var serverStatus = 200;

  Future<void> openSettings(WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    requests = [];
    ApiService()
      ..updateBaseUrl('http://api.test')
      ..client = MockClient((req) async {
        requests.add('${req.method} ${req.url.path}');
        if (req.url.path == '/api/auth/login') {
          return http.Response(jsonEncode({'user': {'id': 'u1', 'email': 'a@example.com'}, 'token': 't1'}), 200);
        }
        if (req.url.path == '/api/auth/logout-everywhere' && serverStatus != 200) {
          return http.Response(jsonEncode({'error': 'Could not sign out everywhere. Please try again.'}), serverStatus);
        }
        return http.Response(jsonEncode({'message': 'ok'}), 200);
      });
    auth = AuthProvider();
    await tester.runAsync(() => auth.login('a@example.com', 'Password123!'));
    expect(auth.isAuthenticated, isTrue);
    await tester.pumpWidget(MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => ThemeProvider()),
        ChangeNotifierProvider(
            create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity())),
        ChangeNotifierProvider.value(value: auth),
      ],
      child: MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(onPressed: () => SettingsScreen.open(context), child: const Text('Open settings')),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('Open settings'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(find.byKey(const ValueKey('settings-signOutEverywhere')), 100,
        scrollable: find.byType(Scrollable).last);
    await tester.ensureVisible(find.byKey(const ValueKey('settings-signOutEverywhere')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('settings-signOutEverywhere')));
    await tester.pumpAndSettle();
    expect(find.text('Sign out everywhere?'), findsOneWidget);
  }

  Future<void> confirm(WidgetTester tester) async {
    await tester.tap(find.widgetWithText(FilledButton, 'Sign out everywhere'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
  }

  testWidgets('cancels every login, then signs this phone out', (tester) async {
    serverStatus = 200;
    await openSettings(tester);
    await confirm(tester);
    expect(requests, contains('POST /api/auth/logout-everywhere'));
    expect(auth.isAuthenticated, isFalse);
    expect(find.byType(SettingsScreen), findsNothing, reason: 'nothing is left over the sign-in screen');
  });

  testWidgets('says so and stays signed in when the server could not do it', (tester) async {
    serverStatus = 500;
    await openSettings(tester);
    await confirm(tester);
    expect(auth.isAuthenticated, isTrue);
    expect(find.text('Could not sign out everywhere. Please try again.'), findsOneWidget);
  });

  testWidgets('Cancel does nothing', (tester) async {
    serverStatus = 200;
    await openSettings(tester);
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(requests, isNot(contains('POST /api/auth/logout-everywhere')));
    expect(auth.isAuthenticated, isTrue);
  });
}
