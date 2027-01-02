import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/models/account.dart';
import 'package:budget_mobile/widgets/card_payability.dart';

void main() {
  final json = {
    'status': 'short', 'bandLabel': 'Short', 'leftBeforeSavings': 120000, 'leftWithSavings': 220000, 'rate': 15000,
    'bills': [
      {'kind': 'billed', 'amount': 200000, 'dueDate': '2026-12-08', 'fromFree': 200000, 'fromSavings': 0, 'shortfall': 0},
      {'kind': 'next', 'amount': 400000, 'dueDate': '2027-01-08', 'fromFree': 250000, 'fromSavings': 100000, 'shortfall': 50000},
    ],
    'money': {
      'date': '2027-01-08', 'balance': 900000, 'income': 500000, 'expenses': 600000, 'everyday': 250000,
      'everydayRate': 10000, 'otherCards': 0, 'savings': 100000, 'free': 450000,
    },
  };
  Future<void> show(WidgetTester tester, CardPayability payability) => tester.pumpWidget(MaterialApp(
        home: Scaffold(body: SizedBox(width: 320, child: SingleChildScrollView(child: CardPayabilityView(payability: payability, currencySymbol: '₹')))),
      ));

  testWidgets('shows what pays each bill, the money by the due date and the room left', (tester) async {
    await show(tester, CardPayability.fromJson(json));
    for (final text in [
      'Payability', 'Bill  Due 8 Dec', 'Next bill, expected  Due 8 Jan', '₹1,000', '₹500', //
      'Free money by 8 Jan', '₹4,500', '+₹5,000', '−₹6,000', 'Everyday, ₹100/day', '−₹1,000', //
      'Before savings', '₹1,200', 'With savings', '₹2,200', '₹150/day',
    ]) {
      expect(find.text(text, findRichText: true), findsOneWidget, reason: text);
    }
    expect(find.text('Short'), findsNWidgets(2));
    expect(find.text('Other cards'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('shows nothing from an older server', (tester) async {
    await show(tester, CardPayability.fromJson({'score': 90, 'band': 'comfortable', 'bandLabel': 'Comfortable', 'statement': 'x'}));
    expect(find.text('Payability'), findsNothing);
  });
}
