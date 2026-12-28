import 'dart:convert';

import 'package:budget_mobile/models/wealth.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/widgets/app_dock.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// The Wealth tab: balance sheet, next steps and holdings (ADR 0098).
void main() {
  const path = '/api/v1/wealth';

  Map<String, dynamic> recorded() => Map<String, dynamic>.from(fixture('wealth') as Map);

  Future<FixtureBudget> open(WidgetTester tester, {Object? page, double width = 393}) async {
    tester.view
      ..physicalSize = Size(width, 3200)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    await tester.runAsync(() => fb.load(edit: (f) => f[path] = page ?? recorded()));
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: fb.budget,
      child: const MaterialApp(home: Scaffold(body: Column(children: [GoalsHeaderActions(), Expanded(child: GoalsScreen())]))),
    ));
    await tester.pumpAndSettle();
    return fb;
  }

  List<http.Request> loads(FixtureBudget fb) => [for (final r in fb.requests) if (r.method == 'GET' && r.url.path == path) r];

  test('the recorded page parses', () {
    final w = Wealth.fromJson(recorded());
    expect(w.sheet.netWorth, w.sheet.owned - w.sheet.owed);
    expect(w.pattern!.income, 8000000);
    expect(w.steps.map((s) => s.kind), ['trim', 'loan']);
    expect(w.steps.last.amount, 4000000);
    expect(w.of(HoldingKind.loan).single.rate, 14.5);
  });

  test('before the first whole month there is no pattern and no steps', () {
    final w = Wealth.fromJson(recorded()..['pattern'] = null..['plan'] = null);
    expect(w.pattern, isNull);
    expect(w.steps, isEmpty);
  });

  testWidgets('shows net worth, the steps, the usual month and every group', (tester) async {
    await open(tester);
    for (final text in ['₹2,46,870', 'Trim Shopping', 'Pay off Laptop loan', '14.5% · ₹40,000 left', '₹80,000 in', '45%', '40%', '15%', 'Index fund', 'Scooter', 'Lent to people', 'Amex', 'Held for people']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.text('Headphones'), findsOneWidget);
    expect(find.text('Overdrawn'), findsNothing);
  });

  testWidgets('money in accounts splits into savings and the rest, each opening its own tab', (tester) async {
    final page = recorded();
    page['sheet'] = {...page['sheet'] as Map, 'inAccounts': 5000000, 'savings': 1500000, 'minimumBalance': 1000000, 'goalSavings': 500000, 'everyday': 3500000};
    page['plan'] = {
      ...page['plan'] as Map,
      'steps': [
        {'kind': 'goals', 'count': 2, 'target': 3000000, 'now': 0, 'monthly': 200000, 'needed': 500000},
      ],
    };
    final asked = <String>[];
    void listen() {
      if (tabRequest.value != null) asked.add(tabRequest.value!);
    }

    tabRequest.addListener(listen);
    addTearDown(() {
      tabRequest.removeListener(listen);
      tabRequest.value = null;
    });
    await open(tester, page: page);
    expect(find.text('₹10,000 minimum · ₹5,000 goals'), findsOneWidget);
    expect(find.text('2 to buy · ₹30,000 · needs ₹5,000 a month'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-savings')));
    await tester.tap(find.byKey(const ValueKey('wealth-everyday')));
    expect(asked, ['Plan', 'Accounts']);
  });

  testWidgets('fits a narrow phone with large text', (tester) async {
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await open(tester, width: 320);
    expect(tester.takeException(), isNull);
  });

  testWidgets('an overdrawn account is owed, not saved', (tester) async {
    final page = recorded();
    page['accounts'] = [
      {'id': 'a', 'name': 'Main', 'type': 'bank', 'balance': -120000},
    ];
    await open(tester, page: page);
    expect(find.text('Overdrawn'), findsOneWidget);
    expect(find.text('Main'), findsOneWidget);
    expect(find.text('₹1,200'), findsOneWidget);
  });

  testWidgets('a loan is added from the + menu, and the page loads again', (tester) async {
    final fb = await open(tester);
    expect(loads(fb), hasLength(1));
    await tester.tap(find.byKey(const ValueKey('wealth-add')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Loan'));
    await tester.pumpAndSettle();
    expect(find.text('Add loan'), findsOneWidget);
    ElevatedButton save() => tester.widget(find.byKey(const ValueKey('holding-save')));
    expect(save().onPressed, isNull, reason: 'needs an amount and a name');

    await tester.enterText(find.byKey(const ValueKey('holding-value')), '2500.50');
    await tester.enterText(find.byKey(const ValueKey('holding-name')), ' Bike loan ');
    await tester.enterText(find.byKey(const ValueKey('holding-rate')), '11');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('holding-save')));
    await tester.pumpAndSettle();

    final sent = fb.requests.singleWhere((r) => r.method == 'POST');
    expect(sent.url.path, '$path/holdings');
    expect(jsonDecode(sent.body), {'kind': 'loan', 'name': 'Bike loan', 'type': 'home', 'value': 250050, 'rate': 11});
    expect(find.text('Add loan'), findsNothing);
    expect(loads(fb), hasLength(2));
  });

  testWidgets('an investment opens filled in, is changed, and can say it holds what was logged', (tester) async {
    final page = recorded();
    page['sheet'] = {...page['sheet'] as Map, 'loggedInvestments': 500000};
    final fb = await open(tester, page: page);
    expect(find.text('Logged in Transactions'), findsOneWidget);
    await tester.tap(find.text('Index fund'));
    await tester.pumpAndSettle();
    expect(find.text('Edit investment'), findsOneWidget);
    expect(find.text('120000'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('holding-logged')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('holding-save')));
    await tester.pumpAndSettle();
    final sent = fb.requests.singleWhere((r) => r.method == 'PATCH');
    expect(jsonDecode(sent.body), {'name': 'Index fund', 'type': 'mutual_fund', 'value': 12000000, 'monthlyIncome': 50000, 'includesLogged': true});
  });

  testWidgets('deleting asks first; a refused change keeps the form open', (tester) async {
    final fb = await open(tester);
    fb.onWrite = (_) async => http.Response(jsonEncode({'status': 'error', 'error': {'code': 'X', 'message': 'Not now'}}), 422);
    await tester.tap(find.text('Scooter'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('holding-delete')));
    await tester.pumpAndSettle();
    expect(fb.writes, isEmpty);
    await tester.tap(find.text('Delete').last);
    await tester.pumpAndSettle();
    expect(fb.writes.single, startsWith('DELETE $path/holdings/'));
    expect(find.text('Not now'), findsOneWidget);
  });

  testWidgets('a page that does not load leaves the goals and offers a retry', (tester) async {
    final fb = await open(tester, page: 'broken');
    expect(find.text('Could not load your balance sheet.'), findsOneWidget);
    expect(find.text('Headphones'), findsOneWidget);
    fb.fixtures[path] = recorded();
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('₹2,46,870'), findsOneWidget);
    expect(find.text('Could not load your balance sheet.'), findsNothing);
  });
}
