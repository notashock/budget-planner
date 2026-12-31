import 'package:budget_mobile/models/account.dart';
import 'package:budget_mobile/models/goal.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/accounts_screen.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/screens/plan_screen.dart';
import 'package:budget_mobile/models/breakdown.dart';
import 'package:budget_mobile/screens/breakdown_screen.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/account_pills.dart';
import 'package:budget_mobile/widgets/breakdown_charts.dart';
import 'package:budget_mobile/widgets/card_plan.dart';
import 'package:budget_mobile/widgets/month_preview.dart';
import 'package:budget_mobile/widgets/plan_cards.dart';
import 'package:budget_mobile/widgets/plan_glance.dart';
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

  /// [wide]: Plan's timeline still overflows at phone
  /// width with test fonts (timeline_list.dart); fixing it is upgrade plan item 3.3.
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

      expect(find.text('SAVING FOR'), findsOneWidget);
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

    testWidgets('the account page shows the part of the savings kept there', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
            for (final a in f['accounts_bank'] as List) {
              (a as Map)['minimumBalance'] = 500000;
            }
            (((f['month_detail'] as Map)['accountSimulations'] as Map)[bankId] as Map)['savings'] = 320000;
          })))!;
      await pump(tester, budget, const AccountsScreen());
      await openAccount(tester, bankId);
      expect(find.text('Saved here'), findsOneWidget);
      expect(find.text('₹3,200.00'), findsOneWidget);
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
    testWidgets('Timeline like web: day headers, with no title or filters',
        (tester) async {
      // Dated in the past, so the timeline lists every day (the current month lists only today).
      final budget = (await tester.runAsync(() => FixtureBudget().load(edit: (f) {
            final month = (f['month_detail'] as Map)['month'] as Map;
            month['startDate'] = '2000-01-01';
            month['endDate'] = '2000-01-31';
          })))!;
      await pump(tester, budget, const PlanScreen(), wide: true);

      expect(find.text('Timeline'), findsNothing);
      expect(find.text('Below minimum'), findsNothing);
      expect(find.textContaining(RegExp(r'^\d+ (entry|entries)$')), findsWidgets);
      expect(find.textContaining(RegExp(r'^−.\d')), findsWidgets);
      expect(find.textContaining(RegExp(r'^\+.\d')), findsWidgets);
    });

    testWidgets('web order: hero, cash split, Due soon, and the hero opens Details', (tester) async {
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
      final hero = tester.getRect(find.byKey(const Key('plan-hero')));
      expect(hero.top, lessThan(tester.getRect(find.text("After today's bills")).top));
      expect(tester.getRect(find.text("After today's bills")).top, lessThan(tester.getRect(find.text('Due soon')).top));

      // Both sit in one card
      expect(find.descendant(of: find.byType(MonthHealthHero), matching: find.byType(CashAllocationBar)), findsOneWidget);

      await tester.tap(find.byKey(const Key('plan-hero')));
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Day'));
      await tester.pumpAndSettle();
      expect(find.text('Spending calendar'), findsOneWidget);
    });

    testWidgets('cards have a section and a pill, and each shows only that card', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
            final month = (f['month_detail'] as Map)['month'] as Map;
            month['endDate'] = '2000-01-31'; // a past month lists every day
            final sim = (f['month_detail'] as Map)['simulation'] as Map;
            sim['cards'] = [
              {
                'id': 'card-1',
                'name': 'HDFC Millennia',
                'creditLimit': 10000000,
                'outstanding': 6000000,
                'unbilled': 2000000,
                'openBill': {'statementId': 's1', 'amount': 4000000, 'remaining': 4000000, 'dueDate': '2026-11-05', 'isOverdue': true},
              },
              {'id': 'card-2', 'name': 'Axis Ace', 'creditLimit': 0, 'outstanding': 50000, 'unbilled': 50000, 'nextStatementDate': '2026-11-28'},
            ];
            final events = [
              for (final (id, name) in [('card-1', 'Headphones'), ('card-2', 'Snacks')])
                {'transactionId': id, 'label': name, 'name': name, 'date': '2026-11-03', 'day': 3, 'amount': -5000, 'isActual': true, 'isCardSpend': true, 'cardAccountId': id},
            ];
            for (final key in ['events', 'allEvents']) {
              if (sim[key] is List) sim[key] = [...sim[key] as List, ...events];
            }
          })))!;
      // The cards' own bills
      final amex = Map<String, dynamic>.from((fb.fixtures['cards'] as List).last as Map);
      final generated = Map<String, dynamic>.from((amex['statements'] as List).first as Map);
      fb.fixtures['cards'] = [
        {
          ...amex,
          'id': 'card-1',
          '_id': 'card-1',
          'statements': [
            {...generated, 'id': 's1', 'amount': 4000000, 'computedAmount': 4000000, 'remaining': 4000000, 'status': 'open', 'state': 'overdue'},
            {...generated, 'id': 's2', 'amount': 1500000, 'computedAmount': 1500000, 'paid': 1500000, 'remaining': 0, 'status': 'paid', 'state': 'paid'},
            {...generated, 'id': 's3', 'amount': 0, 'computedAmount': 0, 'remaining': 0, 'status': 'paid', 'state': 'paid'},
          ],
          'openBill': {...amex['openBill'] as Map, 'statementId': 's1', 'remaining': 4000000, 'isDraft': false, 'isOverdue': true},
        },
        {...amex, 'id': 'card-2', '_id': 'card-2', 'statements': [], 'openBill': null},
      ];
      await pump(tester, budget, const PlanScreen(), wide: true);
      await tester.pumpAndSettle();
      expect(find.byType(CardBills), findsNothing);

      // The pills are the only list of cards
      expect(find.text('Cards'), findsNothing);

      await tester.tap(find.byKey(const ValueKey('account-pill-card-1')));
      await tester.pumpAndSettle();
      expect(find.byType(PlanCardSummary), findsOneWidget);
      expect(find.byType(MonthHealthHero), findsNothing);
      expect(find.text('of ₹1,00,000'), findsOneWidget);
      expect(find.textContaining('Overdue since'), findsWidgets);
      expect(find.text('Limit left'), findsOneWidget);
      expect(find.text('Headphones'), findsOneWidget);
      expect(find.text('Snacks'), findsNothing);
      // Its bills: the one to pay and the paid one, not the empty one
      Finder inBills(Finder f) => find.descendant(of: find.byType(CardBills), matching: f);
      expect(inBills(find.text('₹40,000')), findsNWidgets(2));
      expect(inBills(find.text('Paid')), findsOneWidget);
      expect(inBills(find.text('₹0')), findsNothing);
      expect(inBills(find.text('Pay bill')), findsOneWidget);

      // What it owes opens its Details
      await tester.tap(find.byKey(const Key('plan-card-owed')));
      await tester.pumpAndSettle();
      expect(find.byType(BreakdownScreen), findsOneWidget);
      expect(fb.requests.any((r) => r.url.path.endsWith('/breakdown') && r.url.queryParameters['accountId'] == 'card-1'), isTrue);
      expect(find.text('Nov 2026'), findsOneWidget);
      expect(find.text('Paid in'), findsWidgets);
      expect(find.text('Balance'), findsNothing);
      expect(find.text('Cashflow'), findsNothing);
      await tester.tap(find.byKey(const ValueKey('breakdown-back')));
      await tester.pumpAndSettle();

      await tester.tap(find.text('Reset'));
      await tester.pumpAndSettle();
      expect(find.byType(PlanPreview), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('account-pill-card-2')));
      await tester.pumpAndSettle();
      expect(find.text('Snacks'), findsOneWidget);
      expect(find.text('No bills yet'), findsOneWidget);
      expect(find.text('Limit left'), findsNothing);

      // A swipe steps through the pills in their order, and stops at the last
      String chosen() => tester.widget<AccountPills>(find.byType(AccountPills)).selectedId;
      Future<void> swipe(double dx) async {
        await tester.drag(find.text('Snacks').hitTestable().evaluate().isEmpty ? find.text('Headphones') : find.text('Snacks'), Offset(dx, 0));
        await tester.pumpAndSettle();
      }
      expect(chosen(), 'card-2');
      await swipe(-400);
      expect(chosen(), 'card-2');
      await swipe(30); // too little
      expect(chosen(), 'card-2');
      await swipe(400);
      expect(chosen(), 'card-1');
      expect(find.text('Limit left'), findsOneWidget);
      await swipe(-400);
      expect(chosen(), 'card-2');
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

  test("a card's breakdown reads as what it owes", () {
    final month = {
      'key': '2026-11', 'year': 2026, 'month': 11, 'start': '2026-11-01', 'endBalance': -6000,
      'comparison': {'key': '2026-10', 'endBalance': {'previous': -5000, 'diff': -1000, 'pct': null}},
    };
    final b = Breakdown.ofCard({'months': [month], 'years': [{'key': '2026', 'year': 2026, 'endBalance': -6000, 'months': [month]}]});
    expect(b.months.single['endBalance'], 6000);
    expect(b.years.single.months.single['endBalance'], 6000);
    final change = b.months.single.comparison!['endBalance']!;
    expect((change.previous, change.diff, change.pct), (5000, 1000, 20));
  });

  test('an empty chart does not repeat a whole-rupee label', () => expect(niceTicks(0, 0), [0, 100]));

  testWidgets('a card in an earlier month still counts its unpaid bill as billed', (tester) async {
    final card = SimulatedCard.fromJson({'id': 'c', 'name': 'Visa', 'outstanding': 350000, 'unbilled': 150000, 'openBill': null});
    await tester.pumpWidget(MaterialApp(
      theme: AppTheme.lightTheme,
      home: Scaffold(body: PlanCardSummary(card: card, currencySymbol: '₹', onOpenDetails: () {})),
    ));
    expect(find.text('₹2,000'), findsOneWidget);
  });
}
