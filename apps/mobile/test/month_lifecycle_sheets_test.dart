// Rollover laid out as on web.

import 'package:budget_mobile/models/month_detail.dart';
import 'package:budget_mobile/modals/month_modals.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

class FakeBudget extends BudgetProvider {
  final List<(bool, bool)> rollovers = [];

  @override
  MonthInfo? get monthInfo => const MonthInfo(id: 'm1', year: 2026, month: 12, incomeAmount: 0);

  @override
  List<dynamic> get bankAccounts => [
        {'_id': 'b1', 'name': 'Main Bank', 'isPrimary': true, 'openingBalance': 1000000, 'currentBalance': 1250000},
      ];

  @override
  List<dynamic> get wallets => [
        {'_id': 'w1', 'name': 'Cash', 'openingBalance': 20000},
      ];

  @override
  List<dynamic> get creditCards => const [];

  @override
  List<dynamic> get transactions => [
        {'_id': 'r1', 'title': 'Rent', 'amount': 3000000, 'plannedAmount': 3000000, 'status': 'planned',
          'recurrence': 'monthly', 'isFixed': true, 'date': '2026-12-05', 'plannedDate': '2026-12-05'},
        {'_id': 'r2', 'title': 'Gym', 'amount': 150000, 'status': 'planned', 'recurrence': 'monthly', 'date': '2026-12-10'},
      ];

  @override
  Future<void> rolloverMonth({bool carryBalance = true, bool rolloverUnpaid = false}) async =>
      rollovers.add((carryBalance, rolloverUnpaid));
}

Future<FakeBudget> pump(WidgetTester tester, Widget child) async {
  tester.view.physicalSize = const Size(1080, 2600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final budget = FakeBudget();
  await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
    value: budget,
    child: MaterialApp(home: Scaffold(body: child)),
  ));
  await tester.pump();
  return budget;
}

void main() {
  testWidgets('rollover: Start January 2027, the balances preview, both switches on', (tester) async {
    final budget = await pump(tester, const RolloverModal());
    await tester.pumpAndSettle();
    expect(find.text('Start January 2027'), findsOneWidget);
    expect(find.textContaining('Advance your budget from December 2026'), findsOneWidget);
    expect(find.text('OPENING BALANCES PREVIEW'), findsOneWidget);
    expect(find.text('Carrying Ending Balances'), findsOneWidget);
    expect(find.textContaining('12,500'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('carry-balance')));
    await tester.pump();
    expect(find.text('Resetting to Zero'), findsOneWidget);

    await tester.tap(find.byKey(const ValueKey('confirm-rollover')));
    await tester.pumpAndSettle();
    expect(budget.rollovers, [(false, true)]);
  });
}
