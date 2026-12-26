import 'package:budget_mobile/theme/app_theme.dart';
import 'package:budget_mobile/widgets/choice_rail.dart';
import 'package:budget_mobile/widgets/switcher.dart';
import 'package:budget_mobile/widgets/form_switch.dart';
import 'package:budget_mobile/widgets/still_scroll_view.dart';
import 'package:budget_mobile/widgets/web_icons.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/fake_font_http.dart';

class _Painted extends CustomPainter {
  _Painted(this.count);
  final List<int> count;
  @override
  void paint(Canvas canvas, Size size) => count[0]++;
  @override
  bool shouldRepaint(_Painted old) => false;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  useFakeFontHttp();

  late List<String> felt;
  setUp(() {
    felt = [];
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(const MethodChannel('budget_planner/haptics'), (call) async {
      felt.add('${call.arguments}');
      return true;
    });
  });

  Future<void> pump(WidgetTester tester, Widget child, {bool still = false}) => tester.pumpWidget(MaterialApp(
        theme: AppTheme.lightTheme,
        home: MediaQuery(
          data: MediaQueryData(size: const Size(400, 800), disableAnimations: still),
          child: Scaffold(body: Align(alignment: Alignment.topLeft, child: SizedBox(width: 360, child: child))),
        ),
      ));

  Widget switcher(int index, void Function(int) onTap) => Switcher(index: index, onTap: onTap, tabs: const [
        SwitcherTab(key: ValueKey('a'), label: 'Spending', icon: WebIcons.zap),
        SwitcherTab(key: ValueKey('b'), label: 'Income', icon: WebIcons.trendingUp),
        SwitcherTab(key: ValueKey('c'), label: 'Plan', icon: WebIcons.plus),
        SwitcherTab(key: ValueKey('d'), label: 'Move', icon: WebIcons.arrowRightLeft),
      ]);

  testWidgets('switcher: the mark stretches over to the tapped tab, which grows; a tick once', (tester) async {
    var at = 0;
    await pump(tester, StatefulBuilder(builder: (context, set) => switcher(at, (i) => set(() => at = i))));
    final mark = find.byKey(const ValueKey('switcher-mark'));
    final before = tester.getRect(mark);
    final small = tester.getSize(find.byKey(const ValueKey('c'))).width;
    await tester.tap(find.byKey(const ValueKey('c')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 120));
    expect(tester.getSize(mark).width, greaterThan(before.width), reason: 'stretched on the way');
    await tester.pumpAndSettle();
    expect(tester.getRect(mark).left, tester.getRect(find.byKey(const ValueKey('c'))).left);
    expect(tester.getRect(mark).right, tester.getRect(find.byKey(const ValueKey('c'))).right);
    expect(tester.getSize(find.byKey(const ValueKey('c'))).width, greaterThan(small));
    expect(felt, ['select']);
  });

  testWidgets('switcher: dragging along it ticks at each tab and picks the one it is let go on', (tester) async {
    var at = 0;
    final picked = <int>[];
    await pump(tester, StatefulBuilder(builder: (context, set) => switcher(at, (i) {
          picked.add(i);
          set(() => at = i);
        })));
    final g = await tester.startGesture(const Offset(50, 24));
    for (var i = 0; i < 14; i++) {
      await g.moveBy(const Offset(20, 0));
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(picked, isEmpty, reason: 'not before it is let go');
    await g.up();
    await tester.pumpAndSettle();
    expect(picked, [3]);
    expect(felt, ['select', 'select', 'select']);
  });

  testWidgets('chip: a tick when it is chosen, none when it already is; fills without a jump in size', (tester) async {
    var on = false;
    await pump(tester, Row(children: [
      StatefulBuilder(builder: (context, set) => RailChip(label: 'Food', selected: on, onTap: () => set(() => on = true))),
    ]));
    await tester.tap(find.text('Food'));
    await tester.pumpAndSettle();
    expect(on, isTrue);
    await tester.tap(find.text('Food'));
    await tester.pumpAndSettle();
    expect(felt, ['select']);
  });

  Widget form(int page, double height) => FormHeight(
        page: page,
        child: FormSwitch(page: page, child: SizedBox(key: ValueKey('form'), height: height, child: Text('page $page'))),
      );

  testWidgets('forms: the old one leaves as a picture, the new one slides in, the height follows', (tester) async {
    Widget body(int page, double h) => Column(children: [form(page, h)]);
    await pump(tester, body(0, 100));
    await pump(tester, body(1, 300));
    await tester.pump(const Duration(milliseconds: 60));
    expect(find.byType(RawImage), findsOneWidget);
    expect(tester.getTopLeft(find.byKey(const ValueKey('form'))).dx, greaterThan(0));
    final mid = tester.getSize(find.byType(FormHeight)).height;
    expect(mid, inExclusiveRange(100, 300));
    await tester.pumpAndSettle();
    expect(find.byType(RawImage), findsNothing);
    expect(tester.getTopLeft(find.byKey(const ValueKey('form'))).dx, 0);
    expect(tester.getSize(find.byType(FormHeight)).height, 300);

    // The same form growing is not a switch
    await pump(tester, body(1, 400));
    expect(tester.getSize(find.byType(FormHeight)).height, 400);
  });

  testWidgets('forms: at once when the phone asks for less motion', (tester) async {
    await pump(tester, Column(children: [form(0, 100)]), still: true);
    await pump(tester, Column(children: [form(1, 300)]), still: true);
    expect(find.byType(RawImage), findsNothing);
    expect(tester.getSize(find.byType(FormHeight)).height, 300);
  });

  testWidgets('a scrolled page is not painted again', (tester) async {
    final count = [0];
    await pump(tester, SizedBox(
      height: 600,
      child: StillScrollView(child: CustomPaint(painter: _Painted(count), size: const Size(360, 2000))),
    ));
    final first = count[0];
    final g = await tester.startGesture(const Offset(100, 500));
    for (var i = 0; i < 20; i++) {
      await g.moveBy(const Offset(0, -15));
      await tester.pump(const Duration(milliseconds: 16));
    }
    await g.up();
    await tester.pumpAndSettle();
    expect(count[0], first);
  });
}
