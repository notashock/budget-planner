import 'package:budget_mobile/engine/net_position.dart';
import 'package:budget_mobile/engine/plan_insights.dart';
import 'package:budget_mobile/models/simulation.dart';
import 'package:budget_mobile/widgets/timeline_list.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:provider/provider.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// Timeline shows only today in the current month; month switches show the skeleton.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  String iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  /// Three days around [mid], one spend on each.
  SimulationResult simAround(DateTime mid) {
    final dates = [for (final shift in [-1, 0, 1]) mid.add(Duration(days: shift))];
    final names = ['Yesterday spend', 'Today spend', 'Tomorrow spend'];
    return SimulationResult.fromJson({
      'days': [
        for (final (i, d) in dates.indexed)
          {'day': i + 1, 'date': iso(d), 'openingBalance': 100000, 'closingBalance': 99000},
      ],
      'allEvents': [
        for (final (i, d) in dates.indexed)
          {
            'id': 'e$i',
            'date': iso(d),
            'day': i + 1,
            'name': names[i],
            'amount': -1000,
            'runningBalance': 99000,
            'status': 'successful',
            'isPaid': true,
            'itemType': 'actual',
          },
      ],
    });
  }

  Future<void> pumpTimeline(WidgetTester tester, SimulationResult sim, {String? account, bool thisMonth = true}) async {
    // A month around today, or one two months back; the days list is sparse like the server's.
    final mid = thisMonth ? DateTime.now() : DateTime.now().subtract(const Duration(days: 60));
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: TimelineListWidget(
            simulation: sim,
            safetyFloor: 0,
            accountName: account,
            periodStart: iso(mid.subtract(const Duration(days: 10))),
            periodEnd: iso(mid.add(const Duration(days: 10))),
          ),
        ),
      ),
    ));
  }

  testWidgets("the current month's timeline lists only today's entries", (tester) async {
    await pumpTimeline(tester, simAround(DateTime.now()));
    expect(find.text('Today spend'), findsOneWidget);
    expect(find.text('Yesterday spend'), findsNothing);
    expect(find.text('Tomorrow spend'), findsNothing);
    expect(find.text('Today'), findsNothing);
    expect(find.text('Whole month'), findsNothing);
  });

  testWidgets("an account's timeline lists only that day too", (tester) async {
    await pumpTimeline(tester, simAround(DateTime.now()), account: 'HDFC');
    expect(find.text('Today spend'), findsOneWidget);
    expect(find.text('Yesterday spend'), findsNothing);
  });

  testWidgets('a month without today lists every day', (tester) async {
    await pumpTimeline(tester, simAround(DateTime.now().subtract(const Duration(days: 60))), thisMonth: false);
    for (final name in ['Yesterday spend', 'Today spend', 'Tomorrow spend']) {
      expect(find.text(name), findsOneWidget, reason: name);
    }
  });

  testWidgets('nothing today says so', (tester) async {
    final sim = simAround(DateTime.now());
    await pumpTimeline(
        tester,
        // Sparse like the server's: a day with no entries has no row
        SimulationResult.fromJson({'days': const [], 'allEvents': [for (final e in sim.allEvents) if (e.date != iso(DateTime.now())) e.raw]}));
    expect(find.text('Yesterday spend'), findsNothing);
    expect(find.text('Nothing today'), findsOneWidget);
  });

  testWidgets('a planned row has ✕ in place of the pencil, and opens on a tap', (tester) async {
    final today = iso(DateTime.now());
    TimelineEvent e(String id, Map<String, dynamic> raw) => TimelineEvent.fromJson(
        {'id': id, 'transactionId': id, 'date': today, 'day': DateTime.now().day, 'amount': -500, 'label': id, 'name': id, ...raw});
    final cancelled = <String>[];
    await tester.pumpWidget(ChangeNotifierProvider(create: (_) => BudgetProvider(), child: MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: TimelineListWidget(
            simulation: SimulationResult.fromJson(const {'days': [], 'allEvents': []}),
            safetyFloor: 0,
            events: [e('Bill', {'itemType': 'planned-transaction', 'status': 'planned'}), e('Tea', {'itemType': 'actual', 'isActual': true})],
            onEdit: (_) {},
            cancelFor: (e) => () => cancelled.add(e.name),
          ),
        ),
      ),
    )));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Edit entry'), findsOneWidget, reason: 'only the paid row');
    await tester.tap(find.byTooltip('Cancel Bill'));
    expect(cancelled, ['Bill']);
    final kind = find.byKey(const ValueKey('detail-kind'));
    expect(kind, findsNothing);
    await tester.tap(find.text('Bill'));
    await tester.pumpAndSettle();
    expect(kind, findsOneWidget);
    expect(tester.getTopLeft(kind).dy, inExclusiveRange(tester.getTopLeft(find.text('Bill')).dy, tester.getTopLeft(find.text('Tea')).dy),
        reason: 'inside its own card');
    await tester.tap(find.text('Bill'));
    await tester.pumpAndSettle();
    expect(kind, findsNothing);
  });

  testWidgets('a closed row says only its account and what that holds, or the unbilled amount of its card', (tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    TimelineEvent e(String name, Map<String, dynamic> raw) => TimelineEvent.fromJson({
          'transactionId': name, 'date': '2026-11-01', 'day': 1, 'amount': -500, 'balanceAfter': 900000, 'name': name, 'label': name, ...raw,
        });
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: TimelineListWidget(
          simulation: SimulationResult.fromJson(const {'days': [], 'allEvents': []}),
          safetyFloor: 0,
          accountNames: const {'b': 'HDFC Bank Salary Savings Account', 'w': 'Paytm', 'c': 'Millennia'},
          cardUnbilled: const {'c': 240000},
          events: [
            e('Rent', {'itemType': 'planned-transaction', 'isPending': true, 'dueDate': '2026-10-28', 'bankAccountId': 'b', 'accountBalanceAfter': 70000}),
            e('Shoes', {'itemType': 'actual', 'isActual': true, 'isCardSpend': true, 'cardAccountId': 'c'}),
            e('Top up', {'itemType': 'transfer', 'transferAmount': 100, 'sourceBankAccountId': 'b', 'destinationWalletId': 'w'}),
          ],
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text(' · ₹700.00'), findsOneWidget);
    expect(tester.getSize(find.text('HDFC Bank Salary Savings Account')).width, lessThanOrEqualTo(110));
    expect(find.text(' · ₹2,400.00 unbilled'), findsOneWidget);
    expect(find.text('HDFC Bank Salary Savings Account → Paytm'), findsOneWidget);
    for (final gone in ['Overdue', 'Paid', 'Transfer', 'due ', '9,000']) {
      expect(find.textContaining(gone), findsNothing, reason: gone);
    }
  });

  testWidgets("a card's page adds up only its spending, not a payment of its bill", (tester) async {
    TimelineEvent e(String name, Map<String, dynamic> raw) =>
        TimelineEvent.fromJson({'transactionId': name, 'date': '2026-11-01', 'day': 1, 'name': name, 'label': name, 'isActual': true, ...raw});
    Future<void> pump(String? cardId) => tester.pumpWidget(MaterialApp(
          home: Scaffold(
            body: TimelineListWidget(
              simulation: SimulationResult.fromJson(const {'days': [], 'allEvents': []}),
              safetyFloor: 0,
              cardId: cardId,
              events: [
                e('Groceries', {'amount': -45000, 'itemType': 'unplanned-transaction', 'isCardSpend': true, 'cardAccountId': 'c'}),
                e('Bill payment', {'amount': -200000, 'transferAmount': 200000, 'itemType': 'transfer', 'cardDestinationId': 'c'}),
              ],
            ),
          ),
        ));
    await pump('c');
    await tester.pumpAndSettle();
    expect(find.text('2 entries'), findsOneWidget);
    expect(find.textContaining('2,450'), findsNothing);
    await pump(null);
    await tester.pumpAndSettle();
    expect(find.textContaining('2,450'), findsOneWidget, reason: 'money out everywhere else');
  });

  testWidgets("today's entries can't be edited from the current month's timeline", (tester) async {
    final now = DateTime.now();
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: SingleChildScrollView(
          child: TimelineListWidget(
            simulation: SimulationResult.fromJson(const {'days': [], 'allEvents': []}),
            safetyFloor: 0,
            periodStart: iso(now),
            periodEnd: iso(now),
            events: [
              TimelineEvent.fromJson({
                'id': 'Tea', 'transactionId': 'Tea', 'date': iso(now), 'day': now.day,
                'amount': -500, 'label': 'Tea', 'name': 'Tea', 'itemType': 'actual', 'isActual': true,
              }),
            ],
            onEdit: (_) {},
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Tea'), findsOneWidget);
    expect(find.byTooltip('Edit entry'), findsNothing);
  });

  test('a transfer, held/lent money or a card bill is not a spend', () {
    TimelineEvent e(String itemType, int amount) =>
        TimelineEvent.fromJson({'id': itemType, 'date': '2026-11-01', 'amount': amount, 'itemType': itemType});
    expect(isSpendEvent(e('actual', -500)), isTrue);
    expect(isSpendEvent(e('actual', 500)), isFalse);
    for (final t in ['transfer', 'pass-through', 'card-bill']) {
      expect(isSpendEvent(e(t, -500)), isFalse, reason: t);
    }
  });

  test('Details splits paid from planned and works out what the month leaves', () {
    TimelineEvent e(int amount, Map<String, dynamic> raw) =>
        TimelineEvent.fromJson({'id': '$amount', 'date': '2026-11-01', 'amount': amount, 'itemType': 'actual', ...raw});
    final events = [
      e(-3000, {'isActual': true, 'category': 'Food'}),
      e(1000, {'isActual': true, 'itemType': 'actual-refund'}),
      e(-2000, {'itemType': 'planned-item', 'category': 'SIP'}),
      e(-9000, {'isActual': true, 'itemType': 'transfer'}),
      e(-4000, {'isActual': true, 'passThroughKind': 'lent_out'}),
    ];
    expect(splitPaidAndPlanned(events), (paid: 2000, planned: 2000));
    expect(investedAmount(events), 2000);
    expect(getNetPosition(10000, 4000, invested: 2000), (net: 6000, savedAndInvested: 8000, savingsRate: 0.8));
    expect(getNetPosition(0, 4000).savingsRate, isNull);
  });

  test("an account's timeline takes the all-accounts events that touch it, with its own balance", () {
    final sim = SimulationResult.fromJson({
      'days': const [],
      'allEvents': [
        {'id': 'spend', 'date': '2026-11-28', 'amount': -12000, 'itemType': 'actual', 'bankAccountId': 'hdfc',
          'balanceAfter': 500000, 'accountBalances': {'hdfc': 130000, 'upi': 370000}},
        {'id': 'upi-spend', 'date': '2026-11-28', 'amount': -500, 'itemType': 'actual', 'walletId': 'upi', 'balanceAfter': 499500},
        {'id': 'move', 'date': '2026-11-28', 'amount': -100000, 'itemType': 'transfer', 'transferAmount': 100000,
          'sourceBankAccountId': 'hdfc', 'destinationWalletId': 'upi', 'sourceAccountBalanceAfter': 30000,
          'destinationAccountBalanceAfter': 470000, 'balanceAfter': 499500},
        {'id': 'salary', 'date': '2026-11-26', 'amount': 8000000, 'itemType': 'salary', 'isSalary': true, 'balanceAfter': 9000000},
        {'id': 'swipe', 'date': '2026-11-27', 'amount': -2000, 'itemType': 'actual', 'isCardSpend': true, 'balanceAfter': 0},
      ],
    });
    final hdfc = eventsForAccount(sim, 'hdfc', isBank: true, isPrimary: true);
    expect([for (final e in hdfc) e.id], ['spend', 'move', 'salary']);
    expect(hdfc.first.runningBalance, 130000, reason: "the account's own balance, not the total");
    expect(hdfc[1].amount, -100000, reason: 'a transfer out of the account');

    final upi = eventsForAccount(sim, 'upi', isBank: false);
    expect([for (final e in upi) e.id], ['upi-spend', 'move']);
    expect(upi[1].amount, 100000, reason: 'a transfer in');
    expect(upi[1].runningBalance, 470000);
  });

  testWidgets('switching month counts as loading until the new month arrives', (tester) async {
    final fb = FixtureBudget();
    final budget = (await tester.runAsync(fb.load))!;
    expect(budget.isSwitchingMonth, isFalse);
    final info = budget.monthInfo!;
    await tester.runAsync(() async {
      final next = budget.switchMonth(info.year + 1, info.month);
      expect(budget.isSwitchingMonth, isTrue);
      await next;
    });
  });
}
