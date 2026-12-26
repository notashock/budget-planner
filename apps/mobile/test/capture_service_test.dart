import 'dart:convert';

import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/providers/user_scope.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/capture_service.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// SMS capture from Flutter's side: the native code is driven only through
/// the `budget_planner/capture` channel (android/.../capture/CaptureChannel.kt).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('budget_planner/capture');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  final capture = CaptureService.instance;
  late ApiService api;
  late List<MethodCall> calls;
  late List<http.Request> sent;
  late Map<String, dynamic> nativeStatus;

  setUp(() {
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 'login-token'});
    CaptureService.debugSupported = true;
    calls = [];
    sent = [];
    nativeStatus = {
      'smsAvailable': true,
      'smsPermission': true,
      'notificationPermission': true,
      'enabled': true,
      'hasToken': true,
      'tokenRejected': false,
      'owner': 'u1',
      'waiting': 2,
    };
    api = ApiService();
    api.updateBaseUrl('https://api.test');
    api.client = MockClient((request) async {
      sent.add(request);
      final path = request.url.path;
      final data = switch (path) {
        '/api/v1/capture/tokens' => {'id': 'tok1', 'token': 'capture-jwt'},
        '/api/v1/capture/templates' => {'version': 'v2', 'banks': []},
        _ => <String, dynamic>{},
      };
      return http.Response(jsonEncode({'status': 'success', 'data': data}), 200);
    });
    capture.api = api;
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return switch (call.method) {
        'status' => jsonEncode(nativeStatus),
        'discover' => jsonEncode([
            {
              'code': 'HDFC',
              'name': 'HDFC Bank',
              'type': 'bank',
              'known': true,
              'senders': ['HDFCBK'],
              'accounts': [
                {'last4': '1234', 'instrument': 'account'},
                {'last4': '5678', 'instrument': 'card'},
              ],
              'debits': 30,
              'credits': 8,
              'latest': 1765000000000,
            },
            {
              'code': 'ABC-BNK',
              'name': 'ABC-BNK',
              'type': 'unknown',
              'known': false,
              'senders': ['ABCBNK'],
              'accounts': [],
              'debits': 2,
              'credits': 0,
              'latest': 1765000000000,
            },
          ]),
        'catchUp' => 0,
        _ => null,
      };
    });
  });

  tearDown(() {
    CaptureService.debugSupported = null;
    messenger.setMockMethodCallHandler(channel, null);
  });

  test('reads the native status', () async {
    final s = await capture.status();
    expect(s.smsAvailable, isTrue);
    expect(s.waiting, 2);
    expect(s.isRunningFor('u1'), isTrue);
    expect(s.isRunningFor('someone-else'), isFalse);
  });

  test('turning on issues a capture token and hands it to the phone', () async {
    await capture.enable(userId: 'u1', quickCategories: ['Food', 'Fuel'], knownCategories: ['Food', 'Fuel', 'Rent']);
    final tokenReq = sent.firstWhere((r) => r.url.path == '/api/v1/capture/tokens');
    expect(tokenReq.method, 'POST');
    expect(tokenReq.headers['Authorization'], 'Bearer login-token');
    final configure = calls.firstWhere((c) => c.method == 'configure');
    expect(configure.arguments, containsPair('token', 'capture-jwt'));
    expect(configure.arguments, containsPair('owner', 'u1'));
    expect(configure.arguments, containsPair('baseUrl', 'https://api.test'));
    expect(configure.arguments, containsPair('quickCategories', ['Food', 'Fuel']));
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('bp.capture.tokenId'), 'tok1');
  });

  test('turning off revokes the token and wipes the phone', () async {
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 'login-token', 'bp.capture.tokenId': 'tok1'});
    await capture.disable();
    expect(sent.single.method, 'DELETE');
    expect(sent.single.url.path, '/api/v1/capture/tokens/tok1');
    expect(calls.map((c) => c.method), contains('wipe'));
  });

  test("another user's capture on this phone is wiped, never used", () async {
    await capture.syncOnOpen(userId: 'u2', quickCategories: const [], knownCategories: const []);
    expect(calls.map((c) => c.method), contains('wipe'));
    expect(calls.where((c) => c.method == 'configure'), isEmpty);
  });

  test('discovery results become tracked and ignored banks on the phone and the server', () async {
    final found = await capture.discover();
    expect(found, hasLength(2));
    expect(found.first.accounts.map((a) => a.last4), ['1234', '5678']);
    expect(found.first.count, 38);
    await capture.saveBanks({found[0]: true, found[1]: false});

    final setBanks = calls.firstWhere((c) => c.method == 'setBanks');
    final rows = (setBanks.arguments as Map)['banks'] as List;
    expect(rows.map((r) => (r as Map)['status']), ['tracked', 'ignored']);

    final put = sent.single;
    expect('${put.method} ${put.url.path}', 'PUT /api/v1/capture/banks');
    final body = jsonDecode(put.body) as Map;
    expect(body['banks'], [
      {'bankCode': 'HDFC', 'senderHeaders': ['HDFCBK'], 'status': 'tracked'},
      // Server bank codes are letters, digits and _ only.
      {'bankCode': 'ABC_BNK', 'senderHeaders': ['ABCBNK'], 'status': 'ignored'},
    ]);
  });

  test('off the phone, capture does nothing', () async {
    CaptureService.debugSupported = false;
    expect((await capture.status()).smsAvailable, isFalse);
    expect(await capture.localQueue('u1'), isEmpty);
    await capture.disable();
    expect(calls, isEmpty);
    expect(sent, isEmpty);
  });

  group('when the signed-in user goes away', () {
    late _FakeAuth auth;
    late void Function() stop;
    Iterable<String> methods() => calls.map((c) => c.method);
    Future<void> open(String userId) =>
        capture.syncOnOpen(userId: userId, quickCategories: const [], knownCategories: const []);

    setUp(() async {
      SharedPreferences.setMockInitialValues({StorageService.keyToken: 'login-token', 'bp.capture.tokenId': 'old'});
      auth = _FakeAuth()..signInAs('u1');
      stop = bindUserScope(auth, BudgetProvider());
    });
    tearDown(() => stop());

    test('an ended login keeps the capture, and the same user gets a new token', () async {
      auth.end();
      await pumpEventQueue();
      expect(methods(), isNot(contains('wipe')));

      auth.signInAs('u1');
      await open('u1');
      expect(methods(), isNot(contains('wipe')));
      // Also when the phone has not found out yet that the old token was refused
      final given = calls.where((c) => c.method == 'configure' && (c.arguments as Map)['token'] != null);
      expect(given.single.arguments, containsPair('token', 'capture-jwt'));
      expect(await capture.tokenId(), 'tok1');

      calls.clear();
      await open('u1');
      expect(calls.where((c) => (c.arguments as Map?)?['token'] != null), isEmpty, reason: 'one renewal is enough');
    });

    test('a renewal that fails is tried again on the next open', () async {
      auth.end();
      await pumpEventQueue();
      final good = MockClient((_) async =>
          http.Response(jsonEncode({'status': 'success', 'data': {'id': 'tok2', 'token': 'new-jwt'}}), 200));
      api
        ..retryDelay = Duration.zero
        ..client = MockClient((_) async => http.Response('{}', 500));
      await open('u1');
      expect(await capture.tokenId(), 'old');
      api.client = good;
      await open('u1');
      expect(await capture.tokenId(), 'tok2');
    });

    test("then another user signing in never sees the last one's SMS, and they are wiped", () async {
      auth.end();
      await pumpEventQueue();
      auth.signInAs('u2');
      expect(await capture.localQueue('u2'), isEmpty);
      expect(methods(), isNot(contains('queue')));
      await open('u2');
      expect(methods(), contains('wipe'));
      expect(calls.where((c) => c.method == 'configure'), isEmpty);
      expect(await capture.tokenId(), isNull);
      expect(sent, isEmpty);
    });

    test('a sign-out wipes and leaves nothing to renew', () async {
      await capture.disable();
      auth.end();
      await pumpEventQueue();
      expect(methods(), contains('wipe'));
      expect((await SharedPreferences.getInstance()).getKeys(), isNot(contains('bp.capture.renew')));
    });
  });
}

class _FakeAuth extends AuthProvider {
  Map<String, dynamic>? _who;
  @override
  bool get isAuthenticated => _who != null;
  @override
  Map<String, dynamic>? get user => _who;
  void signInAs(String id) {
    _who = {'id': id, 'email': '$id@example.com'};
    notifyListeners();
  }

  void end() {
    _who = null;
    notifyListeners();
  }
}
