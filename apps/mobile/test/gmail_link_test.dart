import 'dart:convert';

import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/gmail_link.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Connecting Gmail: out to the browser, and back through a budgetplanner://gmail link.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('budget_planner/links');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late List<http.Request> sent;
  late List<MethodCall> calls;
  late ApiService api;
  String? link;
  var status = 200;

  setUp(() {
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 't'});
    sent = [];
    calls = [];
    link = null;
    status = 200;
    api = ApiService()..updateBaseUrl('https://api.test');
    api.client = MockClient((r) async {
      sent.add(r);
      return http.Response(
        jsonEncode(
          status == 200
              ? {'status': 'success', 'data': {'url': 'https://accounts.google.com/x'}}
              : {'status': 'error', 'error': {'message': 'This Gmail sign-in has expired. Connect again.'}},
        ),
        status,
      );
    });
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return call.method == 'takeGmailReturn' ? link : true;
    });
  });
  tearDown(() => messenger.setMockMethodCallHandler(channel, null));

  test('opens the page the server names', () async {
    expect(await connectGmail(api), isTrue);
    expect(jsonDecode(sent.single.body), {'from': 'app'});
    expect(calls.single.arguments, 'https://accounts.google.com/x');
  });

  test('does nothing on an ordinary opening', () async {
    expect(await finishGmail(api), isNull);
    expect(sent, isEmpty);
  });

  test('hands the code back with this login, and tells open screens', () async {
    link = 'budgetplanner://gmail?code=4%2F0Ab&state=s.t.u';
    final before = gmailChanged.value;
    expect(await finishGmail(api), 'Gmail connected');
    expect(sent.single.url.path, '/api/v1/gmail/finish');
    expect(jsonDecode(sent.single.body), {'code': '4/0Ab', 'state': 's.t.u'});
    expect(gmailChanged.value, before + 1);
  });

  test('says why when the server refuses', () async {
    link = 'budgetplanner://gmail?code=&state=old';
    status = 400;
    expect(await finishGmail(api), contains('Connect again'));
  });
}
