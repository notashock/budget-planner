import 'dart:convert';
import 'dart:io';

import 'package:budget_mobile/models/breakdown.dart';
import 'package:budget_mobile/screens/breakdown_screen.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/breakdown_charts.dart';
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

  Future<FixtureBudget> pump(WidgetTester tester, {Object? data, bool offline = false, double text = 1, String? accountId, ThemeData? theme}) async {
    tester.view.physicalSize = const Size(393 * 2, 3200 * 2);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    final budget = (await tester.runAsync(() => fb.load(edit: (f) => f['breakdown'] = data ?? sample)))!;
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
          monthCharts: const [Text('plan charts')],
          plan: (billsLeft: 300000, lowestBalance: 100000, lowestDate: '2026-12-27', safetyFloor: 500000, endBalance: 900000),
          onOpenReview: () {},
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
    expect(inStat('Income', '▲ 10%'), findsOneWidget);
    expect(inStat('Saved', '78% of income'), findsOneWidget);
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
    expect(find.text('Month review'), findsNothing);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('Oct 2026'), findsOneWidget);
    expect(find.textContaining('vs '), findsNothing);
    expect(tester.widget<IconButton>(find.ancestor(of: find.byTooltip('Month before'), matching: find.byType(IconButton)).first).onPressed, isNull);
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

  testWidgets("Day keeps Plan's charts to the month open on Plan", (tester) async {
    await pump(tester);
    await tester.tap(find.text('Day'));
    await tester.pumpAndSettle();
    expect(find.text('Spending by day'), findsOneWidget);
    expect(find.text('plan charts'), findsOneWidget);
    await tester.tap(find.byTooltip('Month before'));
    await tester.pumpAndSettle();
    expect(find.text('plan charts'), findsNothing);
    expect(inStat('Biggest day', '₹10,000'), findsOneWidget);
  });

  testWidgets('an account shows money in, money out and its balance', (tester) async {
    final fb = await pump(tester, accountId: 'a');
    expect(fb.requests.last.url.queryParameters, {'accountId': 'a'});
    expect(find.text('HDFC · vs 1 Nov – 10 Nov'), findsOneWidget);
    expect(stat('Money in'), findsOneWidget);
    expect(stat('Balance'), findsOneWidget);
    expect(find.text('Net worth'), findsNothing);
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

  test('axis steps are round and cover both ends', () {
    expect(niceTicks(0, 5000000), [0, 2000000, 4000000, 6000000]);
    expect(niceTicks(-150000, 300000).first, lessThanOrEqualTo(-150000));
    expect(niceTicks(0, 0).last, greaterThan(0));
  });

  test('a figure missing from an older server reads as zero, a wrong type does not', () {
    final b = Breakdown.fromJson({'months': [{'key': '2026-12', 'year': 2026, 'month': 12}], 'years': []});
    expect(b.months.single['spent'], 0);
    expect(b.months.single.comparison, isNull);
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
