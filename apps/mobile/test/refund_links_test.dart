import 'package:budget_mobile/engine/engine.dart';
import 'package:budget_mobile/models/refund_links.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/widgets/timeline_list.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

/// Refunds under their spend, as packages/engine/test/refunds.test.js and web's RefundLink.test.jsx.
void main() {
  Map<String, dynamic> row(String id, int amount, String date, [Map<String, dynamic> more = const {}]) =>
      {'id': id, 'name': id, 'amount': amount, 'date': date, 'status': 'successful', 'origin': 'spot', 'accountId': 'a', ...more};
  Map<String, dynamic> back(String id, int amount, String date) => row(id, amount, date, {'refundTargetTransactionId': 'shoes'});
  Transaction tx(Map<String, dynamic> json) => Transaction.fromJson(json);

  test('nets every refund once, from the list or sent with the spend', () {
    final shoes = tx(row('shoes', 1000, '2026-11-20', {'refunds': [back('r1', -999, '2026-11-22'), back('r2', -300, '2026-12-02')]}));
    final r1 = tx(back('r1', -200, '2026-11-22'));
    final loose = tx(row('loose', -50, '2026-11-23'));
    final links = RefundLinks([shoes, r1, loose]);
    expect(links.refundsOf(shoes).map((r) => r.id), ['r1', 'r2']);
    expect(links.netAmount(shoes), 500);
    expect(links.netAmount(loose), -50);
    expect(links.spendOf(r1), shoes);
    expect([for (final r in links.nest([loose, r1, shoes])) (r.tx.id, r.of?.id)],
        [('loose', null), ('shoes', null), ('r1', 'shoes'), ('r2', 'shoes')]);
    expect(links.nest([r1]).single.of, isNull);
  });

  testWidgets("Plan's timeline puts refunds under their spend, on its day", (tester) async {
    final all = [
      row('shoes', 100000, '2026-11-12', {'refunds': [back('r1', -20000, '2026-11-16'), back('r2', -30000, '2026-12-02')]}),
      row('tea', 2000, '2026-11-15'),
      back('r1', -20000, '2026-11-16'),
    ];
    final events = [
      for (final t in all)
        TimelineEvent.fromJson({
          'date': t['date'], 'day': 12, 'label': t['name'], 'name': t['name'], 'amount': -(t['amount'] as int),
          'balanceAfter': 500000, 'itemType': 'unplanned-transaction', 'isActual': true, 'transactionId': t['id'], 'bankAccountId': 'a',
        }),
    ];
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>(
      create: (_) => BudgetProvider(),
      child: MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: TimelineListWidget(
              simulation: SimulationResult.fromJson(const {}),
              safetyFloor: 0,
              periodStart: '2026-11-01',
              periodEnd: '2026-11-30',
              events: events,
              refunds: RefundLinks(all.map(tx)),
              accountNames: const {'a': 'Main'},
            ),
          ),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    expect(find.text(formatCurrency(-50000)), findsNWidgets(2)); // the row and its day
    expect(find.text('+${formatCurrency(20000)}'), findsOneWidget);
    expect(find.text('+${formatCurrency(30000)}'), findsOneWidget);
    expect(find.text('1 entry'), findsNWidgets(2));
    expect(find.textContaining('Main · Mon, 16 Nov'), findsOneWidget);
    double y(String name) => tester.getTopLeft(find.text(name)).dy;
    expect(y('shoes') < y('r1') && y('r1') < y('r2') && y('r2') < y('tea'), isTrue);
  });
}
