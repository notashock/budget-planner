import 'package:budget_mobile/engine/plan_insights.dart';
import 'package:budget_mobile/models/simulation.dart';
import 'package:budget_mobile/widgets/plan_glance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a card pill shows the limit left', () {
    expect(cardHeadroom(2000, 10000)!.ratio, 0.8);
    expect(cardHeadroom(2000, 10000)!.status, 'healthy');
    expect(cardHeadroom(6000, 10000)!.status, 'warning');
    expect(cardHeadroom(12000, 10000)!.status, 'breached');
    expect(cardHeadroom(2000, 0), isNull);
  });

  testWidgets('the money left is rounded down, never up', (tester) async {
    final allocation = buildCashAllocation(todayBalance: 13500050);
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: CashAllocationBar(todayBalance: 13500050, allocation: allocation, currencySymbol: '₹')),
    ));
    expect(find.text('₹1,35,000'), findsNWidgets(2)); // the balance and Free to spend
    expect(find.text('₹1,35,001'), findsNothing);
  });

  testWidgets('what is kept back opens Wealth, except on a closed month', (tester) async {
    final allocation = buildCashAllocation(todayBalance: 5000000, safetyFloor: 1000000, goalReserve: 500000);
    var opened = 0;
    Future<void> pump(VoidCallback? onOpen) => tester.pumpWidget(MaterialApp(
          home: Scaffold(body: CashAllocationBar(todayBalance: 5000000, allocation: allocation, currencySymbol: '₹', onOpenWealth: onOpen)),
        ));
    await pump(() => opened++);
    await tester.tap(find.text('Savings'));
    expect(opened, 1);
    await pump(null);
    expect(find.byKey(const ValueKey('open-wealth')), findsNothing);
  });

  testWidgets('savings hold the goal share and say what they are for', (tester) async {
    final simulation = SimulationResult.fromJson({
      'savings': 1500000,
      'savingsFor': [
        {'key': 'emergency', 'label': 'Emergency fund', 'amount': 1000000, 'remaining': 4700000},
        {'key': 'goal-1', 'label': 'Phone', 'amount': 500000, 'remaining': 0},
      ],
    });
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: CashAllocationBar(
          todayBalance: 5000000,
          allocation: buildCashAllocation(todayBalance: 5000000, safetyFloor: 1000000, goalReserve: 500000),
          currencySymbol: '₹',
          savingsFor: simulation.savingsFor,
        ),
      ),
    ));
    expect(find.text('₹15,000'), findsOneWidget);
    expect(find.text('Emergency fund (₹47,000 remaining)'), findsOneWidget);
    expect(find.text('Phone'), findsOneWidget);
    expect(SimulationResult.fromJson({}).savings, isNull);
  });

  testWidgets('what is planned on cards is listed apart from what is owed, and is not in the bar', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: CashAllocationBar(
          todayBalance: 5000000,
          allocation: buildCashAllocation(todayBalance: 5000000, cardReserve: 1000000),
          currencySymbol: '₹',
          cardPlanned: 246800,
        ),
      ),
    ));
    expect(find.text('Owed on cards'), findsOneWidget);
    expect(find.text('₹10,000'), findsOneWidget);
    expect(find.text('Planned on cards'), findsOneWidget);
    expect(find.text('₹2,468'), findsOneWidget);
    expect(find.bySemanticsLabel("Today's balance split: Owed on cards ₹10,000 (20%), Free to spend ₹40,000 (80%)"), findsOneWidget);
  });

  testWidgets('unbilled card spending shares the Due soon card, with what could pay it', (tester) async {
    final unbilled = UnbilledCards.fromJson({'amount': 1600000, 'status': 'savings', 'dueDate': '2026-12-08', 'fromFree': 1000000, 'fromSavings': 400000, 'fromMinimum': 200000, 'shortfall': 0})!;
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: DueSoonCard(events: const [], today: '2026-11-23', currencySymbol: '₹', unbilled: unbilled)),
    ));
    expect(find.text('₹16,000'), findsOneWidget);
    expect(find.text('Due 8 Dec'), findsOneWidget);
    expect(find.text('Free money'), findsOneWidget);
    expect(find.text('₹10,000'), findsOneWidget);
    expect(find.text('Savings'), findsOneWidget);
    expect(find.text('₹6,000'), findsOneWidget);
    expect(find.text('Short'), findsNothing);
    expect(find.byType(PlanCard), findsOneWidget);
    expect(find.byType(Divider), findsNothing);
    expect(find.text('Nothing to pay this week.'), findsOneWidget);
    expect(find.textContaining('No planned payments'), findsNothing);
    expect(tester.getTopLeft(find.text('Due soon')).dy, lessThan(tester.getTopLeft(find.text('Unbilled on cards')).dy));
  });

  testWidgets('due payments are one group of rows, each with its own mark-paid button', (tester) async {
    TimelineEvent e(String name, String date) => TimelineEvent.fromJson(
        {'id': name, 'transactionId': name, 'name': name, 'label': name, 'date': date, 'amount': -50000, 'itemType': 'planned-transaction', 'status': 'planned'});
    final paid = <String>[];
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(
        body: DueSoonCard(
          events: [e('Rent', '2026-11-23'), e('Gym', '2026-11-25')],
          today: '2026-11-23',
          currencySymbol: '₹',
          onPay: (e) => paid.add(e.name),
        ),
      ),
    ));
    expect(find.text('Rent'), findsOneWidget);
    // The edge of the 48 dp area, outside the drawn circle
    await tester.tapAt(tester.getTopLeft(find.bySemanticsLabel('Mark Gym as paid')) + const Offset(4, 24));
    expect(paid, ['Gym']);
  });

  test('no notice from an older server or with nothing unbilled', () {
    expect(UnbilledCards.fromJson(null), isNull);
    expect(UnbilledCards.fromJson({'amount': 0, 'status': 'free'}), isNull);
  });
}
