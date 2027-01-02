import 'dart:convert';

import 'package:budget_mobile/modals/held_lent_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/widgets/choice_rail.dart';
import 'package:budget_mobile/widgets/cycle_button.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// The Move tab's "A person" form: same flow as the other entry forms, one
/// tap-to-cycle button for what happened and one-tap rails for the rest.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  const main = '00000000-0000-4000-8000-000000000003';
  const upi = '00000000-0000-4000-8000-000000000010';

  Future<void> pumpForm(WidgetTester tester, BudgetProvider budget, {String action = 'lend', String? account}) async {
    tester.view.physicalSize = const Size(1080, 2600);
    tester.view.devicePixelRatio = 2.75;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: budget,
      child: MaterialApp(
        home: Scaffold(body: SingleChildScrollView(child: HeldLentForm(initialAction: action, initialAccountId: account))),
      ),
    ));
    for (var i = 0; i < 4; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    }
    await tester.pump();
  }

  String selectedAccount(WidgetTester tester) => tester.widget<ChoiceRail<String>>(find.byKey(const ValueKey('hl-account'))).value!;

  testWidgets('one button cycles Lent, Got back, Kept for them, Returned; rails for who, account and when', (tester) async {
    final budget = (await tester.runAsync(FixtureBudget().load))!;
    await pumpForm(tester, budget);

    final cycle = find.byKey(const ValueKey('hl-action'));
    String action() => tester.widget<CycleButton<String>>(cycle).value;
    expect(action(), 'lend');
    for (final next in ['repaid', 'hold', 'return', 'lend']) {
      await tester.tap(cycle);
      await tester.pump();
      expect(action(), next);
    }
    expect(find.byKey(const ValueKey('hl-person')), findsOneWidget);
    expect(find.byKey(const ValueKey('hl-account')), findsOneWidget);
    expect(find.text('Today'), findsOneWidget);
    expect(tester.getRect(find.byKey(const ValueKey('hl-amount'))).bottom,
        lessThan(tester.getRect(find.byKey(const ValueKey('hl-date'))).top));
    expect(find.text('PAY BACK BY'), findsOneWidget);
    expect(find.text('No date'), findsOneWidget);
    expect(find.text('Lend'), findsOneWidget, reason: 'the save button names the action');
  });

  testWidgets('the pay-back date is one tap on its chip, and No date takes it away', (tester) async {
    final budget = (await tester.runAsync(FixtureBudget().load))!;
    await pumpForm(tester, budget);
    DateTime? due() => tester.widget<ChoiceRail<DateTime?>>(find.byKey(const ValueKey('expected-date'))).value;
    expect(due(), isNull);
    final t = DateTime.now();
    await tester.tap(find.byKey(const ValueKey('expected-week')));
    await tester.pump();
    expect(due(), DateTime(t.year, t.month, t.day + 7));
    await tester.tap(find.byKey(const ValueKey('expected-none')));
    await tester.pump();
    expect(due(), isNull);
  });

  for (final (name, outstanding, date, kept) in [
    ('a passed return date is not reused', 5000, '2020-01-01', false),
    ('a settled person starts without a date', 0, '2099-01-10', false),
    ('a return date still ahead is kept', 5000, '2099-01-10', true),
  ]) {
    testWidgets('more money for someone: $name', (tester) async {
      final fb = FixtureBudget();
      final budget = (await tester.runAsync(() => fb.load(edit: (f) {
        for (final fund in (f['person_funds']['funds'] as List).cast<Map<String, dynamic>>()) {
          fund['outstanding'] = outstanding;
          fund['expectedSettleDate'] = date;
        }
      })))!;
      await pumpForm(tester, budget, action: 'hold', account: main);
      await tester.enterText(find.byKey(const ValueKey('hl-amount')), '10');
      await tester.ensureVisible(find.text('Receive to hold'));
      await tester.tap(find.text('Receive to hold'));
      for (var i = 0; i < 4; i++) {
        await tester.pump();
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      }
      final sent = jsonDecode(fb.requests.lastWhere((r) => r.method == 'POST' && r.url.path.endsWith('/entries')).body) as Map;
      expect(sent.containsKey('expectedSettleDate'), isTrue);
      expect(sent['expectedSettleDate'], kept ? date : isNull);
    });
  }

  testWidgets('picking an account is one tap on its chip', (tester) async {
    final budget = (await tester.runAsync(FixtureBudget().load))!;
    await pumpForm(tester, budget, account: main);
    await tester.tap(find.byKey(const ValueKey('hl-account-$upi')));
    await tester.pump();
    expect(selectedAccount(tester), upi);
  });

  testWidgets('Got back defaults to the account the lent money left', (tester) async {
    final budget = (await tester.runAsync(FixtureBudget().load))!;
    await pumpForm(tester, budget, action: 'repaid', account: main);

    expect(find.textContaining('Asha'), findsWidgets);
    expect(selectedAccount(tester), upi, reason: "Asha's loan left UPI");
    expect(find.byKey(const ValueKey('hl-account-mismatch')), findsNothing);
  });

  // Found on the phone (1.1.2-pre.2): under New person the Name, pay-back
  // date and note fields were squeezed into a sliver with counters under them.
  testWidgets('New person: name, pay-back date and note fill their rows, no counters', (tester) async {
    final budget = (await tester.runAsync(FixtureBudget().load))!;
    await pumpForm(tester, budget);
    await tester.tap(find.byKey(const ValueKey('hl-person-new')));
    await tester.pump();
    final rowWidth = tester.getRect(find.byKey(const ValueKey('hl-amount'))).width;
    for (final k in ['hl-person-name', 'hl-note']) {
      expect(tester.getSize(find.byKey(ValueKey(k))).width, greaterThan(rowWidth * 0.45), reason: '$k is too narrow');
    }
    expect(find.textContaining('/80'), findsNothing);
    expect(find.textContaining('/200'), findsNothing);
    expect(find.text('No date'), findsOneWidget);
  });
}
