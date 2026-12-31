import 'dart:convert';

import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/screens/account_security_screen.dart';
import 'package:budget_mobile/screens/auth_screen.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_font_http.dart';

/// Continue with Google: out to the browser with the hash of a secret, and back through a
/// budgetplanner://signin link that only works with the secret itself.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();
  const channel = MethodChannel('budget_planner/links');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  late List<(String, Map<String, dynamic>)> sent;
  late Map<String, (int, Map<String, dynamic>)> answers;
  late List<String> opened;
  late AuthProvider auth;
  String? link;

  Map<String, dynamic> user({String? google, bool password = true}) => {
        'id': 'u1',
        'email': 'a@gmail.com',
        'hasPassword': password,
        'google': {'available': true, 'email': google},
      };

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent = [];
    opened = [];
    link = null;
    answers = {
      'google': (200, {'available': true}),
      'google/start': (200, {'url': 'https://accounts.google.com/x'}),
      'google/connect': (200, {'url': 'https://accounts.google.com/y'}),
    };
    ApiService()
      ..updateBaseUrl('http://api.test')
      ..client = MockClient((req) async {
        final path = req.url.path.replaceFirst('/api/auth/', '');
        sent.add((path, req.body.isEmpty ? {} : jsonDecode(req.body) as Map<String, dynamic>));
        final (status, body) = answers[path] ?? (200, <String, dynamic>{'message': 'ok'});
        return http.Response(jsonEncode(body), status);
      });
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'open') opened.add(call.arguments as String);
      if (call.method != 'takeSignInReturn') return true;
      final taken = link;
      link = null;
      return taken;
    });
    auth = AuthProvider();
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  Map<String, dynamic> bodyOf(String path) => sent.lastWhere((s) => s.$1 == path).$2;
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 4; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pump(const Duration(milliseconds: 50));
    }
  }

  Future<void> show(WidgetTester tester, Widget screen) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 700);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(value: auth, child: MaterialApp(home: screen)));
    await settle(tester);
  }

  Future<void> comeBack(WidgetTester tester) async {
    link = 'budgetplanner://signin?code=4%2F0Ab&state=s.t.u';
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await settle(tester);
  }

  testWidgets('signs in after coming back from the browser', (tester) async {
    await tester.runAsync(auth.init);
    await show(tester, const AuthScreen());
    expect(find.byKey(const ValueKey('auth-email')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('auth-google')));
    await settle(tester);
    expect(opened, ['https://accounts.google.com/x']);
    expect(auth.isAuthenticated, isFalse);

    answers['google/finish'] = (200, {'user': user(google: 'a@gmail.com', password: false), 'token': 't1'});
    await comeBack(tester);
    final (start, finish) = (bodyOf('google/start'), bodyOf('google/finish'));
    expect((finish['code'], finish['state']), ('4/0Ab', 's.t.u'));
    final hash = base64Url.encode(sha256.convert(ascii.encode('${finish['verifier']}')).bytes).replaceAll('=', '');
    expect(start, {'from': 'app', 'challenge': hash});
    expect(auth.isAuthenticated, isTrue);
    expect(auth.hasPassword, isFalse);
    expect(await tester.runAsync(StorageService.getToken), 't1');
  });

  testWidgets('asks for the password of an account that was never confirmed', (tester) async {
    await tester.runAsync(auth.init);
    await show(tester, const AuthScreen());
    await tester.tap(find.byKey(const ValueKey('auth-google')));
    await settle(tester);
    answers['google/finish'] = (200, {'needsPassword': true, 'email': 'a@gmail.com', 'ticket': 'k'});
    await comeBack(tester);
    expect(find.text('Connect Google'), findsOneWidget);
    expect(find.text('a@gmail.com'), findsOneWidget);
    expect(find.byKey(const ValueKey('auth-email')), findsNothing);

    answers['google/link'] = (400, {'error': 'That password is wrong'});
    await tester.enterText(find.byKey(const ValueKey('auth-password')), 'Password123!');
    await tester.tap(find.byKey(const ValueKey('auth-submit')));
    await settle(tester);
    expect(find.text('That password is wrong'), findsOneWidget);
    answers['google/link'] = (200, {'user': user(google: 'a@gmail.com'), 'token': 't2'});
    await tester.tap(find.byKey(const ValueKey('auth-submit')));
    await settle(tester);
    expect(bodyOf('google/link'), {'ticket': 'k', 'password': 'Password123!'});
    expect(auth.isAuthenticated, isTrue);
  });

  testWidgets('no button when the server does not offer it; a link nobody asked for is dropped', (tester) async {
    answers['google'] = (200, {'available': false});
    await tester.runAsync(auth.init);
    await show(tester, const AuthScreen());
    expect(find.byKey(const ValueKey('auth-google')), findsNothing);
    await comeBack(tester);
    expect(sent.where((s) => s.$1 == 'google/finish'), isEmpty);
  });

  testWidgets('connects to the signed-in account, and disconnects', (tester) async {
    await tester.runAsync(() async {
      answers['login'] = (200, {'user': user(), 'token': 't'});
      await auth.login('a@gmail.com', 'x');
      expect(auth.canConnectGoogle, isTrue);
      expect(await auth.finishConnectingGoogle(), isNull);
      await auth.startConnectingGoogle();
      link = 'budgetplanner://signin?code=c&state=s';
      answers['google/finish'] = (200, {'user': user(google: 'a@gmail.com'), 'connected': true});
      expect(await auth.finishConnectingGoogle(), isTrue);
      expect(auth.googleEmail, 'a@gmail.com');
      answers['google'] = (200, {'user': user()});
      await auth.disconnectGoogle();
      expect(auth.googleEmail, isNull);

      // Another address: the password first
      await auth.startConnectingGoogle();
      link = 'budgetplanner://signin?code=c&state=s';
      answers['google/finish'] = (200, {'needsPassword': true, 'email': 'a@gmail.com', 'ticket': 'k'});
      expect(await auth.finishConnectingGoogle(), isFalse);
      answers['google/link'] = (200, {'user': user(google: 'b@gmail.com'), 'token': 't'});
      await auth.linkGoogle('pw');
      expect((auth.googleEmail, auth.googleAsk), ('b@gmail.com', null));
    });
  });

  testWidgets('sets a first password with an emailed code', (tester) async {
    await tester.runAsync(() async {
      answers['login'] = (200, {'user': user(google: 'a@gmail.com', password: false), 'token': 't'});
      await auth.login('a@gmail.com', 'x');
    });
    answers['password/forgot'] = (202, {'codeSent': true});
    answers['password/change'] = (200, {'user': user(google: 'a@gmail.com'), 'token': 't2'});
    await show(tester, const AccountSecurityScreen(AccountChange.password));
    expect(find.byKey(const ValueKey('account-password')), findsNothing);
    await tester.tap(find.byKey(const ValueKey('account-submit')));
    await settle(tester);
    await tester.enterText(find.byKey(const ValueKey('account-code')), '123456');
    await tester.enterText(find.byKey(const ValueKey('account-new-password')), 'Password123!');
    await tester.tap(find.byKey(const ValueKey('account-submit')));
    await settle(tester);
    expect(bodyOf('password/forgot'), {'email': 'a@gmail.com'});
    expect(bodyOf('password/change'), containsPair('code', '123456'));
    expect(auth.hasPassword, isTrue);
  });
}
