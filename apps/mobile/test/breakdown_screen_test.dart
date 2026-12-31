import 'dart:convert';
import 'dart:io';

import 'package:budget_mobile/widgets/category_rows.dart';
import 'package:budget_mobile/models/breakdown.dart';
import 'package:budget_mobile/screens/breakdown_screen.dart';
import 'package:budget_mobile/theme/app_palette.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/breakdown_charts.dart';
import 'package:budget_mobile/widgets/spending_calendar.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// Plan's Details on web's sample: October to 10 December 2026. The fixture is
/// the engine's own output for the entries in web's BreakdownSheet.test.jsx.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();
  final sample = jsonDecode(File('test/fixtures/breakdown_three_months.json').readAsStringSync());

  Future<FixtureBudget> pump(WidgetTester tester, {Object? data, bool offline = false, bool assistant = false, double text = 1, String? accountId, ThemeData? theme}) async {
    tester.view.physicalSize = const Size(393 * 2, 3200 * 2);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    final budget = (await tester.runAsync(() => fb.load(edit: (f) => f['breakdown'] = data ?? sample)))!;
    if (assistant) budget.userSettings['aiAssistantEnabled'] = true;
    fb.offline = offline;
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: budget,
      child: MaterialApp(
        theme: theme ?? AppTheme.lightTheme,
        builder: (context, app) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(text)),
          child: app!,
        ),
        home: BreakdownScreen(
          monthKey: '2026-12',
          currencySymbol: '₹',
          accountId: accountId,
          accountName: accountId == null ? null : 'HDFC',
          allowance: const Text('allowance'),
          plan: (billsLeft: 300000, lowestBalance: 100000, lowestDate: '2026-12-27', safetyFloor: 500000, endBalance: 900000, isCycle: false, isWaiting: false),
        ),
      ),
    ));
    await answer(tester);
    return fb;
  }

  Finder stat(String label) => find.ancestor(of: find.text(label), matching: find.byType(StatCard));
  Finder inStat(String label, String text) => find.descendant(of: stat(label), matching: find.text(text));

  testWidgets('shows each figure next to the same days of the month before', (tester) async {
    await pump(tester);
    expect(find.text('vs 1 Nov – 10 Nov'), findsOneWidget);
    expect(inStat('Spent', '₹12,000'), findsOneWidget);
    expect(inStat('Spent', '▲ 20%'), findsOneWidget);
    expect(inStat('Spent', 'vs ₹10,000'), findsOneWidget);
    // The change sits at the top right, the earlier amount under the current one
    final card = tester.getRect(stat('Spent')), change = tester.getRect(inStat('Spent', '▲ 20%'));
    expect(change.right, closeTo(card.right - 13, 1.5));
    expect(change.top, lessThan(tester.getRect(inStat('Spent', '₹12,000')).top));
    expect(tester.getRect(inStat('Spent', 'vs ₹10,000')).top, greaterThan(tester.getRect(inStat('Spent', '₹12,000')).bottom));
    expect(inStat('Income', '▲ 10%'), findsOneWidget);
    expect(inStat('Saved', '₹43,000'), findsOneWidget);
    expect(inStat('Saved', '▲ 56%'), findsOneWidget);
    // The close it is measured from is not shown
    expect(inStat('Saved', '₹77,000'), findsNothing);
    expect(inStat('Saved', 'vs ₹77,000'), findsNothing);
    expect(inStat('Saved', 'Projected'), findsOneWidget);
    expect(inStat('Saved', '₹31,100'), findsOneWidget);
    expect(find.text('Rest of this month'), findsOneWidget);
  });

  testWidgets('steps to an earlier month and stops at the first one', (tester) async {
    await pump(tester);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('Nov 2026'), findsOneWidget);
    expect(inStat('Spent', '₹15,000'), findsOneWidget);
    // What is still to come belongs to the month open on Plan
    expect(find.text('Rest of this month'), findsNothing);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('Oct 2026'), findsOneWidget);
    expect(find.textContaining('vs '), findsNothing);
    expect(tester.widget<IconButton>(find.ancestor(of: find.byTooltip('Month before'), matching: find.byType(IconButton)).first).onPressed, isNull);
  });

  testWidgets("has the month review's bills, entry counts and suggestion under Month", (tester) async {
    await pump(tester);
    expect(find.text('20 Dec · Fixed'), findsOneWidget);
    // December is not over, so it suggests nothing yet
    expect(find.text('Suggested for next month'), findsNothing);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('3 Nov · Fixed'), findsOneWidget);
    expect(find.text('8 Nov · Variable'), findsOneWidget);
    expect(find.text('2 entries · 100%'), findsOneWidget);
    expect(find.text('Suggested for next month'), findsOneWidget);
    expect(find.text('₹16,500'), findsOneWidget);
    expect(find.text("Assistant's insight"), findsNothing);
  });

  testWidgets('shows next to each share how much of it changed, not how the amount did', (tester) async {
    Map<String, Object> category(String name, int amount, int previous) => {'name': name, 'amount': amount, 'previous': previous, 'count': 1};
    final data = jsonDecode(jsonEncode(sample)) as Map<String, dynamic>;
    (data['months'] as List).last['categories'] = [category('Rent', 1400000, 400000), category('Food', 600000, 600000)];
    await pump(tester, data: data);
    // The same amount on food, but 30% of spending where it was 60%
    final food = find.byKey(const ValueKey('category-Food'));
    final share = tester.getRect(find.descendant(of: food, matching: find.text('1 entry · 30%')));
    final change = tester.getRect(find.descendant(of: food, matching: find.text('▼ 30%')));
    expect(change.left - share.right, 8);
    expect(find.descendant(of: find.byKey(const ValueKey('category-Rent')), matching: find.text('▲ 30%')), findsOneWidget);
  });

  testWidgets("lists a category's entries on a tap, for a month and for a year", (tester) async {
    final fb = await pump(tester);
    Map<String, Object> entry(int i, {String category = 'Food', bool isSpend = true}) => {
          'id': '$i', 'date': '2026-12-05', 'name': 'Entry $i', 'category': category, 'amount': -10000, 'isMove': false, 'isSpend': isSpend,
        };
    fb.fixtures['/api/v1/reports/breakdown/2026/12/entries'] = [entry(1), entry(2, category: 'Rent'), entry(3, isSpend: false)];
    fb.fixtures['/api/v1/reports/breakdown/2026/entries'] = [for (var i = 1; i <= 12; i++) entry(i)];
    final food = find.byKey(const ValueKey('category-Food'));
    await tester.tap(food);
    await answer(tester);
    expect(find.text('Entry 1'), findsOneWidget);
    expect(find.text('Sat, 5 Dec'), findsOneWidget);
    expect(find.text('Entry 2'), findsNothing);
    expect(find.text('Entry 3'), findsNothing);
    await tester.pumpAndSettle();
    // It folds away rather than vanishing
    final height = tester.getSize(find.byType(CategoryRows)).height;
    await tester.tap(food);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    expect(find.text('Entry 1'), findsOneWidget);
    final midway = tester.getSize(find.byType(CategoryRows)).height;
    await tester.pumpAndSettle();
    expect(midway, lessThan(height));
    expect(midway, greaterThan(tester.getSize(find.byType(CategoryRows)).height));
    expect(find.text('Entry 1'), findsNothing);

    await tester.tap(find.text('Year'));
    await tester.pumpAndSettle();
    fb.offline = true;
    await tester.tap(food);
    await answer(tester);
    await tester.pumpAndSettle();
    fb.offline = false;
    await tester.tap(find.text('Retry'));
    await answer(tester);
    await tester.pumpAndSettle();
    expect(find.text('Entry 12'), findsOneWidget);
    expect(find.text('Entry 1'), findsNothing);
    await tester.tap(find.text('Show all 12'));
    await tester.pumpAndSettle();
    expect(find.text('Entry 1'), findsOneWidget);
  });

  testWidgets('asks the assistant about a month only on a tap', (tester) async {
    final fb = await pump(tester, assistant: true);
    const path = '/api/v1/periods/2026/12/month-end-review';
    fb.fixtures[path] = {'aiExplanation': 'Food led your spending.'};
    bool asked() => fb.requests.any((r) => r.url.path == path);
    expect(asked(), isFalse);
    fb.offline = true;
    await tester.tap(find.text("Assistant's insight"));
    await answer(tester);
    expect(find.text('Could not load.'), findsOneWidget);
    fb.offline = false;
    await tester.tap(find.text('Try again'));
    await answer(tester);
    expect(asked(), isTrue);
    expect(find.text('Food led your spending.'), findsOneWidget);
  });

  testWidgets('the year lists its months, and a month opens from its bars', (tester) async {
    await pump(tester);
    await tester.tap(find.text('Year'));
    await tester.pumpAndSettle();
    expect(find.byType(MonthTable), findsOneWidget);
    expect(find.text('Typical month'), findsOneWidget);
    await tester.tapAt(tester.getCenter(find.descendant(of: find.byType(MonthBars), matching: find.byType(CustomPaint)).last) + const Offset(20, 0));
    await tester.pumpAndSettle();
    expect(find.text('Nov 2026'), findsOneWidget);
  });

  testWidgets("Day keeps Plan's allowance to the month open on Plan", (tester) async {
    await pump(tester);
    await tester.tap(find.text('Day'));
    await tester.pumpAndSettle();
    expect(inStat('No-spend days', 'vs 9'), findsOneWidget);
    expect(find.text('Spending by day'), findsOneWidget);
    expect(find.text('allowance'), findsOneWidget);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('allowance'), findsNothing);
    expect(inStat('Biggest day', '₹10,000'), findsOneWidget);
  });

  testWidgets('the calendar lists the entries of the day picked', (tester) async {
    final handle = tester.ensureSemantics();
    final fb = await pump(tester, accountId: 'a');
    const path = '/api/v1/reports/breakdown/2026/12/entries';
    fb.fixtures[path] = [
      {'id': '1', 'date': '2026-12-01', 'name': 'Pay', 'category': 'Salary', 'amount': 5500000, 'isMove': false},
      {'id': '2', 'date': '2026-12-05', 'name': 'Groceries', 'category': 'Food', 'amount': -1200000, 'isMove': false},
      {'id': '3', 'date': '2026-12-05', 'name': 'To cash', 'category': 'Transfer', 'amount': 20000, 'isMove': true},
    ];
    await tester.tap(find.text('Day'));
    await answer(tester);
    expect(fb.requests.last.url.path, path);
    expect(fb.requests.last.url.queryParameters, {'accountId': 'a'});
    // Opens on today, 10 December
    expect(find.text('No entries'), findsOneWidget);
    expect(find.bySemanticsLabel('Thu, 10 Dec, today: ₹0'), findsOneWidget);
    expect(find.byKey(const ValueKey('calendar-2026-12-11')), findsNothing);

    await tester.tap(find.byKey(const ValueKey('calendar-2026-12-05')));
    await tester.pump();
    expect(find.text('Groceries'), findsOneWidget);
    expect(find.text('₹12,000.00'), findsOneWidget);
    expect(find.text('₹200.00'), findsOneWidget);
    expect(find.text('Pay'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('calendar-2026-12-01')));
    await tester.pump();
    expect(find.text('+₹55,000.00'), findsOneWidget);
    handle.dispose();
  });

  testWidgets("tries again when a day's entries could not load", (tester) async {
    final fb = await pump(tester);
    fb.offline = true;
    await tester.tap(find.text('Day'));
    await answer(tester);
    expect(find.text('Could not load entries.'), findsOneWidget);
    fb.offline = false;
    await tester.tap(find.text('Retry'));
    await answer(tester);
    expect(find.text('No entries'), findsOneWidget);
  });

  test('days are shaded by rank, so one big bill does not wash out the rest', () {
    expect(shadeLevels([0, 100, 200, 300, 5000000, -50]), [0, 1, 2, 3, 4, 0]);
    expect(shadeLevels([0, 0]), [0, 0]);
  });

  testWidgets('an account shows money in, money out and its balance', (tester) async {
    final fb = await pump(tester, accountId: 'a');
    expect(fb.requests.last.url.queryParameters, {'accountId': 'a'});
    expect(find.text('HDFC · vs 1 Nov – 10 Nov'), findsOneWidget);
    expect(stat('Money in'), findsOneWidget);
    expect(stat('Balance'), findsOneWidget);
    expect(find.text('Net cash'), findsNothing);
    expect(find.text('Cashflow'), findsOneWidget);
    expect(find.text('In minus out'), findsOneWidget);
  });

  testWidgets('a failed load says so and tries again', (tester) async {
    final fb = await pump(tester, offline: true);
    expect(find.text('Could not load your history.'), findsOneWidget);
    fb.offline = false;
    await tester.tap(find.text('Retry'));
    await answer(tester);
    expect(find.text('Could not load your history.'), findsNothing);
    expect(stat('Spent'), findsOneWidget);
  });

  testWidgets('says so before the first entry', (tester) async {
    await pump(tester, data: {'months': [], 'years': [], 'recent': null});
    expect(find.text('No entries yet'), findsOneWidget);
  });

  for (final (name, theme, text) in [('light', AppTheme.lightTheme, 1.0), ('dark', AppTheme.darkTheme, 1.3), ('200 % text', AppTheme.lightTheme, 2.0)]) {
    testWidgets('every view fits a phone, with labelled buttons: $name', (tester) async {
      final handle = tester.ensureSemantics();
      await pump(tester, theme: theme, text: text);
      for (final view in ['Day', 'Year', 'Month']) {
        await tester.tap(find.text(view).first);
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: view);
        await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      }
      handle.dispose();
    });
  }

  test('spending follows the accent the user picked, money in stays plain ink', () {
    const blue = Color(0xFF0B57D0);
    final p = AppPalette.light.copyWith(accent: blue);
    expect(toneColor(p, Tone.out), blue);
    expect(toneColor(p, Tone.bill), Color.lerp(p.surface, blue, 0.45));
    expect(toneColor(p, Tone.moneyIn), p.text);
    // A device accent in dark mode is nearly white, so money in is grey there
    final dark = AppPalette.dark.copyWith(accent: const Color(0xFFA8C7FA));
    expect(toneColor(dark, Tone.moneyIn), dark.textMuted);
  });

  test('in black and white, spending, bills, money in and the period before are four apart shades', () {
    for (final p in [AppPalette.light, AppPalette.dark]) {
      final shades = [for (final t in [Tone.out, Tone.moneyIn, Tone.bill, Tone.before]) toneColor(p, t).computeLuminance()]..sort();
      for (var i = 1; i < shades.length; i++) {
        expect((shades[i] + 0.05) / (shades[i - 1] + 0.05), greaterThan(1.3));
      }
    }
  });

  test('axis steps are round and cover both ends', () {
    expect(niceTicks(0, 5000000), [0, 2000000, 4000000, 6000000]);
    expect(niceTicks(-150000, 300000).first, lessThanOrEqualTo(-150000));
    expect(niceTicks(0, 0).last, greaterThan(0));
  });

  test('a figure missing from an older server reads as zero, a wrong type does not', () {
    final b = Breakdown.fromJson({'months': [{'key': '2026-12', 'year': 2026, 'month': 12}], 'years': []});
    expect(b.months.single['spent'], 0);
    expect(b.months.single.comparison, isNull);
    expect(b.months.single.repeating, isEmpty);
    expect(b.months.single.suggestedEveryday, isNull);
    expect(() => Breakdown.fromJson({'months': 'x', 'years': []}), throwsFormatException);
  });
}

/// The mock answers on the real clock, the screen draws on the fake one.
Future<void> answer(WidgetTester tester) async {
  for (var i = 0; i < 4; i++) {
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
  }
  await tester.pump(const Duration(milliseconds: 100));
}
