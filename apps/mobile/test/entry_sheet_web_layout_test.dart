// The entry sheet laid out as on web: top bar, tabs, hero amount, grouped
// rows, edit summary with Delete / Change type, and web's footer.
import 'package:flutter/material.dart';
import 'package:budget_mobile/engine/engine.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/services/entry_memory.dart';
import 'package:budget_mobile/services/outbox.dart';
import 'package:budget_mobile/widgets/entry_amount.dart';
import 'package:budget_mobile/widgets/choice_rail.dart';
import 'package:budget_mobile/widgets/glass.dart';
import 'helpers/fill_place.dart';

class FakeBudget extends BudgetProvider {
  FakeBudget({this.noAccounts = false});
  final bool noAccounts;
  final List<Map<String, dynamic>> created = [];
  final Map<String, Map<String, dynamic>> updated = {};
  final List<String> deleted = [];

  @override
  List<dynamic> get bankAccounts =>
      noAccounts ? const [] : [{'_id': 'b1', 'name': 'Main Bank', 'isPrimary': true, 'openingBalance': 1000000}];

  @override
  List<dynamic> get wallets => noAccounts ? const [] : [{'_id': 'w1', 'name': 'Cash', 'openingBalance': 20000}];

  @override
  List<dynamic> get creditCards => const [];

  @override
  Future<WriteResult> addTransaction(Map<String, dynamic> tx) async {
    created.add(tx);
    return WriteResult.saved;
  }

  @override
  Future<void> updateTransaction(String id, Map<String, dynamic> updates) async => updated[id] = updates;

  @override
  Future<void> deleteTransaction(String id) async => deleted.add(id);
}

