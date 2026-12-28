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
    expect(w.steps.last.title, 'Pay off Laptop loan');
    expect(w.steps.last.lines.last, (label: 'Done in', amount: null, text: '3 months', note: null, date: null));
    expect(w.months.map((m) => m.key), ['2026-09', '2026-10', '2026-11']);
    expect(w.months.last.before!.isSameDays, isTrue);
    expect(w.everyday.fold(0, (sum, l) => sum + l.amount!), w.sheet.everyday);
    expect(w.held.single.label, 'Ravi');
    expect(w.of(HoldingKind.loan).single.rate, 14.5);
  });

  test('before the first whole month there is no pattern and no steps', () {
    final w = Wealth.fromJson(recorded()..['pattern'] = null..['plan'] = null);
    expect(w.pattern, isNull);
    expect(w.steps, isEmpty);
  });

  testWidgets('shows net worth, the steps, the last month and every group', (tester) async {
    await open(tester);
    for (final text in ['₹2,46,870', 'Spend less on Shopping', 'You keep 15% of your income, aim for 20%', 'Pay off Laptop loan', '14.5% interest a year', '₹16,000 a month to use', '₹80,000 in', '53%', '40%', '8%', 'Index fund', 'Scooter', 'Lent to people', 'Amex', 'Held for people']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.text('Headphones'), findsOneWidget);
    expect(find.text('Overdrawn'), findsNothing);
  });

  testWidgets('savings and money for bills open in place, with a way to their tab', (tester) async {
    final asked = <String>[];
    void listen() {
      if (tabRequest.value != null) asked.add(tabRequest.value!);
    }

    tabRequest.addListener(listen);
    addTearDown(() {
      tabRequest.removeListener(listen);
      tabRequest.value = null;
    });
    await open(tester);
    expect(find.text('₹76,370 free to spend'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-everyday')));
    await tester.pumpAndSettle();
    for (final text in ['Bills to pay', 'Card bills', 'Free to spend']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(asked, isEmpty);
    await tester.tap(find.byKey(const ValueKey('wealth-savings')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('see-Savings')));
    await tester.tap(find.byKey(const ValueKey('see-For bills and spending')));
    expect(asked, ['Plan', 'Accounts']);
  });

  testWidgets('held money names the person, and opens to the note and the date', (tester) async {
    final page = recorded();
    page['details'] = {
      ...page['details'] as Map,
      'held': [
        {'label': 'Ravi', 'amount': 200000, 'note': 'Trip money', 'date': '2099-01-10'},
      ],
    };
    await open(tester, page: page);
    expect(find.text('Ravi'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-held')));
    await tester.pumpAndSettle();
    expect(find.text('Trip money · by 10 Jan 2099'), findsOneWidget);
  });

  testWidgets('a step opens to its figures', (tester) async {
    await open(tester);
    expect(find.text('Done in'), findsNothing);
    await tester.tap(find.text('Pay off Laptop loan'));
    await tester.pumpAndSettle();
    expect(find.text('Done in'), findsOneWidget);
    expect(find.text('3 months'), findsOneWidget);
  });

  testWidgets('each month is set against the one before it, a usual one against the last', (tester) async {
    await open(tester);
    expect(find.text('₹30,000 in Sep (+₹12,000)'), findsOneWidget);
    expect(find.text('₹32,000 in Sep (same)'), findsOneWidget);
    await tester.tap(find.text('Nov'));
    await tester.pumpAndSettle();
    expect(find.text('₹42,000 by 21 Oct (−₹39,370)'), findsOneWidget);
    await tester.tap(find.text('Usual'));
    await tester.pumpAndSettle();
    expect(find.text('₹42,000 in Oct (−₹6,000)'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('part-Needs')));
    await tester.pumpAndSettle();
    expect(find.text('Sep'), findsOneWidget);
    expect(find.text('₹30,000'), findsOneWidget);
  });

  testWidgets('needs, wants and saved open to their entries by category', (tester) async {
    Map<String, dynamic> entry(String name, String? part, String category, int amount) =>
        {'id': name, 'date': '2026-10-10', 'name': name, 'category': category, 'amount': amount, 'part': part};
    final fb = await open(tester);
    const entries = '/api/v1/reports/breakdown/2026/10/entries';
    fb.fixtures[entries] = 'broken';
    await tester.tap(find.byKey(const ValueKey('part-Needs')));
    await tester.pumpAndSettle();
    expect(find.text('Could not load entries.'), findsOneWidget);
    fb.fixtures[entries] = [
      entry('Rent', 'need', 'Utilities', -3000000),
      entry('Rice', 'need', 'Food', -1200000),
      entry('Clothes', 'want', 'Shopping', -3200000),
      entry('Salary', 'income', 'Salary', 8000000),
      entry('Moved', null, 'Transfer', -100),
    ];
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Food'), findsOneWidget);
    expect(find.text('Shopping'), findsNothing);
    await tester.tap(find.text('Utilities'));
    await tester.pumpAndSettle();
    expect(find.text('Rent'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('part-Saved')));
    await tester.pumpAndSettle();
    expect(find.text('Income: Salary'), findsOneWidget);
    expect(find.text('Rent'), findsNothing);
  });

  testWidgets('fits a narrow phone with large text', (tester) async {
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await open(tester, width: 320);
    for (final key in ['wealth-everyday', 'wealth-held', 'step-Pay off Laptop loan', 'part-Saved']) {
      await tester.ensureVisible(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
    }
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
