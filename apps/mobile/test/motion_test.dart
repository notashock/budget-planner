import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/widgets/motion.dart';

double _opacity(WidgetTester tester) =>
    tester.widget<Opacity>(find.descendant(of: find.byType(FadeSlideIn), matching: find.byType(Opacity))).opacity;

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
  testWidgets('TabFade never wraps the screen (and its glass) in Opacity', (tester) async {
    Widget app(int i) => MaterialApp(
          home: TabFade(
            index: i,
            child: BackdropFilter(filter: ColorFilter.mode(Colors.transparent, BlendMode.srcOver), child: Text('tab $i')),
          ),
        );
    await tester.pumpWidget(app(0));
    await tester.pumpWidget(app(1));
    await tester.pump(const Duration(milliseconds: 60));
    expect(find.ancestor(of: find.byType(BackdropFilter), matching: find.byType(Opacity)), findsNothing);
    expect(find.byKey(const ValueKey('tab-fade-scrim')), findsOneWidget, reason: 'the switch still fades in');
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('tab-fade-scrim')), findsNothing);
  });
}
