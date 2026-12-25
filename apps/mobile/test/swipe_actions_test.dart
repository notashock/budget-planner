import 'dart:convert';

import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/modals/mark_paid_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// Upgrade plan 3.7: swipe a planned row right to mark it paid (sent at
/// once, with Undo), swipe a row left to edit it.
void main() {
  Future<(FixtureBudget, BudgetProvider)> pump(WidgetTester tester) async {
    tester.view.devicePixelRatio = 2.75;
    tester.view.physicalSize = const Size(393 * 2.75, 852 * 2.75);
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    late BudgetProvider budget;
    await tester.runAsync(() async {
      budget = await fb.load(prefs: const {StorageService.keyUser: '{"id":"user-a"}'});
    });
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(theme: AppTheme.darkTheme, home: const Scaffold(body: TransactionsScreen())),
    ));
    await tester.pump();
    return (fb, budget);
  }

  Future<void> openPlanned(WidgetTester tester) async {
    await tester.tap(find.byKey(const ValueKey('tab-planned')));
    await tester.pumpAndSettle();
  }

  List<String> pays(FixtureBudget fb) =>
      [for (final r in fb.requests) if (r.method == 'POST' && r.url.path.endsWith('/pay')) r.body];

  Future<void> settle(WidgetTester tester) async {
    await tester.pumpAndSettle();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
    await tester.pumpAndSettle();
  }

  List<String> undos(FixtureBudget fb) =>
      [for (final r in fb.requests) if (r.method == 'POST' && r.url.path.endsWith('/pay/undo')) r.body];

  testWidgets('swipe right marks a planned bill paid at once, not after the Undo window', (tester) async {
    final (fb, budget) = await pump(tester);
    final rent = budget.transactionModels.firstWhere((t) => t.name == 'Rent');
    await openPlanned(tester);

    await tester.drag(find.text('Rent'), const Offset(300, 0));
    await settle(tester);
    expect(find.text('Marked “Rent” paid'), findsOneWidget);
    final details = tester.widget<TextButton>(find.widgetWithText(TextButton, 'Details'));
    final bar = Theme.of(tester.element(find.text('Rent').first)).snackBarTheme;
    expect(details.style!.foregroundColor!.resolve({}), bar.actionTextColor, reason: 'as readable as Undo');

    final body = jsonDecode(pays(fb).single) as Map;
    expect(body['amount'], rent.displayAmount);
    expect(body['accountId'], rent.accountId, reason: 'paid from the account it was planned on');
    expect(undos(fb), isEmpty);
  });

  testWidgets('the tick pays in one tap too', (tester) async {
    final (fb, budget) = await pump(tester);
    final rent = budget.transactionModels.firstWhere((t) => t.name == 'Rent');
    await openPlanned(tester);
    await tester.tap(find.byKey(ValueKey('mark-paid-${rent.id}')));
    await settle(tester);
    expect(pays(fb), hasLength(1));
    expect(find.text('Undo'), findsOneWidget);
  });

  testWidgets('Undo takes the payment back on the server', (tester) async {
    final (fb, budget) = await pump(tester);
    final rent = budget.transactionModels.firstWhere((t) => t.name == 'Rent');
    await openPlanned(tester);
    await tester.drag(find.text('Rent'), const Offset(300, 0));
    await settle(tester);
    await tester.tap(find.text('Undo'));
    await settle(tester);

    expect(jsonDecode(undos(fb).single), {'accountId': rent.accountId});
    expect(find.text('Rent'), findsOneWidget);
  });

  testWidgets('Details asks what was really paid, and its answer replaces the payment', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(420, 1400);
    addTearDown(tester.view.reset);
    final (fb, _) = await pump(tester);
    await openPlanned(tester);
    await tester.drag(find.text('Rent'), const Offset(300, 0));
    await settle(tester);
    await tester.tap(find.widgetWithText(TextButton, 'Details'));
    await settle(tester);
    expect(find.text('Mark as paid'), findsOneWidget);
    expect(undos(fb), isEmpty, reason: 'closing the sheet leaves the bill paid');

    await tester.enterText(find.descendant(of: find.byType(MarkPaidModal), matching: find.byType(TextField)).first, '1');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('rest-keep')));
    await tester.pump();
    await tester.tap(find.text('Confirm Payment'));
    await settle(tester);
    expect(undos(fb), hasLength(1));
    final second = jsonDecode(pays(fb).last) as Map;
    expect(pays(fb), hasLength(2));
    expect(second['amount'], 100);
    expect(second['remainder'], isNotNull);
  });

  testWidgets('offline, the payment is kept on the phone and Undo drops it', (tester) async {
    final (fb, budget) = await pump(tester);
    await openPlanned(tester);
    fb.offline = true;
    await tester.drag(find.text('Rent'), const Offset(300, 0));
    await settle(tester);
    expect(budget.pendingEntries, hasLength(1));
    expect(find.text('Rent'), findsNothing, reason: 'it is no longer waiting to be paid');

    await tester.tap(find.text('Undo'));
    await settle(tester);
    expect(budget.pendingEntries, isEmpty);
    expect(find.text('Rent'), findsOneWidget);
    expect(undos(fb), isEmpty);
    budget.dispose();
  });

  testWidgets('with an expired login, the message says the payment waits for the next sign-in', (tester) async {
    final (fb, budget) = await pump(tester);
    await openPlanned(tester);
    fb.onWrite = (_) async => http.Response('{"error":"Authentication required"}', 401);
    await tester.drag(find.text('Rent'), const Offset(300, 0));
    await settle(tester);
    expect(find.textContaining('Your login expired. The payment is saved on this phone'), findsOneWidget);
    expect(find.text('Marked “Rent” paid'), findsNothing);
    expect(budget.pendingEntries, hasLength(1));
    budget.dispose();
  });

  testWidgets('the ✕ cancels a planned bill in one tap, and Undo brings it back', (tester) async {
    final (fb, budget) = await pump(tester);
    final rent = budget.transactionModels.firstWhere((t) => t.name == 'Rent');
    await openPlanned(tester);
    await tester.tap(find.byTooltip('Cancel Rent'));
    await settle(tester);
    expect(fb.writes, ['POST /api/v1/transactions/${rent.id}/cancel']);
    expect(find.text('Cancelled “Rent”'), findsOneWidget);

    await tester.tap(find.text('Undo'));
    await settle(tester);
    expect(fb.writes.last, 'POST /api/v1/transactions/${rent.id}/cancel/undo');
  });

  testWidgets('a cancel the server refuses keeps the bill and says so', (tester) async {
    final (fb, _) = await pump(tester);
    await openPlanned(tester);
    fb.onWrite = (_) async => http.Response('{"error":"Closed month"}', 400);
    await tester.tap(find.byTooltip('Cancel Rent'));
    await settle(tester);
    expect(find.textContaining('Couldn’t cancel “Rent”'), findsOneWidget);
    expect(find.text('Rent'), findsOneWidget);
  });

  testWidgets('a tap on a planned row opens its details', (tester) async {
    await pump(tester);
    await openPlanned(tester);
    await tester.tap(find.text('Rent'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('edit-transaction')), findsOneWidget);
    expect(find.byKey(const ValueKey('detail-mark-paid')), findsOneWidget);
    expect(find.byTooltip('Cancel payment'), findsOneWidget);
  });

  testWidgets('swipe left opens the entry sheet to edit the row', (tester) async {
    await pump(tester);
    await tester.drag(find.text('Groceries'), const Offset(-300, 0));
    await tester.pumpAndSettle();
    final sheet = tester.widget<UnifiedEntryModal>(find.byType(UnifiedEntryModal));
    expect(sheet.initialTransaction?.name, 'Groceries');
  });

  testWidgets('a transfer is not offered for editing (deleted and logged again)', (tester) async {
    await pump(tester);
    await tester.drag(find.text('Inter-Account Transfer'), const Offset(-300, 0));
    await tester.pumpAndSettle();
    expect(find.byType(UnifiedEntryModal), findsNothing);
  });

  testWidgets('screen readers get the swipe actions as actions', (tester) async {
    final handle = tester.ensureSemantics();
    await pump(tester);
    await openPlanned(tester);
    final node = tester.getSemantics(find.text('Rent'));
    final actions = <String>{};
    void collect(SemanticsNode? n) {
      while (n != null) {
        for (final id in n.getSemanticsData().customSemanticsActionIds ?? <int>[]) {
          actions.add(CustomSemanticsAction.getAction(id)!.label!);
        }
        n = n.parent;
      }
    }

    collect(node);
    expect(actions, containsAll(['Mark paid', 'Edit']));
    handle.dispose();
  });
}
