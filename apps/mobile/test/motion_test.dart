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
}
