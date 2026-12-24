import 'package:budget_mobile/models/goal.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/accounts_screen.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/screens/plan_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// Accounts, Goals and Plan on the typed models, with the recorded month.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  // Ids as recorded (they change when fixtures are re-recorded).
  final bankId = (fixture('accounts_bank') as List).first['id'] as String;
  final walletId = (fixture('accounts_wallet') as List).first['id'] as String;

  /// [wide]: Plan's chart and timeline still overflow at phone
  /// width with test fonts (step_line_chart.dart,
  /// timeline_list.dart); fixing them is upgrade plan item 3.3.
  Future<void> pump(WidgetTester tester, BudgetProvider budget, Widget screen, {bool wide = false}) async {
    tester.view.physicalSize = Size(wide ? 2400 : 1080, 4000);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: budget,
      child: MaterialApp(home: screen),
    ));
    await tester.pump();
  }

  /// Lets queued writes (fake clock) and the mock HTTP calls (real clock) finish.
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 5; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    }
    await tester.pump();
  }

  Map<String, dynamic> goal(Map<String, dynamic> f) => (f['goals'] as List).first as Map<String, dynamic>;

  group('Goals', () {
    Future<void> openGoal(WidgetTester tester, String id) async {
      await tester.tap(find.byKey(ValueKey('goal-$id')));
      await tester.pumpAndSettle();
    }

    testWidgets('a goal the engine has not evaluated says so, not "floor breach risk"', (tester) async {
      final fb = FixtureBudget();
      // The server now evaluates logged goals, so drop the recorded recommendation
      // to cover a goal the engine has not evaluated (yet).
      final budget = (await tester.runAsync(() => fb.load(edit: (f) => goal(f).remove('recommendation'))))!;
      expect(budget.goalModels.single.recommendation, isNull);
      await pump(tester, budget, const GoalsScreen());

      expect(find.text('SAVING'), findsOneWidget);
      expect(find.text('No safe purchase date checked yet'), findsOneWidget);
      expect(find.textContaining('Floor breach risk'), findsNothing);

      await openGoal(tester, budget.goalModels.single.id);
      expect(find.text('Medium priority'), findsOneWidget, reason: 'priority 1 is medium');
      expect(find.text('No safe purchase date checked yet.'), findsOneWidget);
      expect(find.text('Schedule'), findsNothing);
    });

    testWidgets('a feasible goal sits on the Ready to buy shelf and schedules', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
            goal(f)
              ..['status'] = 'active'
              ..['recommendation'] = {'feasible': true, 'recommendedDay': 24, 'recommendedDate': '2026-11-24', 'explanation': 'ok'};
          })))!;
      await pump(tester, budget, const GoalsScreen());

      expect(find.text('READY TO BUY'), findsOneWidget);
      expect(find.textContaining('Safe from'), findsOneWidget);
      final id = budget.goalModels.single.id;
      await openGoal(tester, id);
      expect(find.textContaining('Fits this month'), findsOneWidget);
      await tester.tap(find.byKey(ValueKey('goal-action-$id')));
      await settle(tester);
      expect(fb.writes, contains('POST /api/v1/goals/$id/schedule'));
    });

    testWidgets('a deferred goal (the server says "deferred") is Later and offers Reactivate', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) => goal(f)['status'] = 'deferred')))!;
      expect(budget.goalModels.single.status, GoalStatus.deferred);
      await pump(tester, budget, const GoalsScreen());

      expect(find.text('LATER'), findsOneWidget);
      await openGoal(tester, budget.goalModels.single.id);
      await tester.tap(find.text('Reactivate'));
      await settle(tester);
      expect(fb.writes, contains('POST /api/v1/goals/${budget.goalModels.single.id}/reactivate'));
    });

    testWidgets('delete asks first; Keep sends nothing', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(fb.load))!;
      await pump(tester, budget, const GoalsScreen());
      final id = budget.goalModels.single.id;
      await openGoal(tester, id);

      Future<void> askDelete() async {
        await tester.tap(find.byKey(ValueKey('goal-menu-$id')));
        await tester.pumpAndSettle();
        await tester.tap(find.byKey(ValueKey('delete-goal-$id')));
        await tester.pumpAndSettle();
      }

      await askDelete();
      expect(find.text('Delete "Headphones"?'), findsOneWidget);
      await tester.tap(find.text('Keep'));
      await tester.pumpAndSettle();
      expect(fb.writes, isEmpty);

      await askDelete();
      await tester.tap(find.text('Delete'));
      await settle(tester);
      expect(fb.writes, ['DELETE /api/v1/goals/$id']);
    });
  });

  group('Accounts', () {
    Future<void> openAccount(WidgetTester tester, String id) async {
      await tester.tap(find.byKey(ValueKey('account-$id')));
      await tester.pumpAndSettle();
    }

    testWidgets('web layout: total, then inset Bank accounts and Wallets sections', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(fb.load))!;
      await pump(tester, budget, const AccountsScreen());

      expect(find.text('BANK & WALLETS'), findsOneWidget, reason: 'no server net worth in the fixture');
      expect(find.text('BANK ACCOUNTS'), findsOneWidget);
      expect(find.text('WALLETS'), findsOneWidget);
      expect(find.text('Inter-Account Transfers (1)'), findsNothing, reason: 'web has no transfers list here');
    });

    testWidgets('the account page lists recent activity, in and out', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(fb.load))!;
      await pump(tester, budget, const AccountsScreen());

      await openAccount(tester, bankId);
      expect(find.text('RECENT ACTIVITY'), findsOneWidget);
      expect(find.text('Minimum balance'), findsOneWidget);
      expect(find.textContaining('−₹1,000.00'), findsOneWidget, reason: 'the transfer leaves Main');

      await tester.tap(find.byKey(const ValueKey('account-back')));
      await tester.pumpAndSettle();
      await openAccount(tester, walletId);
      expect(find.textContaining('+₹1,000.00'), findsOneWidget, reason: 'and arrives in UPI');
    });

    testWidgets('shows the saved last 4 digits (server field accountNumberMasked)', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(
        () => fb.load(edit: (f) => (f['accounts_bank'] as List).first['accountNumberMasked'] = '4321'),
      ))!;
      await pump(tester, budget, const AccountsScreen());
      expect(find.textContaining('•••• 4321'), findsOneWidget);
    });

    testWidgets('an unknown balance is shown as unavailable, never as the opening balance', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
            (f['accounts_wallet'] as List).first
              ..remove('currentBalance')
              ..['openingBalance'] = 999900;
            final detail = f['month_detail'] as Map<String, dynamic>;
            (detail['accountSimulations'] as Map).remove(walletId);
            ((detail['simulation'] as Map)['accountBalances'] as Map?)?.remove(walletId);
          })))!;
      await pump(tester, budget, const AccountsScreen());

      final tile = find.byKey(ValueKey('account-$walletId'));
      expect(find.descendant(of: tile, matching: find.text('Balance unavailable')), findsOneWidget);
      expect(find.text('₹9,999.00'), findsNothing);
    });

    testWidgets('an account that still holds money offers to move it out first', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(
          () => fb.load(edit: (f) => (f['accounts_bank'] as List).first['currentBalance'] = 505050)))!;
      await pump(tester, budget, const AccountsScreen());

      await openAccount(tester, bankId);
      await tester.tap(find.byKey(ValueKey('account-menu-$bankId')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Archive'));
      await tester.pumpAndSettle();
      expect(find.text('Archive Main?'), findsNothing);
      expect(find.textContaining('out first'), findsOneWidget);
      await tester.tap(find.text('Move money'));
      await tester.pumpAndSettle();
      final sheet = tester.widget<UnifiedEntryModal>(find.byType(UnifiedEntryModal));
      expect(sheet.initialType, EntryType.transfer);
      expect(sheet.initialSourceAccountId, bankId);
      expect(find.text('5050.50'), findsOneWidget);
      expect(fb.writes, isEmpty);
    });

    testWidgets('archiving an empty account asks first', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(
          () => fb.load(edit: (f) => (f['accounts_bank'] as List).first['currentBalance'] = 0)))!;
      await pump(tester, budget, const AccountsScreen());

      await openAccount(tester, bankId);
      await tester.tap(find.byKey(ValueKey('account-menu-$bankId')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Archive'));
      await tester.pumpAndSettle();
      expect(find.text('Archive Main?'), findsOneWidget);
      await tester.tap(find.text('Keep'));
      await tester.pumpAndSettle();
      expect(fb.writes, isEmpty);
    });

    testWidgets('adding a bank needs a name and sends the digits as accountNumberMasked', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(fb.load))!;
      await pump(tester, budget, Scaffold(appBar: AppBar(actions: const [AccountsAddMenu()]), body: const AccountsScreen()));

      await tester.tap(find.byKey(const ValueKey('accounts-add-menu')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Bank account'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('add-account-submit')));
      await tester.pump();
      expect(find.text('Enter a name'), findsOneWidget);
      expect(fb.writes, isEmpty);

      await tester.enterText(find.byKey(const ValueKey('add-account-name')), 'HDFC');
      await tester.enterText(find.byKey(const ValueKey('add-account-mask')), '1234');
      await tester.tap(find.byKey(const ValueKey('add-account-submit')));
      await settle(tester);

      final post = fb.requests.firstWhere((r) => r.method == 'POST' && r.url.path == '/api/v1/accounts');
      expect(post.body, contains('"accountNumberMasked":"1234"'));
      expect(post.body, isNot(contains('"accountNumberMask"')));
    });
  });

  group('Plan', () {
    testWidgets('Timeline like web: title, filter tabs with counts, day headers; Income shows only money in',
        (tester) async {
      // Dated in the past, so the timeline lists every day (the current month lists only today).
      final budget = (await tester.runAsync(() => FixtureBudget().load(edit: (f) {
            final month = (f['month_detail'] as Map)['month'] as Map;
            month['startDate'] = '2000-01-01';
            month['endDate'] = '2000-01-31';
          })))!;
      await pump(tester, budget, const PlanScreen(), wide: true);

      expect(find.text('Timeline'), findsOneWidget);
      for (final id in ['all', 'incomes', 'planned', 'actuals', 'breaches']) {
        expect(find.byKey(Key('timeline-filter-$id')), findsOneWidget);
      }
      expect(find.textContaining(RegExp(r'^\d+ (entry|entries)$')), findsWidgets);
      expect(find.textContaining(RegExp(r'^−.\d')), findsWidgets);

      await tester.tap(find.byKey(const Key('timeline-filter-incomes')));
      await tester.pump();
      expect(find.textContaining(RegExp(r'^−.\d')), findsNothing, reason: 'no money-out rows under Income');
      expect(find.textContaining(RegExp(r'^\+.\d')), findsWidgets);
    });

    testWidgets('web order: hero, cash split, Due soon, then Details opens the review with the chart and tiles', (tester) async {
      final fb = FixtureBudget();
      // The fixture month is Nov 2026; keep its cycle current whatever today's date is
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
        ((f['periods'] as List).first as Map)['endDate'] = '2099-12-31';
        ((f['month_detail'] as Map)['month'] as Map)['endDate'] = '2099-12-31';
      })))!;
      await pump(tester, budget, const PlanScreen(), wide: true);

      expect(find.textContaining('safe to spend today'), findsOneWidget);
      expect(find.text("After today's bills"), findsOneWidget);
      expect(find.text('Due soon'), findsOneWidget);
      expect(find.text('Daily balance'), findsNothing);
      final hero = tester.getRect(find.byKey(const Key('plan-hero')));
      expect(hero.top, lessThan(tester.getRect(find.text("After today's bills")).top));
      expect(tester.getRect(find.text("After today's bills")).top, lessThan(tester.getRect(find.text('Due soon')).top));

      // Details sits at the right of the timeline's heading ("Today" in the current month) and opens the breakdown,
      // which holds the chart; the month review is one step further.
      final details = tester.getRect(find.byKey(const Key('plan-details-toggle')));
      final timeline = tester.getRect(find.text('Today').first);
      expect(details.left, greaterThan(timeline.right));
      expect(details.top, lessThan(timeline.bottom));
      await tester.tap(find.byKey(const Key('plan-details-toggle')));
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Day'));
      await tester.pumpAndSettle();
      expect(find.text('Daily balance'), findsOneWidget);
      await tester.tap(find.text('Month'));
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(find.byKey(const ValueKey('open-month-review')), 300);
      await tester.tap(find.byKey(const ValueKey('open-month-review')));
      for (var i = 0; i < 5; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(find.text('Month Review'), findsOneWidget);
    });

    testWidgets("an account view uses that account's simulation and says so", (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(fb.load))!;
      await pump(tester, budget, const PlanScreen(), wide: true);

      await tester.tap(find.text('Main').first);
      await tester.pump();
      expect(find.textContaining('Showing only', findRichText: true), findsOneWidget);
    });

    testWidgets("without that account's simulation, it does not label all-accounts numbers as one account",
        (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(
        () => fb.load(edit: (f) => ((f['month_detail'] as Map)['accountSimulations'] as Map).remove(bankId)),
      ))!;
      await pump(tester, budget, const PlanScreen(), wide: true);

      await tester.tap(find.text('Main').first);
      await tester.pump();
      expect(find.textContaining('Showing only', findRichText: true), findsNothing);
    });
  });
}
