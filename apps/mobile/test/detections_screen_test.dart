import 'dart:convert';

import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/models/account.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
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

import 'package:budget_mobile/widgets/choice_rail.dart';

import 'helpers/fake_font_http.dart';

/// The Detected transactions inbox: bank SMS that weren't answered from the notification.
class _SignedIn extends AuthProvider {
  @override
  Map<String, dynamic>? get user => {'id': 'u1', 'email': 'a@example.com'};
}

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
    'suggestedCategory': 'Coffee',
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

  // Whose SMS the phone holds
  late String phoneOwner;
  // More detections for one test
  late List<Map<String, dynamic>> extra;

  setUp(() {
    phoneOwner = 'u1';
    extra = [];
    SharedPreferences.setMockInitialValues({StorageService.keyToken: 't'});
    CaptureService.debugSupported = true;
    sent = [];
    calls = [];
    final api = ApiService()..updateBaseUrl('https://api.test');
    api.client = MockClient((request) async {
      sent.add(request);
      final data = request.url.path == '/api/v1/detections'
          ? {
              'detections': [swiggy, salary, cafe, imps, ...extra],
            }
          : <String, dynamic>{};
      return http.Response(jsonEncode({'status': 'success', 'data': data}), 200);
    });
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      if (call.method == 'status') return jsonEncode({'smsAvailable': true, 'enabled': true, 'owner': phoneOwner});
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

  Future<void> open(WidgetTester tester, {BudgetProvider Function()? budget}) async {
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<AuthProvider>(create: (_) => _SignedIn()),
          ChangeNotifierProvider<BudgetProvider>(create: (_) => (budget ?? BudgetProvider.new)()),
        ],
        child: MaterialApp(theme: AppTheme.build(Brightness.light), home: const DetectionsScreen()),
      ),
    );
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
  }

  /// The page's vertical list (the cards' chip rails scroll sideways inside it).
  final list = find.descendant(of: find.byType(RefreshIndicator), matching: find.byType(Scrollable)).first;

  /// Scrolls [f] to the middle of the screen, clear of the header, so a tap lands on it.
  Future<void> reveal(WidgetTester tester, Finder f) async {
    await tester.scrollUntilVisible(f, 300, scrollable: list);
    await Scrollable.ensureVisible(tester.element(f), alignment: 0.5);
    await tester.pumpAndSettle();
  }

  testWidgets("another user's SMS on this phone are never listed", (tester) async {
    phoneOwner = 'someone-else';
    await open(tester);
    expect(find.text('₹450.00 debit · SWIGGY'), findsOneWidget);
    expect(calls.map((c) => c.method), isNot(contains('queue')));
  });

  testWidgets('lists server detections and ones still on the phone', (tester) async {
    await open(tester);
    expect(find.text('₹450.00 debit · SWIGGY'), findsOneWidget);
    expect(find.text('₹12,000.00 credit · SALARY'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('Waiting to send'), 300, scrollable: list);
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

  testWidgets('the note is edited on the card and goes with the entry', (tester) async {
    await open(tester);
    Finder note(String id) =>
        find.descendant(of: find.byKey(ValueKey('detection-$id')), matching: find.byKey(const ValueKey('detection-note')));
    expect(tester.widget<TextField>(note('d1')).controller!.text, 'SWIGGY');
    await tester.enterText(note('d1'), 'Lunch with Ravi');

    // The pencil's sheet starts from the same note
    final card = find.byKey(const ValueKey('detection-d1'));
    await tester.tap(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-edit'))));
    await tester.pumpAndSettle();
    expect(tester.widget<UnifiedEntryModal>(find.byType(UnifiedEntryModal)).carry!.note, 'Lunch with Ravi');
    Navigator.of(tester.element(find.byType(UnifiedEntryModal))).pop();
    await tester.pumpAndSettle();

    await reveal(tester, find.descendant(of: card, matching: find.text('Food')));
    await tester.tap(find.descendant(of: card, matching: find.text('Food')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d1/confirm');
    expect(jsonDecode(confirm.body), {'as': 'spend', 'category': 'Food', 'name': 'Lunch with Ravi'});
  });

  testWidgets('a learned note fills the card and goes with the entry', (tester) async {
    extra = [
      {...swiggy, 'id': 'd9', 'counterparty': 'RAVI TEA STALL 99', 'suggestedNote': 'Evening tea'},
    ];
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d9'));
    await tester.scrollUntilVisible(card, 300, scrollable: list);
    expect(find.descendant(of: card, matching: find.textContaining('· Evening tea')), findsOneWidget);
    await reveal(tester, find.descendant(of: card, matching: find.text('Food')));
    await tester.tap(find.descendant(of: card, matching: find.text('Food')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d9/confirm');
    expect(jsonDecode(confirm.body), {'as': 'spend', 'category': 'Food', 'name': 'Evening tea'});
  });

  testWidgets("a transfer carries the card's note", (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d4'));
    await tester.scrollUntilVisible(card, 300, scrollable: list);
    await reveal(tester, find.descendant(of: card, matching: find.byKey(const ValueKey('detection-note'))));
    await tester.enterText(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-note'))), 'Rent share');
    final button = find.descendant(of: card, matching: find.byKey(const ValueKey('detection-transfer-suggested')));
    await reveal(tester, button);
    await tester.tap(button);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d4/confirm');
    expect(jsonDecode(confirm.body), {'as': 'transfer', 'otherAccountId': 'sbi', 'note': 'Rent share'});
  });

  testWidgets('a credit offers income or refund, and can be ignored', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d2'));
    expect(find.descendant(of: card, matching: find.text('Income')), findsOneWidget);
    expect(find.descendant(of: card, matching: find.text('Refund')), findsOneWidget);
    await reveal(tester, find.descendant(of: card, matching: find.text('Ignore')));
    await tester.tap(find.descendant(of: card, matching: find.text('Ignore')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    expect(sent.where((r) => r.url.path == '/api/v1/detections/d2/ignore'), hasLength(1));
  });

  testWidgets('a spend without a place asks for one before logging', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d3'));
    await tester.scrollUntilVisible(card, 300, scrollable: list);
    expect(find.descendant(of: card, matching: find.text('Add a place')), findsOneWidget);
    await reveal(tester, find.descendant(of: card, matching: find.text('Food')));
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
    await tester.scrollUntilVisible(card, 300, scrollable: list);
    expect(find.descendant(of: card, matching: find.textContaining('Looks like a')), findsOneWidget);
    expect(find.descendant(of: card, matching: find.byIcon(Icons.swap_horiz)), findsWidgets);
    expect(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-transfer-suggested'))), findsOneWidget);
    await reveal(tester, find.byKey(const ValueKey('detection-transfer-suggested')));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-transfer-suggested'))));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d4/confirm');
    expect(jsonDecode(confirm.body), {'as': 'transfer', 'otherAccountId': 'sbi'});
  });

  testWidgets('the pencil opens the entry sheet filled from the SMS', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d1'));
    await tester.tap(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-edit'))));
    await tester.pumpAndSettle();
    expect(find.byType(UnifiedEntryModal), findsOneWidget);
    expect(find.text('Log'), findsOneWidget);
    expect(find.text('Plan'), findsNothing);
    final amount = tester.widgetList<EditableText>(find.byType(EditableText)).map((f) => f.controller.text);
    expect(amount, contains('450'));
  });

  testWidgets('a category learned from earlier answers comes first', (tester) async {
    await open(tester);
    final card = find.byKey(const ValueKey('detection-d3'));
    await tester.scrollUntilVisible(card, 300, scrollable: list);
    expect(find.descendant(of: card, matching: find.byKey(const ValueKey('detection-cat-Coffee'))), findsOneWidget);
  });

  testWidgets('with no account matched, a category asks for the account first', (tester) async {
    await open(tester, budget: _TwoBanks.new);
    final card = find.byKey(const ValueKey('detection-d1'));
    await reveal(tester, find.descendant(of: card, matching: find.text('Food')));
    await tester.tap(find.descendant(of: card, matching: find.text('Food')));
    await tester.pumpAndSettle();
    expect(find.text('Paid from'), findsWidgets);
    expect(sent.where((r) => r.url.path.endsWith('/confirm')), isEmpty);
    await tester.tap(find.byKey(const ValueKey('pick-account-axis')));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d1/confirm');
    expect(jsonDecode(confirm.body), {'as': 'spend', 'category': 'Food', 'accountId': 'axis'});
  });

  testWidgets('what the user picked for this payee before is preselected, and can be changed', (tester) async {
    extra = [
      {
        'id': 'd5',
        'direction': 'debit',
        'amount': 1500000,
        'currency': 'INR',
        'bankCode': 'YES',
        'last4': '5151',
        'counterparty': 'LANDLORD R',
        'txnDate': '2026-12-20',
        'suggestedKind': 'transfer',
        'suggestedAccountId': 'axis',
        'suggestedOtherAccountId': 'hdfc',
        'locationLat': 12.97,
        'locationLng': 77.64,
      },
      {
        'id': 'd6',
        'direction': 'credit',
        'amount': 99900,
        'currency': 'INR',
        'bankCode': 'HDFC',
        'last4': '1234',
        'counterparty': 'MYNTRA',
        'txnDate': '2026-12-21',
        'suggestedKind': 'refund',
      },
    ];
    await open(tester, budget: _TwoBanks.new);
    final rent = find.byKey(const ValueKey('detection-d5'));
    await tester.scrollUntilVisible(rent, 300, scrollable: list);
    final chip = find.descendant(of: rent, matching: find.byKey(const ValueKey('detection-transfer-suggested')));
    expect(find.descendant(of: chip, matching: find.text('Transfer to HDFC Savings')), findsOneWidget);
    final accounts = tester.widget<ChoiceRail<String>>(find.descendant(of: rent, matching: find.byKey(const ValueKey('detection-account'))));
    expect(accounts.value, 'axis');

    final refund = find.byKey(const ValueKey('detection-d6'));
    await tester.scrollUntilVisible(refund, 300, scrollable: list);
    final logAs = tester.widget<ChoiceRail<String>>(find.descendant(of: refund, matching: find.byKey(const ValueKey('detection-category'))));
    expect(logAs.value, 'Refund');

    // Still editable: a category logs it as a spend instead
    final food = find.descendant(of: rent, matching: find.text('Food'));
    await reveal(tester, food);
    await tester.tap(food);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    final confirm = sent.singleWhere((r) => r.url.path == '/api/v1/detections/d5/confirm');
    expect(jsonDecode(confirm.body), {'as': 'spend', 'category': 'Food', 'accountId': 'axis'});
  });

  testWidgets('opening the tab again reloads the list', (tester) async {
    await open(tester);
    final before = sent.where((r) => r.url.path == '/api/v1/detections').length;
    DetectionsScreen.reopened.value++;
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    expect(sent.where((r) => r.url.path == '/api/v1/detections').length, before + 1);
  });

  test('the entry sheet\'s values become the confirm request', () {
    final d = {'id': 'd1', 'direction': 'debit'};
    expect(
      confirmBodyFromEntry(d, {
        'description': 'Dinner',
        'amount': 40000,
        'date': '2026-12-09',
        'category': 'Food',
        'isIncome': false,
        'accountId': 'card1',
        'location': 'Blue Tokai',
        'locationLat': null,
        'locationLng': null,
      }),
      {
        'amount': 40000,
        'date': '2026-12-09',
        'as': 'spend',
        'category': 'Food',
        'name': 'Dinner',
        'accountId': 'card1',
        'location': 'Blue Tokai',
        'locationLat': null,
        'locationLng': null,
      },
    );
    expect(confirmBodyFromEntry(d, {'amount': -500, 'isRefund': true, 'category': 'Food', 'location': ''})['as'], 'refund');
    expect(
      confirmBodyFromEntry({'direction': 'credit'}, {
        'amount': 100000,
        'isIncome': true,
        'category': 'Other',
        'bankAccountId': 'b1',
        'location': '',
      }),
      {'amount': 100000, 'as': 'income', 'category': 'Other', 'accountId': 'b1'},
    );
    expect(
      confirmBodyFromEntry({'direction': 'credit'}, {
        'amount': 250000,
        'sourceAccountId': 'hdfc',
        'destinationAccountId': 'sbi',
        'date': '2026-12-15',
        'note': '',
      }),
      {'amount': 250000, 'date': '2026-12-15', 'as': 'transfer', 'accountId': 'sbi', 'otherAccountId': 'hdfc'},
    );
  });
}

/// Two banks, neither matched to the SMS.
class _TwoBanks extends BudgetProvider {
  @override
  List<Account> get bankAccountModels => [
    Account.fromJson({'id': 'hdfc', 'name': 'HDFC Savings', 'type': 'bank', 'isPrimary': true}),
    Account.fromJson({'id': 'axis', 'name': 'Axis', 'type': 'bank', 'accountNumberMasked': 'XX7788'}),
  ];
}
