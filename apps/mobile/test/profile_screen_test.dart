import 'dart:convert';

import 'package:budget_mobile/models/social.dart';
import 'package:budget_mobile/screens/profile_screen.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_font_http.dart';

/// Profiles and following (ADR 0094).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  const me = {'name': 'Asha', 'handle': 'asha'};
  Map<String, dynamic> page({Object? profile = me, List<Object> following = const [], List<Object> followers = const []}) =>
      {'profile': profile, 'following': following, 'followers': followers};
  Map<String, dynamic> person(String id, String name, String status, [Map<String, dynamic> more = const {}]) =>
      {'id': id, 'name': name, 'handle': name.toLowerCase(), 'status': status, ...more};

  late List<(String, Object?)> sent;
  late Map<String, (int, Map<String, dynamic>)> answers;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    sent = [];
    answers = {
      'GET person-funds': (200, {
        'funds': [
          {'id': 'p1', 'personName': 'Ravi K', 'direction': 'lent', 'outstanding': 200000, 'status': 'open'},
          {'id': 'p2', 'personName': 'Meena', 'direction': 'held', 'outstanding': 50050, 'status': 'open'},
          {'id': 'p3', 'personName': 'Old', 'direction': 'lent', 'outstanding': 0, 'status': 'settled'},
        ],
        'totals': {'held': 50050, 'lent': 200000},
      }),
    };
    ApiService()
      ..updateBaseUrl('http://api.test')
      ..client = MockClient((req) async {
        final call = '${req.method} ${req.url.path.replaceFirst('/api/v1/', '')}';
        if (req.method != 'GET') sent.add((call, req.body.isEmpty ? null : jsonDecode(req.body)));
        final (status, body) = answers[call]!;
        return http.Response.bytes(
          utf8.encode(jsonEncode(status < 400
              ? {'status': 'success', 'data': body}
              : {'status': 'error', 'error': body})),
          status,
          headers: {'content-type': 'application/json; charset=utf-8'},
        );
      });
  });

  Future<void> settle(WidgetTester tester) async {
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();
  }

  Future<void> show(WidgetTester tester, Map<String, dynamic> data) async {
    // The narrowest phone: a long name and two amounts must fit
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(320, 900);
    addTearDown(tester.view.reset);
    answers['GET profile'] = (200, data);
    await tester.pumpWidget(const MaterialApp(home: ProfileScreen()));
    await settle(tester);
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pump();
    await settle(tester);
  }

  testWidgets('creates a profile; a taken username keeps what was typed', (tester) async {
    await show(tester, page(profile: null));
    await tester.enterText(find.byKey(const ValueKey('profile-name')), 'Asha');
    await tester.enterText(find.byKey(const ValueKey('profile-handle')), 'asha');
    answers['PUT profile'] = (409, {'code': 'CONFLICT', 'message': 'That username is taken'});
    await tap(tester, find.byKey(const ValueKey('profile-save')));
    expect(find.text('That username is taken'), findsOneWidget);
    expect(find.text('Asha'), findsOneWidget);

    answers['PUT profile'] = (200, page());
    await tap(tester, find.byKey(const ValueKey('profile-save')));
    expect(find.text('@asha'), findsOneWidget);
    expect(sent.last.$1, 'PUT profile');
    expect(sent.last.$2, {'name': 'Asha', 'handle': 'asha'});
  });

  testWidgets('shows only the money between the two of you', (tester) async {
    await show(tester, page(following: [
      person('f1', 'Raviteja Venkatasubramanian', 'accepted', {'money': {'owedToYou': 50050, 'owedByYou': 200000}}),
      person('f2', 'Meena', 'pending', {'money': null}),
      person('f3', 'Kiran', 'accepted', {'money': {'owedToYou': 0, 'owedByYou': 0}}),
    ]));
    expect(find.text('Owes you ₹500.50', findRichText: true), findsOneWidget);
    expect(find.text('You owe ₹2,000', findRichText: true), findsOneWidget);
    expect(find.text('Requested · @meena'), findsOneWidget);
    expect(find.text('Settled'), findsOneWidget);
    expect(tester.takeException(), isNull);

    answers['DELETE follows/f2'] = (200, page());
    await tap(tester, find.text('Meena'));
    await tap(tester, find.text('Cancel request'));
    expect(sent.last.$1, 'DELETE follows/f2');
  });

  testWidgets('accepting opens the records to show; removing asks first', (tester) async {
    final meena = person('f2', 'Meena', 'accepted', {'personFundIds': ['p2']});
    await show(tester, page(followers: [person('f1', 'Ravi', 'pending', {'personFundIds': <String>[]}), meena]));
    answers['POST follows/f1/accept'] = (200, page(followers: [person('f1', 'Ravi', 'accepted', {'personFundIds': <String>[]}), meena]));
    await tap(tester, find.byKey(const ValueKey('accept-f1')));
    expect(find.byKey(const ValueKey('record-p1')), findsOneWidget);
    expect(find.byKey(const ValueKey('record-p2')), findsNothing, reason: 'shown to Meena already');
    expect(find.byKey(const ValueKey('record-p3')), findsNothing, reason: 'settled');

    answers['PUT follows/f1/records'] = (200, page(followers: [person('f1', 'Ravi', 'accepted', {'personFundIds': ['p1']}), meena]));
    await tap(tester, find.byKey(const ValueKey('record-p1')));
    expect(jsonEncode(sent.last.$2), jsonEncode({'personFundIds': ['p1']}));
    expect(tester.widget<Switch>(find.byKey(const ValueKey('record-p1'))).value, isTrue);

    await tap(tester, find.text('Remove'));
    expect(sent.last.$1, 'PUT follows/f1/records');
    answers['DELETE follows/f1'] = (200, page(followers: [meena]));
    await tap(tester, find.descendant(of: find.byType(AlertDialog), matching: find.text('Remove')));
    expect(sent.last.$1, 'DELETE follows/f1');
    expect(find.text('Ravi'), findsNothing);
  });

  testWidgets('a username nobody has is said, and stays typed', (tester) async {
    await show(tester, page());
    answers['POST follows'] = (404, {'code': 'NOT_FOUND', 'message': 'No one has that username'});
    await tester.enterText(find.byKey(const ValueKey('follow-handle')), '@nobody');
    await tap(tester, find.byKey(const ValueKey('follow-send')));
    expect(find.text('No one has that username'), findsOneWidget);
    expect(find.text('@nobody'), findsOneWidget);
  });

  test('only accepted people count as followers', () {
    final social = Social.fromJson(page(followers: [
      person('f1', 'Ravi', 'pending', {'personFundIds': <String>[]}),
      person('f2', 'Meena', 'accepted', {'personFundIds': <String>[]}),
    ]));
    expect(social.requests.map((f) => f.person.handle), ['ravi']);
  });
}
