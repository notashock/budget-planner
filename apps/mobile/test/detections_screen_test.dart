import 'dart:convert';

import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/detections_screen.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/capture_service.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_font_http.dart';

/// The Detected transactions inbox: bank SMS that weren't answered from the notification.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();
  const channel = MethodChannel('budget_planner/capture');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late List<http.Request> sent;
  late List<MethodCall> calls;

  final swiggy = {
    'id': 'd1',
    'direction': 'debit',
    'amount': 45000,
    'currency': 'INR',
    'bankCode': 'HDFC',
    'last4': '1234',
    'counterparty': 'SWIGGY',
    'txnDate': '2026-12-09',
    'snippet': 'Sent Rs.450.00 From HDFC Bank A/C *1234 To SWIGGY',
    // The phone knew where it was when the SMS came in
    'locationLat': 12.97,
    'locationLng': 77.64,
  };
  final cafe = {
    'id': 'd3',
    'direction': 'debit',
    'amount': 12000,
    'currency': 'INR',
    'bankCode': 'HDFC',
    'last4': '1234',
    'counterparty': 'CAFE',
    'txnDate': '2026-12-09',
  };
  final imps = {
    'id': 'd4',
    'direction': 'debit',
    'amount': 2500000,
    'currency': 'INR',
    'bankCode': 'HDFC',
    'last4': '1234',
    'counterparty': '',
    'txnDate': '2026-12-15',
    'isTransfer': true,
    'otherLast4': '9012',
    'otherAccountId': 'sbi',
  };
  final salary = {
    'id': 'd2',
    'direction': 'credit',
    'amount': 1200000,
    'currency': 'INR',
    'bankCode': 'KOTAK',
    'last4': '4321',
    'counterparty': 'SALARY',
    'txnDate': '2026-12-01',
  };

  setUp(() {
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 't'});
    CaptureService.debugSupported = true;
    sent = [];
    calls = [];
    final api = ApiService()..updateBaseUrl('https://api.test');
    api.client = MockClient((request) async {
      sent.add(request);
      final data = request.url.path == '/api/v1/detections'
          ? {
              'detections': [swiggy, salary, cafe, imps],
            }
          : <String, dynamic>{};
      return http.Response(jsonEncode({'status': 'success', 'data': data}), 200);
    });
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'queue') {
        return jsonEncode([
          {
            'localId': 7,
            'state': 'queued',
            'answer': null,
            'detection': {'direction': 'debit', 'amount': 9900, 'currency': 'INR', 'counterparty': 'UBER'},
          },
          {
            'localId': 8,
            'state': 'sent',
            'serverId': 'd1',
            'answer': null,
            'detection': {
              'direction': 'debit',
              'amount': 45000,
              'currency': 'INR',
              'possibleRepeat': {'minutesAgo': 1, 'counterparty': 'SWIGGY'},
            },
          },
        ]);
      }
      return null;
    });
  });

  tearDown(() {
    CaptureService.debugSupported = null;
    messenger.setMockMethodCallHandler(channel, null);
  });

  Future<void> open(WidgetTester tester) async {
    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => BudgetProvider(),
        child: MaterialApp(theme: AppTheme.build(Brightness.light), home: const DetectionsScreen()),
      ),
    );
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
  }

  testWidgets('lists server detections and ones still on the phone', (tester) async {
    await open(tester);
    expect(find.text('₹450.00 debit · SWIGGY'), findsOneWidget);
    expect(find.text('₹12,000.00 credit · SALARY'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Waiting to send'), 300, scrollable: find.byType(Scrollable).last);
    expect(find.text('Waiting to send'), findsOneWidget);
    expect(find.text('₹99.00 debit · UBER'), findsOneWidget);
  });

  testWidgets('a possible repeat says so, and the user decides', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d1'));
    expect(
      find.descendant(
        of: card,
        matching: find.textContaining('Looks like a repeat of the same amount at SWIGGY 1 min ago'),
      ),
      findsOneWidget,
    );
    expect(
      find.descendant(of: find.byKey(const ValueKey('detection-d2')), matching: find.textContaining('repeat')),
      findsNothing,
    );
  });

  testWidgets('a category logs the debit as a spend and closes its notification', (tester) async {
    await open(tester);
    await tester.tap(find.descendant(of: find.byKey(const ValueKey('detection-d1')), matching: find.text('Food')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();

    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d1/confirm');
    expect(jsonDecode(confirm.body), {'as': 'spend', 'category': 'Food'});
    expect(calls.where((c) => c.method == 'markAnswered').single.arguments, {'serverId': 'd1'});
    expect(find.byKey(const ValueKey('detection-d1')), findsNothing);
  });

  testWidgets('a credit offers income or refund, and can be ignored', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d2'));
    expect(find.descendant(of: card, matching: find.text('Income')), findsOneWidget);
    expect(find.descendant(of: card, matching: find.text('Refund')), findsOneWidget);
    await tester.tap(find.descendant(of: card, matching: find.text('Ignore')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    expect(sent.where((r) => r.url.path == '/api/v1/detections/d2/ignore'), hasLength(1));
  });

  testWidgets('a spend without a place asks for one before logging', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d3'));
    await tester.scrollUntilVisible(card, 300, scrollable: find.byType(Scrollable).last);
    expect(find.descendant(of: card, matching: find.text('Add a place')), findsOneWidget);
    await tester.ensureVisible(find.descendant(of: card, matching: find.text('Food')));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: card, matching: find.text('Food')));
    await tester.pumpAndSettle();
    expect(find.text('Where was this?'), findsOneWidget);

    // Backing out logs nothing
    await tester.tap(find.byKey(const ValueKey('place-picker-done')));
    await tester.pumpAndSettle();
    expect(find.text('Add a place to log this'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('place-picker-input')), 'Blue Tokai');
    await tester.tap(find.byKey(const ValueKey('place-picker-done')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();

    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d3/confirm');
    expect(jsonDecode(confirm.body), {
      'as': 'spend',
      'category': 'Food',
      'location': 'Blue Tokai',
      'locationLat': null,
      'locationLng': null,
    });
  });

  testWidgets('a bank transfer is spotted and offered as a transfer between own accounts', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d4'));
    await tester.scrollUntilVisible(card, 300, scrollable: find.byType(Scrollable).last);
    expect(find.descendant(of: card, matching: find.textContaining('Looks like a')), findsOneWidget);
    expect(find.descendant(of: card, matching: find.byIcon(Icons.swap_horiz)), findsWidgets);
    expect(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-transfer-suggested'))), findsOneWidget);
    await tester.ensureVisible(find.byKey(const ValueKey('detection-transfer-suggested')));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-transfer-suggested'))));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d4/confirm');
    expect(jsonDecode(confirm.body), {'as': 'transfer', 'otherAccountId': 'sbi'});
  });

  testWidgets('Edit everything changes name, amount and note before logging', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d1'));
    await tester.tap(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-edit-all'))));
    await tester.pumpAndSettle();
    expect(find.text('Edit before logging'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('edit-name')), 'Dinner');
    await tester.enterText(find.byKey(const ValueKey('edit-amount')), '400');
    await tester.enterText(find.byKey(const ValueKey('edit-category')), 'Food');
    await tester.enterText(find.byKey(const ValueKey('edit-note')), 'with Ravi');
    await tester.ensureVisible(find.byKey(const ValueKey('edit-save')));
    await tester.tap(find.byKey(const ValueKey('edit-save')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d1/confirm');
    expect(jsonDecode(confirm.body), {
      'as': 'spend',
      'amount': 40000,
      'date': '2026-12-09',
      'name': 'Dinner',
      'note': 'with Ravi',
      'category': 'Food',
    });
  });
}
