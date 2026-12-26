import 'dart:convert';

import 'package:budget_mobile/main.dart';
import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/screens/account_security_screen.dart';
import 'package:budget_mobile/screens/auth_screen.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_device_auth.dart';
import 'helpers/fake_font_http.dart';

/// Sign-up and password reset confirm an emailed code; the password and email can
/// be changed while signed in.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  late List<(String, Map<String, dynamic>)> sent;
  late Map<String, (int, Map<String, dynamic>)> answers;
  late AuthProvider auth;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent = [];
    answers = {};
    ApiService()
      ..updateBaseUrl('http://api.test')
      ..client = MockClient((req) async {
        await Future<void>.delayed(const Duration(milliseconds: 20)); // so a frame is drawn while it runs
        final path = req.url.path.replaceFirst('/api/auth/', '');
        sent.add((path, jsonDecode(req.body) as Map<String, dynamic>));
        final (status, body) = answers[path] ?? (200, <String, dynamic>{'message': 'ok'});
        return http.Response(jsonEncode(body), status);
      });
    auth = AuthProvider();
  });

  Map<String, dynamic> user(String email, {String? token, bool verified = true}) =>
      {'user': {'id': 'u1', 'email': email, 'emailVerified': verified}, 'token': ?token};

  Future<void> show(WidgetTester tester, Widget screen) async {
    // The narrowest phone: long labels must fit
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 700);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: auth,
      child: MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => screen)),
              child: const Text('Open'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('Open'));
    await tester.pumpAndSettle();
  }

  Future<void> type(WidgetTester tester, String key, String text) => tester.enterText(find.byKey(ValueKey(key)), text);

  Future<void> tap(WidgetTester tester, String key) async {
    await tester.tap(find.byKey(ValueKey(key)));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 30));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
  }

  testWidgets('sign-up signs in only after the emailed code', (tester) async {
    await tester.runAsync(auth.init);
    answers['register'] = (202, {'codeSent': true});
    answers['register/confirm'] = (201, user('a@example.com', token: 't1'));
    await show(tester, const AuthScreen());
    await tap(tester, 'ob-seg-register');
    await type(tester, 'auth-email', 'A@example.com ');
    await type(tester, 'auth-password', 'Password123!');
    await tap(tester, 'auth-submit');
    expect(auth.isAuthenticated, isFalse);
    expect(find.text('Code sent to A@example.com'), findsOneWidget);
    expect(sent.last.$2['emailCode'], isTrue);

    await type(tester, 'auth-code', '12 34567');
    await tap(tester, 'auth-submit');
    expect(sent.last.$1, 'register/confirm');
    expect(sent.last.$2, {'email': 'a@example.com', 'password': 'Password123!', 'code': '123456'});
    expect(auth.isAuthenticated, isTrue);
    expect(await tester.runAsync(StorageService.getToken), 't1');
  });

  testWidgets('sign-up works as before on a server that sends no codes', (tester) async {
    answers['register'] = (201, user('a@example.com', token: 't1', verified: false));
    expect(await tester.runAsync(() => auth.register('a@example.com', 'Password123!')), isTrue);
    expect(auth.isAuthenticated, isTrue);
  });

  testWidgets('a forgotten password is reset with a code; a wrong one is shown', (tester) async {
    await tester.runAsync(auth.init);
    answers['password/forgot'] = (202, {'codeSent': true});
    answers['password/reset'] = (400, {'error': 'That code is wrong or has expired'});
    await show(tester, const AuthScreen());
    await type(tester, 'auth-email', 'a@example.com');
    await tap(tester, 'auth-forgot');
    expect(find.byKey(const ValueKey('auth-password')), findsNothing);
    await tap(tester, 'auth-submit');
    await type(tester, 'auth-code', '123456');
    await type(tester, 'auth-password', 'NewPassword1!');
    await tap(tester, 'auth-submit');
    expect(find.textContaining('That code is wrong'), findsOneWidget);
    expect(auth.isAuthenticated, isFalse);

    await tap(tester, 'auth-resend');
    expect(sent.last.$1, 'password/forgot');
    await tap(tester, 'auth-back');
    expect(find.textContaining('That code is wrong'), findsNothing);
    expect(find.byKey(const ValueKey('ob-seg-login')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  Future<void> signIn(WidgetTester tester) async {
    answers['login'] = (200, user('old@example.com', token: 't1', verified: false));
    await tester.runAsync(() => auth.login('old@example.com', 'Password123!'));
  }

  testWidgets('changing the password keeps this phone signed in with its new login', (tester) async {
    SharedPreferences.setMockInitialValues({'bp.capture.tokenId': 'c1'});
    await signIn(tester);
    answers['password/change'] = (400, {'error': 'Your current password is wrong'});
    await show(tester, const AccountSecurityScreen(AccountChange.password));
    await type(tester, 'account-password', 'wrong');
    await type(tester, 'account-new-password', 'NewPassword1!');
    await tap(tester, 'account-submit');
    expect(find.text('Your current password is wrong'), findsOneWidget);
    expect(auth.isAuthenticated, isTrue);
    expect(await tester.runAsync(StorageService.getToken), 't1');

    answers['password/change'] = (200, user('old@example.com', token: 't2'));
    await type(tester, 'account-password', 'Password123!');
    await tap(tester, 'account-submit');
    expect(find.text('Password changed'), findsOneWidget);
    expect(find.byType(AccountSecurityScreen), findsNothing);
    expect(await tester.runAsync(StorageService.getToken), 't2');
    // Named, so the server leaves this phone's SMS capture on
    expect(sent.last.$2['captureTokenId'], 'c1');
  });

  testWidgets('the email changes only once the code is entered', (tester) async {
    await signIn(tester);
    answers['email/change'] = (202, {'codeSent': true});
    answers['email/confirm'] = (200, user('new@example.com'));
    await show(tester, const AccountSecurityScreen(AccountChange.email));
    await type(tester, 'account-email', 'new@example.com');
    await type(tester, 'account-password', 'Password123!');
    await tap(tester, 'account-submit');
    expect(find.text('Code sent to new@example.com'), findsOneWidget);
    expect(auth.user!['email'], 'old@example.com');
    await type(tester, 'account-code', '123456');
    await tap(tester, 'account-submit');
    expect(auth.user!['email'], 'new@example.com');
    expect((await tester.runAsync(StorageService.getUser))!['email'], 'new@example.com');
    expect(await tester.runAsync(StorageService.getToken), 't1');
  });

  testWidgets('confirming asks for the code at the address the account has', (tester) async {
    await signIn(tester);
    answers['email/change'] = (202, {'codeSent': true});
    await show(tester, const AccountSecurityScreen(AccountChange.confirmEmail));
    await type(tester, 'account-password', 'Password123!');
    await tap(tester, 'account-submit');
    expect(sent.last.$2, {'newEmail': 'old@example.com', 'password': 'Password123!'});
  });

  group('in the real app, the form stays while a request runs', () {
    Future<void> boot(WidgetTester tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = const Size(393, 850);
      addTearDown(tester.view.reset);
      await tester.runAsync(auth.init);
      await tester.pumpWidget(MultiProvider(
        providers: [
          ChangeNotifierProvider(create: (_) => ThemeProvider()),
          ChangeNotifierProvider.value(value: auth),
          ChangeNotifierProvider(
              create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity())),
          ChangeNotifierProvider(create: (_) => BudgetProvider()),
        ],
        child: const BudgetMobileApp(),
      ));
      await tester.pumpAndSettle();
    }

    String typed(WidgetTester tester, String key) => tester
        .widget<EditableText>(find.descendant(of: find.byKey(ValueKey(key)), matching: find.byType(EditableText)))
        .controller
        .text;

    testWidgets('forgot password: the code step opens, and a wrong code keeps the text', (tester) async {
      answers['password/forgot'] = (202, {'codeSent': true});
      answers['password/reset'] = (400, {'error': 'That code is wrong or has expired'});
      await boot(tester);
      await type(tester, 'auth-email', 'a@example.com');
      await tap(tester, 'auth-forgot');
      await tap(tester, 'auth-submit');
      await type(tester, 'auth-code', '123456');
      await type(tester, 'auth-password', 'NewPassword1!');
      await tap(tester, 'auth-submit');
      expect(find.textContaining('That code is wrong'), findsOneWidget);
      expect(typed(tester, 'auth-code'), '123456');
      expect(typed(tester, 'auth-password'), 'NewPassword1!');
    });

    testWidgets('sign-up: the code step opens, and a wrong code keeps the text', (tester) async {
      answers['register'] = (202, {'codeSent': true});
      answers['register/confirm'] = (400, {'error': 'That code is wrong or has expired'});
      await boot(tester);
      await tap(tester, 'ob-seg-register');
      await type(tester, 'auth-email', 'a@example.com');
      await type(tester, 'auth-password', 'Password123!');
      await tap(tester, 'auth-submit');
      await type(tester, 'auth-code', '123456');
      await tap(tester, 'auth-submit');
      expect(typed(tester, 'auth-code'), '123456');
      expect(sent.last.$2['password'], 'Password123!');
    });

    testWidgets('a failed sign-in keeps the email', (tester) async {
      answers['login'] = (401, {'error': 'Invalid email or password'});
      await boot(tester);
      await type(tester, 'auth-email', 'a@example.com');
      await type(tester, 'auth-password', 'wrong');
      await tap(tester, 'auth-submit');
      expect(typed(tester, 'auth-email'), 'a@example.com');
      expect(auth.error, isNotNull);
    });
  });
}
