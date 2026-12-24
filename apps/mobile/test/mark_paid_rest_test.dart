import 'dart:convert';

import 'package:budget_mobile/modals/mark_paid_modal.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// Paying less than planned asks about the rest, as web's settle form does.
void main() {
  late FixtureBudget fb;

  Future<Transaction> open(WidgetTester tester, {Map<String, dynamic> plan = const {}}) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(420, 1400);
    addTearDown(tester.view.reset);
    fb = FixtureBudget();
    late BudgetProvider budget;
    await tester.runAsync(() async => budget = await fb.load());
    final bill = Transaction.fromJson({
      'id': 'bill', 'name': 'Rent', 'status': 'planned', 'origin': 'planned', 'category': 'Utilities',
      'amount': 120000, 'plannedAmount': 120000, 'date': '2099-01-05', 'plannedDate': '2099-01-05',
      'accountId': budget.bankAccountModels.first.id, 'isIncome': false, ...plan,
    });
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(theme: AppTheme.lightTheme, home: Scaffold(body: MarkPaidModal(transaction: bill))),
    ));
    await tester.pump();
    return bill;
  }

  Future<Map<String, dynamic>> confirm(WidgetTester tester) async {
    await tester.runAsync(() async {
      await tester.tap(find.text('Confirm Payment'));
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    await tester.pump();
    final pay = fb.requests.singleWhere((r) => r.url.path.endsWith('/bill/pay'));
    return jsonDecode(pay.body) as Map<String, dynamic>;
  }

  final keep = find.byKey(const ValueKey('rest-keep'));

  testWidgets('the full amount asks nothing', (tester) async {
    await open(tester);
    expect(keep, findsNothing);
    expect((await confirm(tester)).containsKey('remainder'), isFalse);
  });

  testWidgets('"Still owed" keeps the rest planned on the due date', (tester) async {
    final bill = await open(tester);
    await tester.enterText(find.byType(TextField).first, '500');
    await tester.pump();
    expect(find.textContaining('700.00 less than planned'), findsOneWidget);
    await tester.tap(keep);
    await tester.pump();
    final body = await confirm(tester);
    expect(body['amount'], 50000);
    expect(body['remainder'], {
      'amount': 70000, 'name': 'Rent (remainder)', 'category': 'Utilities', 'date': '2099-01-05', 'accountId': bill.accountId,
    });
  });

  testWidgets('the rest is released unless chosen otherwise', (tester) async {
    await open(tester);
    await tester.enterText(find.byType(TextField).first, '500');
    await tester.pump();
    expect((await confirm(tester)).containsKey('remainder'), isFalse);
  });

  testWidgets('a planned card bill says its rest stays planned', (tester) async {
    await open(tester, plan: {'destinationAccountId': 'card'});
    await tester.enterText(find.byType(TextField).first, '500');
    await tester.pump();
    expect(keep, findsNothing);
    expect(find.textContaining('The rest stays planned'), findsOneWidget);
  });
}
