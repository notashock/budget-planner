import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/widgets/expanding_card.dart';
import 'package:budget_mobile/widgets/springs.dart';
import 'package:budget_mobile/widgets/swipe_row.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// The spring motion (widgets/springs.dart), the swipe and the haptics.
void main() {
  Widget row(String name) => SizedBox(key: ValueKey(name), height: 50, child: Text(name));
  Widget app(Widget child, {bool still = false}) => MaterialApp(
        home: Builder(
          builder: (context) => MediaQuery(
            data: MediaQuery.of(context).copyWith(disableAnimations: still),
            child: Scaffold(body: SingleChildScrollView(child: child)),
          ),
        ),
      );
  Widget list(List<String> names, {Object? still}) => MotionList(still: still, children: [for (final n in names) row(n)]);
  const step = Duration(milliseconds: 60);

  /// What was felt, in order.
  List<String> feel(WidgetTester tester) {
    final felt = <String>[];
    final messenger = tester.binding.defaultBinaryMessenger;
    const channel = MethodChannel('budget_planner/haptics');
    messenger.setMockMethodCallHandler(channel, (call) async {
      felt.add(call.arguments as String);
      return true;
    });
    addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
    return felt;
  }

  group('MotionList', () {
    testWidgets('a new row unfolds and the ones below make room', (tester) async {
      await tester.pumpWidget(app(list(['a', 'c'])));
      expect(tester.getTopLeft(find.text('c')).dy, 50, reason: 'the first rows are simply there');
      await tester.pumpWidget(app(list(['a', 'b', 'c'])));
      await tester.pump(step);
      expect(tester.getTopLeft(find.text('c')).dy, inExclusiveRange(50, 100));
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.text('c')).dy, 100);
    });

    testWidgets('a removed row folds away where it stood, and Undo brings it back from there', (tester) async {
      await tester.pumpWidget(app(list(['a', 'b', 'c'])));
      await tester.pumpWidget(app(list(['a', 'c'])));
      await tester.pump(step);
      final folding = tester.getTopLeft(find.text('c')).dy;
      expect(folding, inExclusiveRange(50, 100));
      await tester.pumpWidget(app(list(['a', 'b', 'c'])));
      expect(tester.getTopLeft(find.text('c')).dy, closeTo(folding, 12), reason: 'no jump');
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.text('c')).dy, 100);

      await tester.pumpWidget(app(list(['a', 'c'])));
      await tester.pumpAndSettle();
      expect(find.text('b'), findsNothing);
    });

    testWidgets('a whole new list, a search and reduced motion just show the rows', (tester) async {
      final many = [for (var i = 0; i < 20; i++) 'n$i'];
      await tester.pumpWidget(app(list(['a'])));
      await tester.pumpWidget(app(list(many)));
      expect(tester.getTopLeft(find.text('n3')).dy, 150);
      expect(find.text('a'), findsNothing);

      await tester.pumpWidget(app(list(['a', 'b'], still: 'x')));
      await tester.pumpWidget(app(list(['b'], still: 'xy')));
      expect(find.text('a'), findsNothing);

      await tester.pumpWidget(app(list(['b', 'c'], still: 'xy'), still: true));
      expect(tester.getTopLeft(find.text('c')).dy, 50);
      await tester.pumpWidget(app(list(['c'], still: 'xy'), still: true));
      expect(find.text('b'), findsNothing);
    });
  });

  testWidgets('FoldOpen passes its height a little, rests on it, and is gone when closed', (tester) async {
    Widget fold(bool open) => app(FoldOpen(child: open ? const SizedBox(height: 200, child: Text('in')) : null));
    await tester.pumpWidget(fold(false));
    await tester.pumpWidget(fold(true));
    var tallest = 0.0;
    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(milliseconds: 16));
      final h = tester.getSize(find.byType(FoldOpen)).height;
      if (h > tallest) tallest = h;
    }
    expect(tallest, inExclusiveRange(200, 210));
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(FoldOpen)).height, 200);
    await tester.pumpWidget(fold(false));
    await tester.pump(step);
    expect(find.text('in'), findsOneWidget);
    await tester.pumpAndSettle();
    expect(find.text('in'), findsNothing);
  });

  testWidgets('RollingAmount counts only when the amount changes', (tester) async {
    Widget amount(int v) => app(RollingAmount(value: v, format: (v) => '$v', style: const TextStyle()));
    await tester.pumpWidget(amount(1000));
    expect(find.text('1000'), findsOneWidget);
    await tester.pumpWidget(amount(2000));
    await tester.pump();
    await tester.pump(step);
    final shown = int.parse(tester.widget<Text>(find.byType(Text)).data!);
    expect(shown, inExclusiveRange(1000, 2000));
    await tester.pumpAndSettle();
    expect(find.text('2000'), findsOneWidget);
  });

  group('SwipeRow', () {
    Future<List<String>> pump(WidgetTester tester) async {
      final done = <String>[];
      await tester.pumpWidget(app(SwipeRow(
        id: 'a',
        onMarkPaid: () => done.add('paid'),
        onEdit: () => done.add('edit'),
        child: const SizedBox(height: 60, width: double.infinity, child: Text('row')),
      )));
      return done;
    }

    testWidgets('ticks where letting go acts, and again on the way back', (tester) async {
      final felt = feel(tester);
      final done = await pump(tester);
      final g = await tester.startGesture(tester.getCenter(find.byType(SwipeRow)));
      await g.moveBy(const Offset(30, 0));
      await g.moveBy(const Offset(200, 0));
      expect(felt, isEmpty);
      await g.moveBy(const Offset(150, 0));
      await tester.pump();
      expect(felt, ['threshold']);
      await g.moveBy(const Offset(-200, 0));
      expect(felt, ['threshold', 'threshold']);
      await tester.pump(const Duration(seconds: 1));
      await g.up();
      await tester.pumpAndSettle();
      expect(done, isEmpty, reason: 'let go before the threshold');
      expect(tester.getTopLeft(find.text('row')).dx, 0);
    });

    testWidgets('a fling acts before the threshold', (tester) async {
      final done = await pump(tester);
      await tester.fling(find.text('row'), const Offset(-120, 0), 1500);
      await tester.pumpAndSettle();
      expect(done, ['edit']);
    });
  });

  group('transaction cards', () {
    Future<void> pump(WidgetTester tester) async {
      tester.view.devicePixelRatio = 2.75;
      tester.view.physicalSize = const Size(393 * 2.75, 852 * 2.75);
      addTearDown(tester.view.reset);
      final budget = (await tester.runAsync(FixtureBudget().load))!;
      await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
        value: budget,
        child: const MaterialApp(home: Scaffold(body: TransactionsScreen())),
      ));
      await tester.pumpAndSettle();
    }

    final kind = find.byKey(const ValueKey('detail-kind'));
    Finder card(String name) => find.ancestor(of: find.text(name), matching: find.byType(ExpandingCard));

    testWidgets('a tap opens the card in place, silently, and one at a time', (tester) async {
      final felt = feel(tester);
      await pump(tester);
      final closed = tester.getSize(card('Groceries')).height;
      // The group's corners and lines, and no gap between its rows
      List<Object?> group() => [
            for (final e in find.byType(ExpandingCard).evaluate()) ...[
              tester.widget<Material>(find.descendant(of: find.byWidget(e.widget), matching: find.byType(Material)).first).borderRadius,
              tester.widget<DecoratedBox>(find.descendant(of: find.byWidget(e.widget), matching: find.byType(DecoratedBox)).first).decoration,
            ],
          ];
      final look = group();
      final gap = tester.getTopLeft(card('Coffee')).dy - tester.getBottomLeft(card('Groceries')).dy;
      await tester.tap(find.text('Groceries'));
      await tester.pumpAndSettle();
      expect(group(), look);
      expect(tester.getTopLeft(card('Coffee')).dy - tester.getBottomLeft(card('Groceries')).dy, gap);
      expect(find.descendant(of: card('Groceries'), matching: kind), findsOneWidget);
      expect(find.byType(BottomSheet), findsNothing);

      await tester.tap(find.text('Coffee'));
      await tester.pumpAndSettle();
      expect(find.descendant(of: card('Coffee'), matching: kind), findsOneWidget);
      expect(kind, findsOneWidget);
      expect(tester.getSize(card('Groceries')).height, closed);
      await tester.tap(find.text('Coffee'));
      await tester.pumpAndSettle();
      expect(kind, findsNothing);
      expect(felt, isEmpty);
    });

    testWidgets('deleting from the open card asks first, then confirms with a tap you feel', (tester) async {
      final felt = feel(tester);
      await pump(tester);
      await tester.tap(find.text('Groceries'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('detail-remove')));
      await tester.pumpAndSettle();
      expect(felt, isEmpty);
      await tester.tap(find.descendant(of: find.byType(AlertDialog), matching: find.text('Delete')));
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 100)));
      await tester.pumpAndSettle();
      expect(felt, ['confirm']);
    });
  });
}
