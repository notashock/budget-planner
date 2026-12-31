import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/accounts_screen.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/fade.dart';
import 'package:budget_mobile/widgets/motion.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_font_http.dart';
import 'helpers/fixture_budget.dart';

/// Scrolling must not start work of its own (ADR 0102).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  testWidgets('rows a scroll brings in are simply there, the first ones fade in', (tester) async {
    await tester.pumpWidget(MaterialApp(
      home: ListView.builder(
        itemCount: 200,
        itemExtent: 60,
        itemBuilder: (_, i) => FadeSlideIn(child: Text('row $i')),
      ),
    ));
    Iterable<double> fades() => tester.widgetList<Fade>(find.byType(Fade)).map((f) => f.opacity);
    expect(fades().first, 0);
    await tester.pumpAndSettle();

    final finger = await tester.startGesture(const Offset(200, 500));
    for (var i = 0; i < 40; i++) {
      await finger.moveBy(const Offset(0, -40));
      await tester.pump(const Duration(milliseconds: 8));
      expect(fades().every((o) => o == 1), isTrue, reason: 'frame $i');
    }
    await finger.up();
    await tester.pumpAndSettle();
    expect(find.text('row 0'), findsNothing);
  });

  testWidgets('a shown row has no layer for its fade', (tester) async {
    await tester.pumpWidget(const Directionality(
      textDirection: TextDirection.ltr,
      child: Column(children: [Fade(opacity: 1, child: Text('shown')), Fade(opacity: 0.5, child: Text('coming in'))]),
    ));
    RenderFade of(String text) => tester.renderObject(find.ancestor(of: find.text(text), matching: find.byType(Fade)));
    expect(of('shown').isRepaintBoundary, isFalse);
    expect(of('coming in').debugLayer, isA<OpacityLayer>());
  });

  testWidgets('Accounts keeps its sections: scrolling away and back loads nothing again', (tester) async {
    final fb = FixtureBudget();
    final budget = (await tester.runAsync(fb.load))!;
    tester.view.physicalSize = const Size(400, 200);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget,
      child: MaterialApp(theme: AppTheme.lightTheme, home: const AccountsScreen()),
    ));
    await tester.pumpAndSettle();
    final before = fb.requests.length;
    final page = tester.state<ScrollableState>(find.byType(Scrollable).first).position;
    expect(page.maxScrollExtent, greaterThan(400), reason: 'long enough for a ListView to drop its ends');
    for (final to in [page.maxScrollExtent, 0.0, page.maxScrollExtent]) {
      page.jumpTo(to);
      await tester.pumpAndSettle();
    }
    expect(fb.requests.length, before);
  });
}
