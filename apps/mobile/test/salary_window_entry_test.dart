// Salary is logged from the entry sheet's Income tab, only in its window
// (payday ± 5 days after the last salary).
import 'package:budget_mobile/models/month_detail.dart';
import 'package:budget_mobile/models/salary_window.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fixture_budget.dart';

String _iso(DateTime d) => '${d.year}-${'${d.month}'.padLeft(2, '0')}-${'${d.day}'.padLeft(2, '0')}';
final _now = DateTime.now();
String _day(int offset) => _iso(DateTime(_now.year, _now.month, _now.day + offset));

/// The user's case: paid 30 Oct, payday 30 Nov, window 25 Nov – 5 Dec, today 28 Nov.
Map<String, dynamic> _window(String state, {String? today}) => {
      'lastCreditedDate': '2026-10-30', 'expectedDate': '2026-11-30', 'opensOn': '2026-11-25', 'closesOn': '2026-12-05',
      'state': state, 'today': today ?? '2026-11-28', 'amount': 8000000, 'accountId': 'b1',
      'period': {'year': 2026, 'month': 11, 'isSalaryCredited': true},
    };

class FakeBudget extends BudgetProvider {
  FakeBudget(this.window);
  final Map<String, dynamic> window;
  Map<String, dynamic>? credited;

  @override
  Future<SalaryWindow?> getSalaryWindow() async => SalaryWindow.fromJson(window);

  @override
  MonthInfo? get monthInfo => MonthInfo.fromJson(const {'_id': 'm1', 'year': 2026, 'month': 11, 'isSalaryCredited': true});

  @override
  List<dynamic> get bankAccounts => [{'_id': 'b1', 'name': 'HDFC', 'isPrimary': true, 'openingBalance': 0}];

  @override
  List<dynamic> get wallets => const [];

  @override
  List<dynamic> get creditCards => const [];

  @override
  List<dynamic> get transactions => [
        {'_id': 'rent', 'name': 'Rent', 'status': 'planned', 'origin': 'planned', 'amount': 2500000, 'date': '2026-11-28', 'isFixed': true, 'recurrence': 'monthly'},
        {'_id': 'dinner', 'name': 'Dinner', 'status': 'planned', 'origin': 'planned', 'amount': 200000, 'date': '2026-11-29', 'isFixed': false, 'recurrence': 'monthly'},
        {'_id': 'gift', 'name': 'Gift', 'status': 'planned', 'origin': 'planned', 'amount': 100000, 'date': '2026-11-29', 'isFixed': false},
      ];

  @override
  Future<void> creditSalary({num? amount, String? bankAccountId, String? date, bool late = false, int? year, int? month, int? safetyFloor}) async {
    credited = {
      'amount': amount, 'bank': bankAccountId, 'date': date, 'late': late, 'year': year, 'month': month,
      if (safetyFloor != null) 'floor': safetyFloor,
    };
  }
}

