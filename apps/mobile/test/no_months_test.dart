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
  });

  for (final (name, screen, text) in [
    ('Goals explains why there are none', const GoalsScreen(), 'Goals need a monthly salary'),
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
