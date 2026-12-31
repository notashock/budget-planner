import 'dart:convert';

import 'package:budget_mobile/modals/salary_safeline_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/screens/plan_screen.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/widgets/month_menu.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// Variable income: the user has no months, so entries are kept outside one.
void main() {
  Future<(FixtureBudget, BudgetProvider)> load({bool noMonths = true, List<Map<String, dynamic>> plans = const []}) async {
    final fb = FixtureBudget()..monthMissing = true;
    final budget = await fb.load(
      prefs: const {StorageService.keyUser: '{"id":"user-a"}'},
      edit: (f) {
        if (noMonths) f['periods'] = [];
        f['/api/v1/goals'] = [
          {'id': 'g1', 'name': 'Phone', 'targetAmount': 600000, 'priority': 0, 'status': 'logged', 'monthId': null,
            'recommendation': {'feasible': true, 'status': 'safe', 'recommendedDate': '2026-12-22', 'savingsBuffer': 300000}},
          {'id': 'g2', 'name': 'Desk', 'targetAmount': 500000, 'priority': 1, 'status': 'logged', 'monthId': null,
            'recommendation': {'feasible': false, 'status': 'infeasible', 'projectedFloorDeficit': 200000}},
        ];
        f['/api/v1/transactions'] = [
          {'id': 't1', 'name': 'Freelance design', 'status': 'successful', 'amount': 900000, 'isIncome': true, 'date': '2026-11-01'},
          ...plans,
        ];
      },
    );
    return (fb, budget);
  }

  test('lists every entry, and saves spends and plans without a month', () async {
    final (fb, budget) = await load();
    expect(budget.hasNoMonths, isTrue);
    expect(budget.transactionModels.single.name, 'Freelance design');

    await budget.addTransaction({'description': 'Tea', 'amount': 2000});
    await budget.addItem({'name': 'Laptop', 'amount': 5000000, 'date': '2026-12-01'});
    expect(fb.writes, ['POST /api/v1/transactions', 'POST /api/v1/transactions']);
    final plan = jsonDecode(fb.requests.lastWhere((r) => r.method == 'POST').body) as Map;
    expect(plan['status'], 'planned');
  });

  test('a missing month of a user who has others does not show every entry', () async {
    final (_, budget) = await load(noMonths: false);
    expect(budget.monthMissing, isTrue);
    expect(budget.hasNoMonths, isFalse);
    expect(budget.transactionModels, isEmpty);
    expect(budget.goalModels, isEmpty);
  });

  test('a new goal is saved without a month', () async {
    final (fb, budget) = await load();
    await budget.addGoal({'name': 'Lamp', 'targetAmount': 50000});
    expect(fb.writes, ['POST /api/v1/goals']);
  });

  testWidgets('Goals say what fits now, and there is no next month to defer to', (tester) async {
    late BudgetProvider budget;
    await tester.runAsync(() async => budget = (await load()).$2);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: const MaterialApp(home: Scaffold(body: Column(children: [GoalsHeaderActions(), Expanded(child: GoalsScreen())]))),
    ));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('wealth-add')), findsOneWidget);
    expect(find.text('Fits what you have now'), findsOneWidget);
    expect(find.textContaining('short right now'), findsOneWidget);

    await tester.tap(find.text('Desk'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Doesn’t fit right now'), findsOneWidget);
    expect(find.text('Defer to next month'), findsNothing);
  });

  Future<void> show(WidgetTester tester, BudgetProvider budget, Widget child) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(420, 1600);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(home: Scaffold(body: child)),
    ));
    await tester.pumpAndSettle();
  }

  String iso(DateTime d) => '${d.year}-${'${d.month}'.padLeft(2, '0')}-${'${d.day}'.padLeft(2, '0')}';

  testWidgets('Plan lists the payments due today, and pays one', (tester) async {
    late FixtureBudget fb;
    late BudgetProvider budget;
    final today = iso(DateTime.now());
    await tester.runAsync(() async {
      (fb, budget) = await load(plans: [
        {'id': 'p1', 'name': 'Phone bill', 'status': 'planned', 'origin': 'planned', 'amount': 30000, 'plannedAmount': 30000,
          'date': today, 'plannedDate': today, 'accountId': 'b1'},
        {'id': 'p2', 'name': 'Far bill', 'status': 'planned', 'origin': 'planned', 'amount': 1, 'plannedAmount': 1,
          'date': '2099-01-01', 'plannedDate': '2099-01-01'},
      ]);
    });
    await show(tester, budget, const PlanScreen());
    expect(find.text('Due soon'), findsOneWidget);
    expect(find.text('Phone bill'), findsOneWidget);
    expect(find.text('Due today'), findsOneWidget);
    expect(find.text('Far bill'), findsNothing);
    expect(find.text('Nothing to pay this week.'), findsNothing);
    expect(fb.writes, isEmpty);
  });

  testWidgets('the month menu leads to a salary form that opens the first month', (tester) async {
    late FixtureBudget fb;
    late BudgetProvider budget;
    await tester.runAsync(() async => (fb, budget) = await load());
    await show(tester, budget, const Center(child: MonthMenu()));
    await tester.tap(find.byKey(const ValueKey('header-month')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Start '), findsNothing);
    await tester.tap(find.text('Set up a monthly salary'));
    await tester.pumpAndSettle();
    expect(find.text('Salary schedule'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('salary-setup-save')));
    await tester.pump();
    expect(find.text('Enter your monthly salary.'), findsOneWidget);
    expect(fb.writes, isEmpty);

    await tester.enterText(find.byKey(const ValueKey('salary-setup-amount')), '50000');
    await tester.runAsync(() async {
      await tester.tap(find.byKey(const ValueKey('salary-setup-save')));
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    await tester.pumpAndSettle();
    final sent = fb.requests.singleWhere((r) => r.method == 'POST');
    expect(sent.url.path, '/api/salary-templates');
    expect(jsonDecode(sent.body), {
      'amount': 5000000, 'expectedCreditDay': DateTime.now().day, 'receivingAccountId': budget.bankAccountModels.firstWhere((b) => b.isPrimary, orElse: () => budget.bankAccountModels.first).id,
      'periodType': 'salary_cycle', 'effectiveDate': iso(DateTime.now()), 'markCredited': true,
    });
    expect(find.text('Salary schedule'), findsNothing);
  });

  testWidgets('a similar income already logged is asked about before the salary is added', (tester) async {
    late FixtureBudget fb;
    late BudgetProvider budget;
    await tester.runAsync(() async => (fb, budget) = await load());
    fb.onWrite = (req) async => (jsonDecode(req.body) as Map).containsKey('loggedSalaryId')
        ? http.Response('{"status":"success","data":{}}', 201)
        : http.Response(jsonEncode({'status': 'error', 'error': {'code': 'SALARY_MAY_BE_LOGGED', 'message': 'Maybe',
            'details': {'entry': {'id': 'pay', 'name': 'Pay', 'amount': 5050000, 'date': '2026-12-20'}}}}), 409);
    Future<void> tap(String key) async {
      await tester.runAsync(() async {
        await tester.tap(find.byKey(ValueKey(key)));
        await Future<void>.delayed(const Duration(milliseconds: 100));
      });
      await tester.pumpAndSettle();
    }

    await show(tester, budget, const SalarySafelineModal());
    await tester.enterText(find.byKey(const ValueKey('salary-setup-amount')), '50000');
    await tap('salary-setup-save');
    expect(find.textContaining('You already logged'), findsOneWidget);
    expect(find.textContaining('50,500'), findsOneWidget);

    await tester.enterText(find.byKey(const ValueKey('salary-setup-amount')), '50001');
    await tester.pump();
    expect(find.textContaining('You already logged'), findsNothing, reason: 'the question was about the old amount');
    await tap('salary-setup-save');
    await tap('salary-setup-same');
    expect((jsonDecode(fb.requests.lastWhere((r) => r.method == 'POST').body) as Map)['loggedSalaryId'], 'pay');
  });

  testWidgets('Salary schedule says so when the month has not loaded', (tester) async {
    late BudgetProvider budget;
    await tester.runAsync(() async => budget = (await load(noMonths: false)).$2);
    await show(tester, budget, const SalarySafelineModal());
    expect(find.textContaining('has not loaded yet'), findsOneWidget);
  });

  for (final (name, screen, text) in [
    ('Transactions shows the entries', const TransactionsScreen(), 'Freelance design'),
  ]) {
    testWidgets(name, (tester) async {
      late BudgetProvider budget;
      await tester.runAsync(() async => budget = (await load()).$2);
      await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
        value: budget,
        child: MaterialApp(home: Scaffold(body: screen)),
      ));
      await tester.pumpAndSettle();
      expect(find.text(text), findsOneWidget);
      expect(find.text('+ Add something you want to buy'), findsNothing);
    });
  }
}
