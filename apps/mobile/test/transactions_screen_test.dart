import 'dart:convert';
import 'dart:io';

import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/engine/currency.dart';
import 'package:budget_mobile/models/transaction.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/add_button_scroll.dart';
import 'package:budget_mobile/widgets/screen_header.dart';
import 'package:budget_mobile/widgets/swipe_row.dart';
import 'package:budget_mobile/widgets/web_icons.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fake_font_http.dart';

/// The Transactions screen on a month recorded from the real server
/// (test/fixtures/api), plus one refund (upgrade plan 1.1).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  dynamic fixture(String name) => jsonDecode(File('test/fixtures/api/$name.json').readAsStringSync());
  // UTF-8 bytes like the real server (the fixtures contain '₹').
  http.Response ok(Object? data) => http.Response.bytes(
        utf8.encode(jsonEncode({'status': 'success', 'data': data})),
        200,
        headers: {'content-type': 'application/json; charset=utf-8'},
      );

  Future<BudgetProvider> load({String Function(String date)? loggedAt}) async {
    SharedPreferences.setMockInitialValues({});
    final detail = fixture('month_detail') as Map<String, dynamic>;
    final groceries = (detail['transactions'] as List).firstWhere((t) => t['name'] == 'Groceries') as Map;
    (detail['transactions'] as List).add({
      ...groceries,
      'id': 'refund-1',
      '_id': 'refund-1',
      'name': 'Groceries refund',
      'amount': -50000,
      'refundTargetTransactionId': groceries['id'],
    });

    if (loggedAt != null) {
      for (final t in detail['transactions'] as List) {
        if (t['status'] == 'successful') t['loggedAt'] = loggedAt('${t['date']}');
      }
    }

    final api = ApiService()
      ..updateBaseUrl('http://api.test')
      ..retryDelay = Duration.zero;
    api.client = MockClient((req) async {
      final path = req.url.path;
      if (path == '/api/settings') return ok(<String, dynamic>{});
      if (path == '/api/v1/periods') return ok(fixture('periods'));
      if (RegExp(r'^/api/v1/periods/\d+/\d+$').hasMatch(path)) return ok(detail);
      if (RegExp(r'^/api/v1/periods/\d+/\d+/goals$').hasMatch(path)) return ok(fixture('goals'));
      if (path == '/api/v1/accounts') {
        return ok(fixture(req.url.queryParameters['type'] == 'wallet' ? 'accounts_wallet' : 'accounts_bank'));
      }
      if (path == '/api/v1/transfers') return ok(fixture('transfers'));
      return ok([]);
    });
    final budget = BudgetProvider(api: api);
    await budget.loadInitialData();
    expect(budget.loadError, isNull, reason: '${budget.loadError?.message}');
    return budget;
  }

  Future<void> pump(WidgetTester tester, BudgetProvider budget, {ThemeData? theme}) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: budget,
      child: MaterialApp(theme: theme, home: const TransactionsScreen()),
    ));
    await tester.pump();
  }

  Finder rowWith(String name) => find.ancestor(of: find.text(name), matching: find.byType(SwipeRow)).first;
  String amountIn(WidgetTester tester, String name) => tester
      .widgetList<Text>(find.descendant(of: rowWith(name), matching: find.byType(Text)))
      .map((t) => t.data ?? '')
      .firstWhere((d) => d.contains('₹'));

  testWidgets('Paid shows every recorded row and its count, grouped by day', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);

    expect(find.descendant(of: find.byKey(const ValueKey('tab-paid')), matching: find.text('7')), findsOneWidget); // a refund counts with its spend
    for (final name in ['Groceries', 'Coffee', 'Shoes', 'Freelance', 'Inter-Account Transfer']) {
      expect(find.text(name), findsOneWidget, reason: name);
    }
    final first = budget.transactionLists.recorded.first.date;
    expect(find.text(dayLabel(first, '1900-01-01').toUpperCase()), findsWidgets);
  });

  test('formatEntryTime: the time on the same day, the logged date after it, nothing for older rows', () {
    expect(formatEntryTime('2026-11-30', DateTime(2026, 11, 30, 8, 34)), '8:34 AM');
    expect(formatEntryTime('2026-10-30', DateTime(2026, 11, 23, 15, 5)), 'logged 23 Nov, 3:05 PM');
    expect(formatEntryTime('2026-11-30', DateTime(2026, 11, 2, 9)), '');
    expect(formatEntryTime('2026-11-30', null), '');
    expect(formatEntryDate('2026-11-30', DateTime(2026, 11, 30, 8, 34)), 'Mon, 30 Nov, 8:34 AM');
  });

  testWidgets('a closed row leaves the time and category to its card', (tester) async {
    final budget = await load(loggedAt: (date) => '${date}T08:34:00');
    await pump(tester, budget);
    expect(find.textContaining('8:34 AM'), findsNothing);
    expect(find.descendant(of: rowWith('Groceries'), matching: find.textContaining('Food')), findsNothing);
    await tester.tap(find.text('Groceries'));
    await tester.pumpAndSettle();
    expect(find.textContaining('8:34 AM'), findsOneWidget);
    expect(find.text('Category'), findsOneWidget);
  });

  testWidgets('the search text sits level with its icon at any text size', (tester) async {
    final budget = (await tester.runAsync(load))!;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    for (final scale in [0.85, 1.0, 1.15, 1.3]) {
      tester.platformDispatcher.textScaleFactorTestValue = scale;
      await pump(tester, budget, theme: AppTheme.lightTheme);
      final field = find.byKey(const ValueKey('tx-search'));
      final icon = find.descendant(of: find.ancestor(of: field, matching: find.byType(Row)).first, matching: find.byType(WebIcon)).first;
      final middle = tester.getCenter(icon).dy;
      expect(tester.getCenter(find.text('Search')).dy, closeTo(middle, 0.5), reason: 'hint at $scale');
      expect(tester.getCenter(find.descendant(of: field, matching: find.byType(EditableText))).dy, closeTo(middle, 0.5), reason: 'typed text at $scale');
    }
  });

  testWidgets('search keeps rows whose name, category or account match every word', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);

    await tester.enterText(find.byKey(const ValueKey('tx-search')), 'groc');
    await tester.pump();
    expect(find.text('Groceries'), findsOneWidget);
    expect(find.text('Coffee'), findsNothing);
    expect(find.descendant(of: find.byKey(const ValueKey('tab-paid')), matching: find.text('1')), findsOneWidget);
  });

  testWidgets('a refunded spend shows its net amount and opens to what was paid and the refund', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);
    final spend = budget.transactionLists.recorded.firstWhere((t) => t.name == 'Groceries');
    expect(find.text('−${formatCurrency(spend.amount - 50000)}'), findsOneWidget);
    expect(find.text('1 refund'), findsOneWidget);
    expect(find.text('Groceries refund'), findsNothing);
    expect(find.textContaining('Refund for'), findsNothing);

    // Searching for the refund finds the spend it belongs to; opened, that shows what was paid
    await tester.enterText(find.byKey(const ValueKey('tx-search')), 'groceries refund');
    await tester.pumpAndSettle();
    expect(find.text('Coffee'), findsNothing);
    await tester.tap(find.text('Groceries'));
    await tester.pumpAndSettle();
    expect(find.text('Amount paid'), findsOneWidget);
    expect(find.text(formatCurrency(spend.amount)), findsOneWidget);
    expect(find.text('+${formatCurrency(50000)}'), findsOneWidget);
    // The refund opens to its own details, inside its spend's
    expect(find.byKey(const ValueKey('detail-remove')), findsOneWidget);
    await tester.tap(find.text('Groceries refund').last);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('detail-remove')), findsNWidgets(2));
    expect(find.text('Refund'), findsWidgets);
  });

  testWidgets('search finds a payment by its amount, however it is typed', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);
    for (final typed in ['180', '₹180.00', 'coffee 18']) {
      await tester.enterText(find.byKey(const ValueKey('tx-search')), typed);
      await tester.pump();
      expect(find.text('Coffee'), findsOneWidget, reason: typed);
      expect(find.text('Shoes'), findsNothing, reason: typed);
    }
    await tester.enterText(find.byKey(const ValueKey('tx-search')), '3,500');
    await tester.pump();
    expect(find.text('Shoes'), findsOneWidget);
    expect(find.text('Coffee'), findsNothing);
  });

  testWidgets('while searching the card stays on top, spending makes way and the + stays away', (tester) async {
    final budget = (await tester.runAsync(load))!;
    final add = ValueNotifier(true);
    tester.view.physicalSize = const Size(400, 500);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(
        home: Scaffold(
          body: AddButtonScroll(visible: add, child: const ScreenHeader(title: 'Transactions', child: TransactionsScreen())),
        ),
      ),
    ));
    await tester.pumpAndSettle();
    final box = find.byKey(const ValueKey('tx-search'));
    final top = tester.getTopLeft(box).dy;
    await tester.drag(find.byType(CustomScrollView).last, const Offset(0, -30));
    await tester.pumpAndSettle();

    await tester.tap(box);
    await tester.pumpAndSettle();
    expect(tester.widget<TextField>(box).focusNode!.hasFocus, isTrue);
    expect(find.byKey(const ValueKey('tx-spend-shelf')), findsNothing);
    expect(add.value, isFalse);
    expect(tester.getTopLeft(box).dy, top);

    await tester.enterText(box, 'e');
    await tester.pumpAndSettle();
    await tester.drag(find.byType(CustomScrollView).last, const Offset(0, -200));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(box).dy, top, reason: 'the results move, the card does not');
    await tester.drag(find.byType(CustomScrollView).last, const Offset(0, 60));
    await tester.pumpAndSettle();
    expect(add.value, isFalse, reason: 'still searching');
    await tester.enterText(box, 'groc');
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.text('Groceries')).dy, greaterThan(tester.getBottomLeft(find.byKey(const ValueKey('tx-panel'))).dy));

    await tester.tap(find.byWidgetPredicate((w) => w is WebIcon && w.semanticLabel == 'Clear search'));
    await tester.pumpAndSettle();
    expect(add.value, isTrue);
    expect(find.byKey(const ValueKey('tx-spend-shelf')), findsOneWidget);
    expect(tester.getTopLeft(box).dy, top);

    // An open entry keeps it away too, until it closes
    await tester.tap(find.text('Groceries'));
    await tester.pumpAndSettle();
    expect(add.value, isFalse);
    await tester.tap(find.text('Groceries').first);
    await tester.pumpAndSettle();
    expect(add.value, isTrue);
  });

  testWidgets('Spending shelf totals paid spends less their refunds (no income, transfer, held)', (tester) async {
    final budget = (await tester.runAsync(load))!;
    final spend = spendByCategory(budget.transactionLists);
    final spends = budget.transactionLists.recorded.where((t) => t.kind == TxKind.expense && t.amount > 0);
    expect(spend.total, spends.fold<int>(0, (s, t) => s + t.amount) - 50000);
    expect(spends.map((t) => t.name), unorderedEquals(['Groceries', 'Coffee', 'Shoes']));

    await pump(tester, budget);
    expect(find.textContaining('Spending in '), findsOneWidget);
    // One card: it grows in place and folds back, and the total is shown once
    final card = find.byKey(const ValueKey('tx-spend-card'));
    final closed = tester.getSize(card).height;
    await tester.tap(find.byKey(const ValueKey('tx-spend-shelf')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    final opening = tester.getSize(card).height;
    await tester.pumpAndSettle();
    final open = tester.getSize(card).height;
    expect(opening, allOf(greaterThan(closed), lessThan(open)));
    for (final c in spend.categories) {
      expect(find.descendant(of: card, matching: find.text(c.name)), findsOneWidget);
    }
    expect(find.descendant(of: card, matching: find.text(formatCurrencyWhole(spend.total))), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('tx-spend-shelf')));
    await tester.pumpAndSettle();
    expect(tester.getSize(card).height, closed);
  });

  testWidgets('search, Paid / Planned and the spending are one card; the spending folds away on Planned', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);
    final card = find.byKey(const ValueKey('tx-panel'));
    for (final part in ['tx-search', 'tab-paid', 'tx-spend-shelf']) {
      expect(find.descendant(of: card, matching: find.byKey(ValueKey(part))), findsOneWidget);
    }
    final paid = tester.getSize(card).height;
    await tester.tap(find.byKey(const ValueKey('tab-planned')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    final folding = tester.getSize(card).height;
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('tx-spend-shelf')), findsNothing);
    expect(folding, allOf(lessThan(paid), greaterThan(tester.getSize(card).height)));
  });

  testWidgets('rows show the right sign and badge for each kind', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);

    expect(amountIn(tester, 'Groceries'), startsWith('−₹'));
    expect(amountIn(tester, 'Freelance'), startsWith('+₹'));
    expect(amountIn(tester, 'Holding for Ravi'), startsWith('+₹'));
    expect(amountIn(tester, 'Inter-Account Transfer'), startsWith('₹'), reason: 'a transfer has no sign');

    // Caption: the account; held/lent rows get their tag.
    String caption(String name) => tester
        .widgetList<Text>(find.descendant(of: rowWith(name), matching: find.byType(Text)))
        .map((t) => t.data ?? '')
        .firstWhere((d) => d.contains(' → '));
    expect(caption('Inter-Account Transfer'), contains(' → '));
    expect(find.descendant(of: rowWith('Holding for Ravi'), matching: find.text('Held')), findsOneWidget);
    // Under its spend, so it needs no tag to name it
    expect(find.descendant(of: rowWith('Groceries refund'), matching: find.textContaining('Refund for')), findsNothing);
  });

  testWidgets('goals load from their own endpoint (month detail has none)', (tester) async {
    final budget = (await tester.runAsync(load))!;
    expect(budget.evaluatedGoals.map((g) => g['name']), ['Headphones']);
  });

  testWidgets('the planned tab lists the bill due on its planned date', (tester) async {
    final budget = (await tester.runAsync(load))!;
    await pump(tester, budget);

    await tester.tap(find.byKey(const ValueKey('tab-planned')));
    await tester.pump();

    final rent = budget.transactionLists.planned.single;
    final now = DateTime.now();
    // The real date: on the fixture's due date the header reads "Today".
    final today = '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
    expect(find.text('Rent'), findsOneWidget);
    expect(find.text('₹25,000.00'), findsOneWidget);
    final header = rent.schedule == TxSchedule.overdue ? 'OVERDUE' : dayLabel(rent.plannedDate!, today).toUpperCase();
    expect(find.text(header), findsOneWidget);
    expect(find.byKey(ValueKey('mark-paid-${rent.id}')), findsOneWidget);
  });

  testWidgets('sorts and filters from one menu that stays open, and clears with the chips', (tester) async {
    final budget = (await tester.runAsync(load))!;
    final filters = TxFilters();
    addTearDown(filters.dispose);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(
        home: Scaffold(
          appBar: AppBar(actions: [TxFilterMenu(filters: filters)]),
          body: TransactionsScreen(filters: filters),
        ),
      ),
    ));
    await tester.pump();
    final account = budget.accountNamesById.entries.first;
    Finder inMenu(String text) =>
        find.descendant(of: find.byKey(const ValueKey('app-menu')), matching: find.text(text)).hitTestable();
    Future<void> tap(Finder f) async {
      await tester.tap(f);
      await tester.pumpAndSettle();
    }

    await tap(find.byKey(const ValueKey('tx-filter-menu')));
    expect(inMenu('Oldest first'), findsNothing, reason: 'folded');
    expect(inMenu('Status'), findsNothing, reason: 'only on Planned');

    await tap(inMenu('Sort'));
    await tap(inMenu('Oldest first'));
    expect(filters.sort, TxSort.oldest);
    expect(inMenu('Oldest first'), findsOneWidget, reason: 'named on the folded row');

    await tap(inMenu('Account'));
    await tap(inMenu(account.value));
    expect(filters.accountId, account.key);
    expect(filters.active, isTrue);

    await tester.tapAt(const Offset(20, 500));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('app-menu')), findsNothing);
    await tap(find.bySemanticsLabel('Remove sort Oldest first'));
    await tap(find.bySemanticsLabel('Remove filter ${account.value}'));
    expect(filters.active, isFalse);

    filters.update(planned: true);
    await tester.pumpAndSettle();
    await tap(find.byKey(const ValueKey('tx-filter-menu')));
    await tap(inMenu('Status'));
    await tap(inMenu('Overdue'));
    expect(filters.status, TxSchedule.overdue);
  });
}
