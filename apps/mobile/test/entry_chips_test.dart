import 'dart:convert';

import 'package:budget_mobile/widgets/choice_rail.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/services/storage_service.dart';
import 'package:budget_mobile/widgets/entry_summary_chips.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';
import 'helpers/real_fonts.dart';
import 'helpers/fill_place.dart';

/// Upgrade plan 3.6 / entry-forms plan 5.1: date and account as one row of
/// chips in Spend, Income and Plan.
void main() {
  Future<(FixtureBudget, BudgetProvider)> openSheet(WidgetTester tester,
      {EntryType type = EntryType.transaction, double text = 1.0}) async {
    tester.view.devicePixelRatio = 2.75;
    tester.view.physicalSize = const Size(393 * 2.75, 852 * 2.75);
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    late BudgetProvider budget;
    await tester.runAsync(() async {
      await loadAppFonts();
      budget = await fb.load(prefs: const {StorageService.keyUser: '{"id":"user-a"}'});
    });
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(
        builder: (context, app) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(text)),
          child: app!,
        ),
        home: Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showModalBottomSheet<void>(
                  context: ctx,
                  isScrollControlled: true,
                  builder: (_) => UnifiedEntryModal(initialType: type),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
    await tester.pumpAndSettle();
    return (fb, budget);
  }

  bool selectedPill(WidgetTester tester, Finder rail, Pattern text) => tester
      .widgetList<RailChip>(find.descendant(of: rail, matching: find.byType(RailChip)))
      .any((c) => c.selected && c.label.contains(text));

  testWidgets('Spend preselects the default account and Today as one-tap pills, account first', (tester) async {
    await openSheet(tester);
    final date = find.byKey(const ValueKey('entry-date-0')); // Today
    final account = find.byKey(const ValueKey('entry-account-chip'));
    expect(tester.widget<RailChip>(date).selected, isTrue);
    expect(selectedPill(tester, account, 'Main'), isTrue);
    expect(find.text('PAID FROM'), findsOneWidget);
    expect(find.text('WHEN'), findsOneWidget);
    expect(tester.getRect(account).top, lessThan(tester.getRect(date).top));
  });

  testWidgets('one tap on a wallet pill selects it, and the spend is saved to it', (tester) async {
    final (fb, _) = await openSheet(tester);
    final rail = find.byKey(const ValueKey('entry-account-chip'));
    final wallet = find.descendant(of: rail, matching: find.textContaining('UPI'));
    await tester.ensureVisible(wallet);
    await tester.tap(wallet);
    await tester.pumpAndSettle();
    expect(selectedPill(tester, rail, 'UPI'), isTrue);

    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '120');
    await tester.pump();
    await fillPlace(tester);
    final save = find.byKey(const ValueKey('entry-primary'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    // The sheet closes at once and the write runs in the background (ADR 0071)
    bool posted() => fb.requests.any((r) => r.method == 'POST' && r.url.path.endsWith('/transactions'));
    for (var i = 0; i < 50 && !posted(); i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 10));
    }

    final post = fb.requests.lastWhere((r) => r.method == 'POST' && r.url.path.endsWith('/transactions'));
    final body = jsonDecode(post.body) as Map;
    expect(body['walletId'] ?? body['accountId'], isNotNull);
    expect(body['accountType'], 'wallet');
  });

  testWidgets('an amount of 0 or less says so inside the sheet, until it is corrected', (tester) async {
    await openSheet(tester);
    for (final bad in ['0', '-50']) {
      await tester.enterText(find.byKey(const ValueKey('entry-amount')), bad);
      await tester.pump();
      expect(find.byKey(const ValueKey('entry-error')), findsNothing);
      final save = find.byKey(const ValueKey('entry-primary'));
      await tester.ensureVisible(save);
      await tester.tap(save);
      await tester.pump();
      expect(find.descendant(of: find.byType(UnifiedEntryModal), matching: find.text('Enter an amount above zero.')), findsOneWidget);
    }
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('a spend needs a place before it saves', (tester) async {
    final (fb, _) = await openSheet(tester);
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '120');
    await tester.pump();
    final save = find.byKey(const ValueKey('entry-primary'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pump();
    expect(find.textContaining('Add a place'), findsOneWidget);
    expect(find.textContaining(RegExp('place needed', caseSensitive: false)), findsOneWidget);
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    expect(fb.requests.where((r) => r.method == 'POST' && r.url.path.endsWith('/transactions')), isEmpty);

    await fillPlace(tester, 'Blue Tokai');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    bool posted() => fb.requests.any((r) => r.method == 'POST' && r.url.path.endsWith('/transactions'));
    for (var i = 0; i < 50 && !posted(); i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
      await tester.pump(const Duration(milliseconds: 10));
    }
    final body = jsonDecode(fb.requests.lastWhere((r) => r.method == 'POST' && r.url.path.endsWith('/transactions')).body) as Map;
    expect(body['location'], 'Blue Tokai');
  });

  testWidgets('screen readers hear the rail and choice, and can activate the pills', (tester) async {
    final handle = tester.ensureSemantics();
    await openSheet(tester);
    for (final label in [RegExp(r'^When: Today$'), RegExp(r'^Paid from: '), RegExp(r'^Category: Food$')]) {
      final node = tester.getSemantics(find.bySemanticsLabel(label).first);
      expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isTrue, reason: '$label');
    }
    handle.dispose();
  });

  testWidgets('a recurring plan has no date chip (it has a day of the month)', (tester) async {
    await openSheet(tester, type: EntryType.item);
    expect(find.byKey(const ValueKey('entry-date-chip')), findsOneWidget);
    await tester.tap(find.text('One-Time'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('entry-date-chip')), findsNothing);
    expect(find.byKey(const ValueKey('entry-account-chip')), findsOneWidget);
  });

  testWidgets('the chips fit at 200 % text (they wrap and ellipsize)', (tester) async {
    await openSheet(tester, text: 2.0);
    expect(tester.takeException(), isNull);
  });

  test('date chip words', () {
    final now = DateTime(2026, 11, 20, 10);
    expect(EntrySummaryChips.dateLabel(DateTime(2026, 11, 20), now: now), 'Today');
    expect(EntrySummaryChips.dateLabel(DateTime(2026, 11, 19), now: now), 'Yesterday');
    expect(EntrySummaryChips.dateLabel(DateTime(2026, 11, 14), now: now), 'Sat, 14 Nov');
  });
}
