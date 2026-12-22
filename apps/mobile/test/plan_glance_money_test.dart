import 'package:budget_mobile/engine/plan_insights.dart';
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
}
