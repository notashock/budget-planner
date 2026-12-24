// Date rules (no spend in the future, no plan in the past) and the Move form's
// grouped rows, as on web.
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/services/entry_memory.dart';
import 'entry_sheet_web_layout_test.dart' show FakeBudget, pumpSheet, tapKey;

EntryCarry carry(DateTime date) => EntryCarry(
      amountText: '100', date: date, note: 'Lunch', accountType: 'bank', accountId: 'b1', category: 'Food',
    );

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    EntryMemory.resetForTest();
  });

  final now = DateTime.now();
  final tomorrow = DateTime(now.year, now.month, now.day + 1);
  final yesterday = DateTime(now.year, now.month, now.day - 1);

  testWidgets('a spend dated tomorrow is refused', (tester) async {
    final budget = await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.transaction, carry: carry(tomorrow)));
    await tapKey(tester, 'entry-primary');
    expect(find.text("A spend or income can't be dated in the future."), findsOneWidget);
    expect(budget.created, isEmpty);
  });

  testWidgets('a one-time plan dated yesterday is refused', (tester) async {
    final budget = await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.item, carry: carry(yesterday)));
    await tapKey(tester, 'entry-primary');
    expect(find.text("A planned payment can't be dated in the past."), findsOneWidget);
    expect(budget.created, isEmpty);
  });

  testWidgets('Move: Note, From and When rows; To with Invert', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal(initialType: EntryType.transfer));
    for (final k in ['entry-name', 'move-from', 'entry-date-chip', 'move-to', 'move-invert']) {
      expect(find.byKey(ValueKey(k)), findsOneWidget, reason: k);
    }
    expect(find.text("Moving money between your own accounts doesn't change your total cash."), findsOneWidget);
  });

  testWidgets('Move: From takes the account out of To, and To changes when it was that one', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal(initialType: EntryType.transfer));
    expect(find.byKey(const ValueKey('move-to-w1')), findsOneWidget);
    expect(find.byKey(const ValueKey('move-to-b1')), findsNothing);
    await tapKey(tester, 'move-from-w1');
    expect(find.byKey(const ValueKey('move-to-b1')), findsOneWidget);
    expect(find.byKey(const ValueKey('move-to-w1')), findsNothing);
  });

  testWidgets('a transfer without a description is saved without a note', (tester) async {
    final budget = _MoveBudget();
    tester.view.physicalSize = const Size(1080, 2600);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: const MaterialApp(home: Scaffold(body: UnifiedEntryModal(initialType: EntryType.transfer))),
    ));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '500');
    await tester.pumpAndSettle();
    await tapKey(tester, 'entry-primary');
    expect(budget.moved.single['note'], '');
  });
}

class _MoveBudget extends FakeBudget {
  final List<Map<String, dynamic>> moved = [];

  @override
  Future<void> addTransfer(Map<String, dynamic> body) async => moved.add(body);
}
