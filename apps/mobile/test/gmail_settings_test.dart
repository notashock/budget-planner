import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/screens/settings_screen.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_device_auth.dart';
import 'helpers/real_fonts.dart';

/// Settings > Bank emails: off, on and refused by Google.
void main() {
  const channel = MethodChannel('budget_planner/links');
  final row = find.byKey(const ValueKey('settings-gmail'));
  late Map<String, dynamic> status;
  late List<String> sent;
  late List<MethodCall> calls;

  Future<void> open(WidgetTester tester) async {
    tester.view.devicePixelRatio = 2;
    tester.view.physicalSize = const Size(786, 1700);
    addTearDown(tester.view.reset);
    await tester.runAsync(loadAppFonts);
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 't'});
    sent = [];
    calls = [];
    final api = ApiService()..updateBaseUrl('https://api.test');
    api.client = MockClient((r) async {
      sent.add('${r.method} ${r.url.path}');
      if (r.method == 'DELETE') status = {'available': true, 'connected': false};
      final data = r.url.path.endsWith('/connect') ? {'url': 'https://accounts.google.com/x'} : status;
      return http.Response(jsonEncode({'status': 'success', 'data': data}), 200);
    });
    final messenger = tester.binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider(create: (_) => ThemeProvider()),
          ChangeNotifierProvider(create: (_) => AuthProvider()),
          ChangeNotifierProvider(
            create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity()),
          ),
        ],
        child: MaterialApp(theme: AppTheme.lightTheme, home: const RepaintBoundary(child: SettingsScreen())),
      ),
    );
    await tester.pumpAndSettle();
    final shots = Platform.environment['SHOTS'];
    if (shots != null) {
      await tester.runAsync(() async {
        final box = tester.renderObject<RenderRepaintBoundary>(find.byType(RepaintBoundary).first);
        final image = await box.toImage(pixelRatio: 2);
        final png = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$shots/android-${status['connected'] == true ? 'on' : 'off'}.png').writeAsBytesSync(png!.buffer.asUint8List());
      });
    }
  }

  Finder value(String text) => find.descendant(of: row, matching: find.text(text));

  testWidgets('off: a tap opens Google in the browser', (tester) async {
    status = {'available': true, 'connected': false};
    await open(tester);
    expect(value('Off'), findsOneWidget);
    await tester.tap(row);
    await tester.pumpAndSettle();
    expect(calls.map((c) => c.arguments), contains('https://accounts.google.com/x'));
  });

  testWidgets('on: names the mailbox and turns off', (tester) async {
    status = {'available': true, 'connected': true, 'email': 'me@gmail.com', 'needsReconnect': false};
    await open(tester);
    expect(value('On'), findsOneWidget);
    await tester.tap(row);
    await tester.pumpAndSettle();
    expect(find.text('me@gmail.com'), findsOneWidget);
    expect(find.text('Reconnect'), findsNothing);
    await tester.tap(find.text('Disconnect'));
    await tester.pumpAndSettle();
    expect(sent, contains('DELETE /api/v1/gmail'));
    expect(value('Off'), findsOneWidget);
  });

  testWidgets('refused by Google: says so and connects again', (tester) async {
    status = {'available': true, 'connected': true, 'email': 'me@gmail.com', 'needsReconnect': true};
    await open(tester);
    expect(value('Reconnect'), findsOneWidget);
    await tester.tap(row);
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'Reconnect'));
    await tester.pumpAndSettle();
    expect(sent, contains('POST /api/v1/gmail/connect'));
  });

  testWidgets('not shown on a server without it', (tester) async {
    status = {'available': false, 'connected': false};
    await open(tester);
    expect(row, findsNothing);
  });
}
