import 'dart:convert';

import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// Variable income: the user has no months, so entries are kept outside one.
void main() {
  Future<(FixtureBudget, BudgetProvider)> load({bool noMonths = true}) async {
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
    expect(find.byKey(const ValueKey('goals-add')), findsOneWidget);
    expect(find.text('Fits what you have now'), findsOneWidget);
    expect(find.textContaining('short right now'), findsOneWidget);

    await tester.tap(find.text('Desk'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Doesn’t fit right now'), findsOneWidget);
    expect(find.text('Defer to next month'), findsNothing);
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