Future<FakeBudget> pumpSheet(WidgetTester tester, Widget sheet, {bool noAccounts = false}) async {
  tester.view.physicalSize = const Size(1080, 2600);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
  final budget = FakeBudget(noAccounts: noAccounts);
  await tester.pumpWidget(
    ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(
        home: Builder(
          builder: (ctx) => Scaffold(
            body: Center(
              child: ElevatedButton(
                onPressed: () => showModalBottomSheet(context: ctx, isScrollControlled: true, builder: (_) => sheet),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('open'));
  await tester.pumpAndSettle();
  return budget;
}

Future<void> tapKey(WidgetTester tester, String key) async {
  if (key == 'entry-primary') await fillPlace(tester);
  final f = find.byKey(ValueKey(key));
  await tester.ensureVisible(f);
  await tester.tap(f);
  await tester.pumpAndSettle();
}

Transaction tea({String? location}) => Transaction.fromJson({
      '_id': 't1', 'title': 'Tea', 'amount': 2000, 'status': 'successful', 'date': '2026-11-10',
      'category': 'Food', 'accountId': 'b1', 'location': location,
    });

Transaction rentPlan() => Transaction.fromJson(const {
      '_id': 'p1', 'title': 'Rent', 'amount': 1500000, 'plannedAmount': 1500000, 'status': 'planned',
      'date': '2026-11-05', 'plannedDate': '2026-11-05', 'category': 'Other', 'accountId': 'b1',
    });

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    EntryMemory.resetForTest();
  });

  testWidgets('a quick amount is lit only while the amount matches it', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal());
    RailChip chip() => tester.widget<RailChip>(find.byKey(const ValueKey('entry-quick-100')));
    await tapKey(tester, 'entry-quick-100');
    expect(chip().selected, isTrue);
    final amount = find.byWidgetPredicate((w) => w is TextField && w.controller?.text == '100');
    await tester.enterText(amount, '0');
    await tester.pump();
    expect(chip().selected, isFalse);
  });

  testWidgets('a new entry: Cancel, title and Add in the top bar; Spend tab first', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal());
    expect(find.text('Cancel'), findsOneWidget);
    expect(find.text('New spend'), findsOneWidget);
    expect(find.text('Add'), findsOneWidget);
    expect(find.descendant(of: find.byKey(const ValueKey('entry-refund-toggle')), matching: find.text('Spend')), findsOneWidget);
    expect(find.text('Add another'), findsOneWidget);

    await tapKey(tester, 'entry-refund-toggle');
    expect(find.text('New refund'), findsOneWidget);
    expect(find.text('Refund'), findsOneWidget);
  });

  testWidgets('switching the kind keeps the sheet, the amount field, its focus and the keyboard in place', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal());
    EditableTextState amount() => tester.state<EditableTextState>(
        find.descendant(of: find.byType(EntryAmount), matching: find.byType(EditableText)));
    final sheet = tester.getRect(find.byType(Glass).first);
    final field = tester.getRect(find.byType(EntryAmount));
    final first = amount();
    expect(first.widget.focusNode.hasFocus, isTrue);
    tester.testTextInput.updateEditingValue(const TextEditingValue(text: '250'));
    await tester.pump();
    // Move twice more: to a person, then back to an account
    for (final key in ['income', 'item', 'transfer', 'transfer', 'transfer', 'invest', 'transaction']) {
      tester.testTextInput.log.clear();
      await tester.tap(find.byKey(ValueKey('entry-tab-$key')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      expect(find.byType(RawImage), findsWidgets, reason: '$key: the old fields leave as a picture');
      expect(tester.getRect(find.byType(EntryAmount)), field, reason: '$key: the amount does not move');
      await tester.pumpAndSettle();
      expect(tester.getRect(find.byType(Glass).first), sheet, reason: key);
      expect(amount(), same(first), reason: key);
      expect(amount().widget.focusNode.hasFocus, isTrue, reason: key);
      expect(amount().widget.controller.text, '250', reason: key);
      expect(tester.testTextInput.isVisible, isTrue, reason: key);
      expect(tester.testTextInput.log.map((c) => c.method), isNot(contains('TextInput.hide')), reason: key);
    }
  });

  testWidgets('a kind chosen after typing elsewhere puts the focus back on the amount', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal());
    await tester.tap(find.byKey(const ValueKey('entry-place')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('entry-tab-income')));
    await tester.pumpAndSettle();
    expect(tester.widget<EntryAmount>(find.byType(EntryAmount)).focusNode!.hasFocus, isTrue);
  });

  testWidgets('income: its own quick amounts, no note and no salary card', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal(initialType: EntryType.income));
    expect(find.text('New income'), findsOneWidget);
    expect(find.text('${moneySymbol}10k'), findsOneWidget);
    expect(find.byKey(const ValueKey('entry-income-note')), findsNothing);
    expect(find.text('SCHEDULED MONTHLY SALARY'), findsNothing);
    expect(find.text('INTO'), findsOneWidget);
  });

  testWidgets('a new plan: Rollover and a day stepper when recurring, and Already paid? switches to spend', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal(initialType: EntryType.item));
    expect(find.text('New plan'), findsOneWidget);

    // Fixed or Variable is no choice for a one-time plan
    expect(find.text('Rollover'), findsNothing);
    expect(find.textContaining('rollover'), findsNothing);

    await tester.tap(find.text('One-Time'));
    await tester.pumpAndSettle();
    expect(find.text('New recurring bill'), findsOneWidget);
    // Rollover starts on Variable; a tap cycles it to Fixed
    expect(find.textContaining('drops automatically on rollover'), findsOneWidget);
    await tester.ensureVisible(find.text('Variable'));
    await tester.tap(find.text('Variable'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Carries into next month'), findsOneWidget);
    final day = tester.widget<Text>(find.byKey(const ValueKey('entry-day'))).data!;
    // It starts on today's day and stops at 31
    await tapKey(tester, day == 'Day 31' ? 'entry-day-minus' : 'entry-day-plus');
    expect(tester.widget<Text>(find.byKey(const ValueKey('entry-day'))).data, isNot(day));

    await tapKey(tester, 'entry-already-paid');
    expect(find.text('New spend'), findsOneWidget);
  });

  testWidgets('no accounts: Bank Account Required and Add is off', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal(), noAccounts: true);
    expect(find.text('Bank Account Required'), findsOneWidget);
    expect(find.text('+ Add bank account'), findsOneWidget);
    expect(tester.widget<EntrySubmit>(find.byKey(const ValueKey('entry-primary'))).onPressed, isNull);
  });

  testWidgets('editing lists what changes, then saves', (tester) async {
    final budget = await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.transaction, initialTransaction: tea()));
    expect(find.text('No changes yet'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '25');
    await tester.pump();
    expect(find.textContaining(RegExp(r'^Changing: Amount ₹20(.00)? → ₹25')), findsOneWidget);
    await tapKey(tester, 'entry-primary');
    expect(budget.updated['t1']!['amount'], 2500);
  });

  testWidgets('Delete asks inline, Keep backs out, Delete removes it', (tester) async {
    final budget = await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.transaction, initialTransaction: tea()));
    await tapKey(tester, 'entry-delete');
    expect(find.text("Delete this spend? This can't be undone."), findsOneWidget);
    await tester.ensureVisible(find.text('Keep'));
    await tester.tap(find.text('Keep'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('entry-delete-confirm')), findsNothing);

    await tapKey(tester, 'entry-delete');
    await tapKey(tester, 'entry-delete-confirm-btn');
    expect(budget.deleted, ['t1']);
    expect(find.byType(UnifiedEntryModal), findsNothing);
  });

  testWidgets('Change type reopens as income with the same values and replaces the spend on save', (tester) async {
    final budget = await pumpSheet(
        tester, UnifiedEntryModal(initialType: EntryType.transaction, initialTransaction: tea(location: 'Office canteen')));
    await tapKey(tester, 'entry-change-type');
    expect(find.text('The spend is replaced once the new entry is saved.'), findsOneWidget);
    final incomeChoice = find.widgetWithText(OutlinedButton, 'Income');
    await tester.ensureVisible(incomeChoice);
    await tester.tap(incomeChoice);
    await tester.pumpAndSettle();

    expect(find.text('New income'), findsOneWidget);
    expect(find.widgetWithText(TextField, '20'), findsOneWidget);
    expect(find.widgetWithText(TextField, 'Office canteen'), findsOneWidget);
    await tapKey(tester, 'entry-primary');
    expect(budget.created.single['isIncome'], isTrue);
    expect(budget.created.single['amount'], 2000);
    // The server deletes the original in the same step, never the phone in a second one
    expect(budget.created.single['replaces'], {'transactionId': 't1'});
    expect(budget.deleted, isEmpty);
  });

  testWidgets('typing a place takes back the message that asked for it', (tester) async {
    await pumpSheet(tester, const UnifiedEntryModal());
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '20');
    final save = find.byKey(const ValueKey('entry-primary'));
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.textContaining('Add a place'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('entry-place')), 'Office');
    await tester.pumpAndSettle();
    expect(find.textContaining('Add a place'), findsNothing);
    expect(find.text('Place needed'), findsNothing);
  });

  testWidgets('leaving an edit asks only when something changed', (tester) async {
    Future<void> back() async {
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
    }

    await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.transaction, initialTransaction: tea()));
    await back();
    expect(find.byType(UnifiedEntryModal), findsNothing);

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('entry-place')), 'Home');
    await back();
    expect(find.text('Discard this entry?'), findsOneWidget);
  });

  testWidgets('with the keyboard open the sheet stays below the status bar, and Change type shows its choices', (tester) async {
    await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.transaction, initialTransaction: tea()));
    tester.view.viewPadding = const FakeViewPadding(top: 120);
    tester.view.padding = const FakeViewPadding(top: 120);
    tester.view.viewInsets = const FakeViewPadding(bottom: 1000);
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.byType(Glass).first).dy, greaterThanOrEqualTo(40));

    await tester.ensureVisible(find.byKey(const ValueKey('entry-change-type')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('entry-change-type')));
    await tester.pumpAndSettle();
    expect(find.widgetWithText(OutlinedButton, 'Income').hitTestable(), findsOneWidget);
  });

  testWidgets('editing a plan has no paid switch, and saving leaves it planned', (tester) async {
    final budget = await pumpSheet(tester, UnifiedEntryModal(initialType: EntryType.item, initialTransaction: rentPlan()));
    expect(find.text('Edit plan'), findsOneWidget);
    expect(find.text('Editing planned payment'), findsOneWidget);
    expect(find.textContaining('Payment '), findsNothing);
    expect(find.byType(Switch), findsNothing);
    await tapKey(tester, 'entry-primary');
    expect(budget.updated['p1']!.containsKey('isPaid'), isFalse);
  });
}
