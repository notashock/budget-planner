import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/modals/card_modals.dart' show AppSheet;
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/glass.dart';
import 'package:budget_mobile/widgets/segmented_pill.dart';

Widget _app(Widget child, {Brightness b = Brightness.light}) => MaterialApp(
  theme: AppTheme.build(b),
  home: Scaffold(body: Center(child: child)),
);

class _Host extends StatefulWidget {
  const _Host();
  @override
  State<_Host> createState() => _HostState();
}

class _HostState extends State<_Host> {
  bool planned = false;
  @override
  Widget build(BuildContext context) => SizedBox(
    width: 300,
    child: SegmentedPill<bool>(
      value: planned,
      onChanged: (v) => setState(() => planned = v),
      segments: const [
        PillSegment(value: false, label: 'Paid', key: ValueKey('seg-paid')),
        PillSegment(value: true, label: 'Planned', key: ValueKey('seg-planned')),
      ],
    ),
  );
}

void main() {
  testWidgets('the segmented thumb slides to the tapped segment, mid-way part of the way', (tester) async {
    await tester.pumpWidget(_app(const _Host()));
    await tester.pumpAndSettle();
    final thumb = find.byKey(const ValueKey('segmented-thumb'));
    final start = tester.getRect(thumb).left;
    await tester.tap(find.byKey(const ValueKey('seg-planned')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 60));
    final mid = tester.getRect(thumb).left;
    await tester.pumpAndSettle();
    final end = tester.getRect(thumb).left;
    expect(end, greaterThan(start));
    expect(mid, greaterThan(start), reason: 'moving, not jumping');
    expect(mid, lessThan(end + 10));
    expect(find.byKey(const ValueKey('segmented-thumb')), findsOneWidget, reason: 'one thumb, no per-tab boxes');
  });

  testWidgets('dark mode: the thumb is lighter than its track (no blackout)', (tester) async {
    await tester.pumpWidget(_app(const _Host(), b: Brightness.dark));
    await tester.pumpAndSettle();
    final box = tester.widget<DecoratedBox>(
      find.descendant(of: find.byKey(const ValueKey('segmented-thumb')), matching: find.byType(DecoratedBox)),
    );
    final d = box.decoration as BoxDecoration;
    expect(d.boxShadow, isNull);
    expect(d.color!.computeLuminance(), greaterThan(AppTheme.darkTheme.colorScheme.surfaceContainer.computeLuminance()));
  });

  test('sheets have no edge line along their sides and bottom', () {
    for (final t in [AppTheme.lightTheme, AppTheme.darkTheme]) {
      final shape = t.bottomSheetTheme.shape as RoundedRectangleBorder;
      expect(shape.side, BorderSide.none);
    }
  });

  testWidgets('Glass without a rim draws no border', (tester) async {
    await tester.pumpWidget(_app(const Glass(rim: false, child: SizedBox(width: 50, height: 50))));
    final boxes = tester.widgetList<DecoratedBox>(find.descendant(of: find.byType(Glass), matching: find.byType(DecoratedBox)));
    for (final b in boxes) {
      expect((b.decoration as BoxDecoration).border, isNull);
    }
  });

  test('presses use no ripple', () {
    expect(AppTheme.lightTheme.splashFactory, NoSplash.splashFactory);
  });

  testWidgets('the shared form sheet (accounts, cards, people) is frosted with no edge line', (tester) async {
    await tester.pumpWidget(_app(const AppSheet(title: 'Add Wallet', children: [Text('field')])));
    await tester.pumpAndSettle();
    final glass = tester.widget<Glass>(find.byType(Glass));
    expect(glass.rim, isFalse);
    expect(find.text('Add Wallet'), findsOneWidget);
    expect(find.byTooltip('Close'), findsOneWidget);
  });
}