Future<FakeBudget> open(WidgetTester tester, Map<String, dynamic> window, {EntryType type = EntryType.income}) async {
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = const Size(1080, 2600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final budget = FakeBudget(window);
  await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
    value: budget,
    child: MaterialApp(
      home: Builder(
        builder: (ctx) => Scaffold(
          body: Center(
            child: ElevatedButton(
              onPressed: () => showModalBottomSheet(
                context: ctx,
                isScrollControlled: true,
                builder: (_) => UnifiedEntryModal(initialType: type),
              ),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    ),
  ));
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
  return budget;
}

void main() {
  test('logging the salary of a next month that already exists opens that month', () async {
    final fb = FixtureBudget();
    final budget = await fb.load();
    // Started by hand before payday: the server credits it and names no new month
    final y = budget.currentMonth == 12 ? budget.currentYear + 1 : budget.currentYear, m = budget.currentMonth % 12 + 1;
    (fb.fixtures['periods'] as List).add({'_id': 'next', 'year': y, 'month': m, 'isSalaryCredited': true});
    await budget.creditSalary(amount: 5000000, date: _day(0), year: y, month: m);
    expect((budget.currentYear, budget.currentMonth), (y, m));
    expect(fb.requests.map((r) => r.url.path), contains('/api/v1/periods/$y/$m'));
  });

  group('SalaryWindow', () {
    final w = SalaryWindow.fromJson(_window('open'));
    test('reads the window and the period it credits', () {
      expect((w.opensOn, w.closesOn, w.amount, w.year, w.month), ('2026-11-25', '2026-12-05', 8000000, 2026, 11));
      expect(w.message, 'Expected 30 Nov · can be logged 25 Nov – 5 Dec');
    });
    test('takes dates from the opening day to today, after the last salary', () {
      expect(w.allows('2026-11-24'), isFalse);
      expect(w.allows('2026-11-25'), isTrue);
      expect(w.allows('2026-11-28'), isTrue);
      expect(w.allows('2026-11-29'), isFalse); // after today
    });
    test('before and after the window', () {
      expect(SalaryWindow.fromJson(_window('before', today: '2026-11-20')).message, 'Next salary can be logged from 25 Nov');
      final late = SalaryWindow.fromJson(_window('late', today: '2026-12-07'));
      expect(late.message, 'Your salary was due by 5 Dec. Logging it now marks it late.');
      expect((late.canLog, late.isLate), (true, true));
    });
    test('the salary just logged stays editable for 5 days', () {
      // Logged 30 Nov: the next window (around 1 Jan) is not open, but 30 Nov can still be fixed.
      Map<String, dynamic> after(String today) => {..._window('before', today: today), 'lastCreditedDate': '2026-11-30'};
      expect(SalaryWindow.fromJson(after('2026-11-30')).canEditLast, isTrue);
      expect(SalaryWindow.fromJson(after('2026-12-05')).canEditLast, isTrue);
      expect(SalaryWindow.fromJson(after('2026-12-06')).canEditLast, isFalse);
    });
    test('carryPreview: unpaid one-time and Fixed move, unpaid Variable drops, monthly plans repeat', () {
      final c = carryPreview(FakeBudget(_window('open')).transactions.map(Transaction.fromJson).toList());
      expect(c.moved, ['Rent', 'Gift']);
      expect(c.dropped, ['Dinner']);
      expect(c.repeated, ['Rent', 'Dinner']);
    });
  });

  // The sheet dates the entry today, so these windows are built around the real today.
  testWidgets('inside the window: Salary is chosen (amount left empty), and logs the salary', (tester) async {
    final budget = await open(tester, {..._window('open'), 'lastCreditedDate': _day(-29), 'opensOn': _day(-3), 'closesOn': _day(7), 'today': _day(0)});
    expect(find.text('Salary'), findsOneWidget);
    expect(find.byKey(const ValueKey('entry-salary-window')), findsOneWidget);
    expect(find.text('Moves in, still owed: Rent, Gift'), findsOneWidget);
    expect(find.text('Dropped (Variable, unpaid): Dinner'), findsOneWidget);
    expect(find.byKey(const ValueKey('entry-income-note')), findsNothing);
    // No autofill: the user types the amount
    expect(tester.widget<TextField>(find.descendant(of: find.byKey(const ValueKey('entry-amount')), matching: find.byType(TextField))).controller!.text, isEmpty);
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '80000');
    await tester.pump();

    await tester.tap(find.text('Add'));
    await tester.pumpAndSettle();
    expect(budget.credited, {'amount': 8000000, 'bank': 'b1', 'date': _day(0), 'late': false, 'year': 2026, 'month': 11});
    expect(find.text('Salary logged'), findsOneWidget);
  });

  testWidgets('the raised minimum balance is shown with the salary, and sent only when changed', (tester) async {
    final window = {..._window('open'), 'lastCreditedDate': _day(-29), 'opensOn': _day(-3), 'closesOn': _day(7), 'today': _day(0), 'minimumBalance': 1400000};
    final field = find.byKey(const ValueKey('entry-minimum-balance'));
    for (final typed in [null, '12000']) {
      final budget = await open(tester, window);
      expect(tester.widget<TextField>(field).controller!.text, '14000');
      await tester.enterText(find.byKey(const ValueKey('entry-amount')), '80000');
      if (typed != null) await tester.enterText(field, typed);
      await tester.pump();
      await tester.tap(find.text('Add'));
      await tester.pumpAndSettle();
      expect(budget.credited?['floor'], typed == null ? null : 1200000);
    }
  });

  testWidgets('Add spend inside the salary window opens with an empty amount', (tester) async {
    await open(tester, {..._window('open'), 'lastCreditedDate': _day(-29), 'opensOn': _day(-3), 'closesOn': _day(7), 'today': _day(0)},
        type: EntryType.transaction);
    expect(tester.widget<TextField>(find.descendant(of: find.byKey(const ValueKey('entry-amount')), matching: find.byType(TextField))).controller!.text, isEmpty);
  });

  testWidgets('before the window: Salary is not offered, by its name either, and the note says when it opens', (tester) async {
    final budget = await open(tester, {..._window('before'), 'opensOn': _day(3), 'today': _day(0)});
    expect(find.byKey(const ValueKey('entry-pick-Salary')), findsNothing);
    final note = tester.widget<Text>(find.byKey(const ValueKey('entry-income-note')));
    expect(note.data, contains('Next salary can be logged from'));
    await tester.tap(find.byKey(const ValueKey('entry-pick-Other')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('entry-custom-source')), 'salary');
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '80000');
    await tester.enterText(find.byKey(const ValueKey('entry-place')), 'Office');
    await tester.pump();
    await tester.tap(find.text('Add'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('entry-error')), findsOneWidget);
    expect(budget.credited, isNull);
  });

  testWidgets('after the window: still loggable, sent as late', (tester) async {
    final budget = await open(tester, {..._window('late'), 'lastCreditedDate': _day(-40), 'opensOn': _day(-15), 'closesOn': _day(-5), 'today': _day(0)});
    expect(find.textContaining('Logging it now marks it late'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '80000');
    await tester.pump();
    await tester.tap(find.text('Add'));
    await tester.pumpAndSettle();
    expect(budget.credited?['late'], isTrue);
  });
}
