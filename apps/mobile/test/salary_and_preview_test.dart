import 'package:budget_mobile/engine/calendar.dart';
import 'package:budget_mobile/engine/daily_brief.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/models/salary_window.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/screens/plan_screen.dart';
import 'package:budget_mobile/widgets/plan_glance.dart';
import 'package:budget_mobile/widgets/month_menu.dart';
import 'package:budget_mobile/widgets/salary_reminder.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// ADR 0099: the salary reminder, and what a month that is over shows.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  Future<BudgetProvider> load(WidgetTester tester, [void Function(Map<String, dynamic>)? edit]) async =>
      (await tester.runAsync(() => FixtureBudget().load(edit: edit)))!;

  Future<void> pump(WidgetTester tester, BudgetProvider budget, Widget screen) async {
    tester.view.physicalSize = const Size(393 * 2.5, 2600 * 2.5);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(value: budget, child: MaterialApp(home: Scaffold(body: screen))));
    for (var i = 0; i < 5; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 400));
    }
  }

  test('says when the salary is expected, as web does', () {
    String? title(String today) => salaryReminder('2026-12-30', today)?.title;
    expect(title('2026-12-26'), isNull);
    expect(title('2026-12-27'), 'Salary expected in 3 days');
    expect(title('2026-12-29'), 'Salary expected tomorrow');
    expect(title('2026-12-30'), 'Salary expected today');
    expect(salaryReminder('2026-12-30', '2027-01-02'), (title: 'Salary not logged yet', isLate: true));
    expect(salaryReminder(null, '2026-12-30'), isNull);
    expect(expectedSalaryDate({'nextSalary': {'expectedDate': '2026-12-30'}}), '2026-12-30');
    expect(expectedSalaryDate({}), isNull);
  });

  test('a cycle still waiting for its salary keeps its name', () {
    expect(formatPeriodLabel({'startDate': '2026-11-30', 'endDate': '2027-01-01', 'plannedEndDate': '2026-12-29'}), 'Nov - Dec 2026');
  });

  test('the amount on Plan says what it is, as web does', () {
    final waiting = {'isWaiting': true, 'nextSalary': {'expectedDate': '2026-12-30'}};
    expect(spendCaption(const {}, '2026-12-20', 10), (label: 'safe to spend today', note: '10 days left'));
    expect(spendCaption(const {}, '2026-12-29', 1).note, '1 day left');
    expect(spendCaption(waiting, '2026-12-30', 1), (label: 'left to spend', note: 'salary due today'));
    expect(spendCaption(waiting, '2027-01-02', 1).note, 'salary 3 days late');
    expect(spendCaption(const {'isWaiting': true}, '2027-01-02', 1).note, isNull);
  });

  testWidgets('waiting for a late salary: Plan shows all that is left and no days', (tester) async {
    final today = DateTime.now();
    final budget = await load(tester, (f) {
      final due = today.subtract(const Duration(days: 1)).toIso8601String().substring(0, 10);
      (f['month_detail']['month'] as Map)
        ..['isWaiting'] = true
        ..['nextSalary'] = {'expectedDate': due};
    });
    await pump(tester, budget, const PlanScreen());
    expect(find.text('left to spend · salary 1 day late'), findsOneWidget);
    expect(find.textContaining('safe to spend today'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  test('notifies two days before, on the day and two days after, never in the past', () {
    List<ScheduledBrief> briefs(DateTime now, {bool on = true}) =>
        salaryBriefs(expectedDate: '2026-12-30', now: now, amount: 8000000, currencySymbol: '₹', settings: BriefSettings(salaryOn: on));
    final all = briefs(DateTime(2026, 12, 10));
    expect(all.map((b) => b.at), [DateTime(2026, 12, 28, 8), DateTime(2026, 12, 30, 8), DateTime(2027, 1, 1, 8)]);
    expect(all.map((b) => b.title), ['Salary expected in 2 days', 'Salary expected today', 'Salary not logged yet']);
    expect(all.first.body, startsWith('₹80,000 · '));
    expect(all.map((b) => b.id), [kSalaryIdBase, kSalaryIdBase + 1, kSalaryIdBase + 2]);
    expect(briefs(DateTime(2026, 12, 30, 9)).single.title, 'Salary not logged yet');
    expect(briefs(DateTime(2026, 12, 10), on: false), isEmpty);
  });

  testWidgets('the reminder on Plan opens the income form', (tester) async {
    final today = DateTime.now().add(const Duration(days: 1));
    final budget = await load(tester, (f) {
      (f['month_detail']['month'] as Map)['nextSalary'] = {'expectedDate': today.toIso8601String().substring(0, 10)};
    });
    await pump(tester, budget, const PlanScreen());
    expect(find.descendant(of: find.byType(SalaryReminder), matching: find.text('Salary expected tomorrow')), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('salary-reminder-log')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(find.byType(UnifiedEntryModal), findsOneWidget);
  });

  group('a month that is over', () {
    setUp(() => previewClock = () => DateTime(2026, 12, 15));

    testWidgets('shows what happened on Plan in place of safe to spend', (tester) async {
      await pump(tester, await load(tester), const PlanScreen());
      expect(find.byKey(const ValueKey('plan-preview')), findsOneWidget);
      expect(find.text('spent in Nov'), findsOneWidget);
      expect(find.text('In short'), findsOneWidget);
      expect(find.text('Categories'), findsOneWidget);
      expect(find.byType(MonthHealthHero), findsNothing);
      expect(find.byType(DueSoonCard), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('shows how it ended on Wealth, and nothing to add', (tester) async {
      final split = {'income': 8000000, 'needs': 3000000, 'wants': 2000000, 'saved': 3000000, 'needsShare': 38, 'wantsShare': 25, 'savedShare': 38};
      final budget = await load(tester, (f) {
        f['/api/v1/wealth/2026/11'] = {
          'key': '2026-11',
          'month': {'key': '2026-11', 'year': 2026, 'month': 11, ...split, 'before': null},
          'close': {'on': '2026-11-29', 'netCash': 9000000, 'opening': 7000000, 'saved': 2000000, 'income': 8000000, 'spent': 5000000, 'invested': 1000000},
        };
      });
      await pump(tester, budget, const Column(children: [GoalsHeaderActions(), Expanded(child: GoalsScreen())]));
      expect(find.text('₹90,000'), findsNWidgets(2));
      expect(find.textContaining('Up ₹20,000 in Nov', findRichText: true), findsOneWidget);
      expect(find.text('Started with'), findsOneWidget);
      expect(find.text('Invested'), findsOneWidget);
      expect(find.text('Card bill timing'), findsNothing);
      expect(find.text('38%'), findsNWidgets(2));
      expect(find.text('Net worth'), findsNothing);
      expect(find.byKey(const ValueKey('wealth-add')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });
}
