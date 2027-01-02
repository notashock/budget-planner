import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/widgets/fade.dart';
import 'package:budget_mobile/widgets/liquid.dart';
import 'package:budget_mobile/widgets/motion.dart';

double _opacity(WidgetTester tester) =>
    tester.widget<Fade>(find.descendant(of: find.byType(FadeSlideIn), matching: find.byType(Fade))).opacity;

void main() {
  testWidgets('FadeSlideIn fades in over the base duration', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: FadeSlideIn(child: Text('row'))));
    expect(_opacity(tester), 0);
    await tester.pumpAndSettle();
    expect(_opacity(tester), 1);
  });

  testWidgets('reduced motion: FadeSlideIn shows at once', (tester) async {
    await tester.pumpWidget(const MediaQuery(
      data: MediaQueryData(disableAnimations: true),
      child: MaterialApp(home: FadeSlideIn(index: 3, child: Text('row'))),
    ));
    expect(_opacity(tester), 1);
  });

  testWidgets('PressScale sinks while pressed and comes back', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Center(child: PressScale(child: SizedBox(width: 80, height: 40, child: ColoredBox(color: Colors.blue))))));
    final gesture = await tester.startGesture(tester.getCenter(find.byType(PressScale)));
    await tester.pumpAndSettle();
    expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 0.97);
    await gesture.up();
    await tester.pumpAndSettle();
    expect(tester.widget<AnimatedScale>(find.byType(AnimatedScale)).scale, 1);
  });

  // Found on the phone (1.1.2-pre.2): fading the whole tab with Opacity put the
  // glass headers' BackdropFilter inside a faded layer, which drew a pattern
  // over the background while switching tabs.
  testWidgets('TabPour never wraps the screen (and its glass) in Opacity', (tester) async {
    Widget app(int i) => MaterialApp(
          home: TabPour(
            index: i,
            children: [
              for (final n in [0, 1])
                BackdropFilter(filter: ColorFilter.mode(Colors.transparent, BlendMode.srcOver), child: Text('tab $n')),
            ],
          ),
        );
    await tester.pumpWidget(app(0));
    await tester.pumpWidget(app(1));
    await tester.pump(const Duration(milliseconds: 60));
    expect(find.ancestor(of: find.byType(BackdropFilter), matching: find.byWidgetPredicate((w) => w is Opacity || w is Fade)), findsNothing);
    expect(find.byKey(const ValueKey('tab-pour-rim')), findsOneWidget);
    expect(find.text('tab 0'), findsOneWidget, reason: 'the old screen stays underneath until it is covered');
    await tester.tap(find.text('tab 0'), warnIfMissed: false);
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('tab-pour-rim')), findsNothing);
    expect(find.text('tab 0'), findsNothing);
    expect(find.text('tab 1'), findsOneWidget);
  });

  testWidgets('a tab switch paints the new screen once, not on every frame', (tester) async {
    var paints = 0;
    final screens = [const SizedBox.expand(), CustomPaint(painter: _CountPaints(() => paints++), size: Size.infinite)];
    Widget app(int i) => MaterialApp(home: TabPour(index: i, children: screens));
    await tester.pumpWidget(app(0));
    await tester.pumpWidget(app(1));
    var frames = 0;
    while (tester.binding.hasScheduledFrame) {
      await tester.pump(const Duration(milliseconds: 16));
      frames++;
    }
    expect(frames, inInclusiveRange(10, 27), reason: 'a real animation, done in about 400 ms');
    expect(paints, 1);
  });

  testWidgets('a screen keeps its state through switches', (tester) async {
    Widget app(int i) => MaterialApp(home: TabPour(index: i, children: const [Material(child: TextField()), SizedBox()]));
    await tester.pumpWidget(app(0));
    await tester.enterText(find.byType(TextField), 'kept');
    for (final i in [1, 0]) {
      await tester.pumpWidget(app(i));
      await tester.pumpAndSettle();
    }
    expect(find.text('kept'), findsOneWidget);
  });

  test('the wave pours from the bottom, starts empty and ends covering the screen', () {
    for (final d in [0.0, 0.3, 1.0]) {
      expect(liquidReach(0, d), 0);
      expect(liquidReach(1, d), 1);
    }
    expect(liquidReach(0.4, 0), greaterThan(liquidReach(0.4, 0.5)));
    expect(liquidReach(0.4, 0.5), greaterThan(liquidReach(0.4, 1)));
  });

  test('the drop is a plain rounded rectangle at rest and thins in the middle on the way', () {
    final rest = liquidDrop(head: 10, tail: 10, width: 60, height: 44);
    expect(rest.getBounds(), const Rect.fromLTWH(10, 0, 60, 44));
    expect(rest.contains(const Offset(40, 1)), isTrue);
    final moving = liquidDrop(head: 80, tail: 10, width: 60, height: 44);
    expect(moving.getBounds().width, 130);
    expect(moving.contains(const Offset(75, 22)), isTrue);
    expect(moving.contains(const Offset(75, 6)), isFalse);
  });

  test('the spring curve starts at 0, does not bounce, and lands on 1', () {
    expect(AppMotion.spring.transform(0), 0);
    expect(AppMotion.spring.transform(1), 1);
    final peak = [for (var i = 1; i < 100; i++) AppMotion.spring.transform(i / 100)].reduce((a, b) => a > b ? a : b);
    expect(peak, lessThanOrEqualTo(1.0));
    expect((AppMotion.spring.transform(0.99) - 1).abs(), lessThan(0.01));
  });
}

class _CountPaints extends CustomPainter {
  _CountPaints(this.onPaint);
  final VoidCallback onPaint;

  @override
  void paint(Canvas canvas, Size size) => onPaint();

  @override
  bool shouldRepaint(_CountPaints old) => false;
}
