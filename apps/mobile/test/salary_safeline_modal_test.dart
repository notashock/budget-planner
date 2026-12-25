// The salary schedule sheet laid out and locked as web's SalarySafelineModal.
import 'package:budget_mobile/models/month_detail.dart';
import 'package:budget_mobile/models/salary_window.dart';
import 'package:budget_mobile/modals/salary_safeline_modal.dart';
import 'package:budget_mobile/widgets/form_rows.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

class FakeBudget extends BudgetProvider {
  Map<String, dynamic>? saved;
  bool isCredited = true;

  /// The server's payday window; null = no salary credited yet (old calendar rule).
  SalaryWindow? window;

  @override
  Future<SalaryWindow?> getSalaryWindow() async => window;

  @override
  MonthInfo? get monthInfo => MonthInfo.fromJson({
        '_id': 'm1', 'year': 2026, 'month': 11, 'incomeAmount': 8000000, 'safetyFloor': 500000,
        'salaryBankAccountId': 'b1', 'salaryAccountId': 'b1', 'salaryCreditedDate': '2026-10-30', 'isSalaryCredited': isCredited,
      });

  @override
  List<dynamic> get bankAccounts => [
        {'_id': 'b1', 'name': 'HDFC', 'isPrimary': true, 'institution': 'HDFC Bank', 'openingBalance': 0},
      ];

  @override
  Future<void> updateSalaryFloor({num? income, num? floor, int? creditDay, String? bankAccountId, String? salaryCreditedDate, bool? isSalaryCredited, bool isFloorChosen = false}) async {
    saved = {
      if (income != null) 'income': income,
      if (floor != null) 'floor': floor,
      if (bankAccountId != null) 'bank': bankAccountId,
      if (salaryCreditedDate != null) 'date': salaryCreditedDate,
      if (isSalaryCredited != null) 'credited': isSalaryCredited,
      if (isFloorChosen) 'chosen': true,
    };
  }
}

Future<FakeBudget> pump(WidgetTester tester, DateTime today, {SalaryWindow? window, bool isCredited = true}) async {
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = const Size(1080, 2600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final budget = FakeBudget()
    ..window = window
    ..isCredited = isCredited;
  await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
    value: budget,
    child: MaterialApp(home: Scaffold(body: SalarySafelineModal(currentDate: today))),
  ));
  await tester.pump();
  return budget;
}

SalaryWindow _window(String state, String today) => SalaryWindow.fromJson({
      'lastCreditedDate': '2026-10-30', 'expectedDate': '2026-11-30', 'opensOn': '2026-11-25', 'closesOn': '2026-12-05',
      'state': state, 'today': today, 'amount': 8000000, 'accountId': 'b1',
    });

void main() {
  testWidgets("the payday window decides the lock: open on 28 Nov though the cycle's calendar window closed", (tester) async {
    await pump(tester, DateTime(2026, 11, 28), window: _window('open', '2026-11-28'));
    await tester.pump();
    expect(find.byKey(const ValueKey('salary-lock-banner')), findsNothing);
    expect(find.text('Save salary schedule'), findsOneWidget);
  });

  testWidgets('before the payday window: locked, saying when it opens', (tester) async {
    await pump(tester, DateTime(2026, 11, 20), window: _window('before', '2026-11-20'));
    await tester.pump();
    expect(find.byKey(const ValueKey('salary-lock-banner')), findsOneWidget);
    expect(find.textContaining('Next salary can be logged from 25 Nov.'), findsOneWidget);
  });

  testWidgets('inside the window: web labels, Cancel in the header, and the whole schedule saves', (tester) async {
    final budget = await pump(tester, DateTime(2026, 11, 3));
    expect(find.text('Salary schedule'), findsOneWidget);
    expect(find.text('PAID INTO'), findsOneWidget);
    expect(find.text('HDFC'), findsOneWidget);
    expect(find.text('Monthly salary (₹)'), findsOneWidget);
    expect(find.text('Minimum balance (₹)'), findsOneWidget);
    expect(find.text('Salary date'), findsOneWidget);
    expect(find.text('Cancel'), findsOneWidget);
    expect(find.byKey(const ValueKey('salary-lock-banner')), findsNothing);

    await tester.enterText(find.byKey(const ValueKey('salary-amount-input')), '85000');
    await tester.tap(find.text('Save salary schedule'));
    await tester.pump();
    expect(budget.saved, {'income': 8500000, 'floor': 500000, 'bank': 'b1'});
  });

  testWidgets('after the window: locked notice, only the minimum balance changes', (tester) async {
    final budget = await pump(tester, DateTime(2026, 11, 26));
    expect(find.byKey(const ValueKey('salary-lock-banner')), findsOneWidget);
    expect(find.textContaining('Window closed on 5 Nov. Your minimum balance can still be changed.'), findsOneWidget);
    expect(tester.widget<RowInput>(find.byKey(const ValueKey('salary-amount-input'))).enabled, isFalse);

    await tester.enterText(find.byKey(const ValueKey('safeline-floor-input')), '6000');
    await tester.tap(find.text('Update minimum balance'));
    await tester.pump();
    expect(budget.saved, {'floor': 600000});
  });

  testWidgets('marking the salary credited fills in the raised minimum balance, which can be typed over', (tester) async {
    final window = SalaryWindow.fromJson({
      'lastCreditedDate': '2026-10-02', 'expectedDate': '2026-11-02', 'opensOn': '2026-10-28', 'closesOn': '2026-11-07',
      'state': 'open', 'today': '2026-11-03', 'amount': 8000000, 'accountId': 'b1', 'minimumBalance': 900000,
      'period': {'year': 2026, 'month': 11},
    });
    final floor = find.byKey(const ValueKey('safeline-floor-input'));
    String shown() => tester.widget<RowInput>(floor).controller.text;

    final budget = await pump(tester, DateTime(2026, 11, 3), window: window, isCredited: false);
    await tester.pump();
    expect(shown(), '5000');
    await tester.tap(find.byKey(const ValueKey('salary-credited-checkbox')));
    await tester.pump();
    expect(shown(), '9000');
    await tester.tap(find.byKey(const ValueKey('salary-credited-checkbox')));
    await tester.pump();
    expect(shown(), '5000');

    await tester.tap(find.byKey(const ValueKey('salary-credited-checkbox')));
    await tester.enterText(floor, '5000');
    await tester.tap(find.text('Save salary schedule'));
    await tester.pump();
    expect(budget.saved, {'income': 8000000, 'floor': 500000, 'bank': 'b1', 'credited': true, 'chosen': true});
  });
}
