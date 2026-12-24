import 'package:budget_mobile/engine/plan_insights.dart';
import 'package:budget_mobile/models/simulation.dart';
import 'package:budget_mobile/widgets/plan_glance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('the money left is rounded down, never up', (tester) async {
    final allocation = buildCashAllocation(todayBalance: 13500050);
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: CashAllocationBar(todayBalance: 13500050, allocation: allocation, currencySymbol: '₹')),
    ));
    expect(find.text('₹1,35,000'), findsNWidgets(2)); // the balance and Free to spend
    expect(find.text('₹1,35,001'), findsNothing);
  });

  testWidgets('unbilled card spending shows as its own notice with the engine\'s words', (tester) async {
    const message = 'Your balance can pay this now, but only by giving up ₹4,000 of your ₹8,000 goal savings.';
    final unbilled = UnbilledCards.fromJson({'amount': 1600000, 'status': 'savings', 'dueDate': '2026-12-08', 'message': message})!;
    await tester.pumpWidget(MaterialApp(
      home: Scaffold(body: UnbilledCardsNotice(unbilled: unbilled, currencySymbol: '₹')),
    ));
    expect(find.text('₹16,000'), findsOneWidget);
    expect(find.textContaining('due 8 Dec'), findsOneWidget);
    expect(find.text(message), findsOneWidget);
  });

  test('no notice from an older server or with nothing unbilled', () {
    expect(UnbilledCards.fromJson(null), isNull);
    expect(UnbilledCards.fromJson({'amount': 0, 'status': 'free'}), isNull);
  });
}
