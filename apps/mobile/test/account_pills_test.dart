import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/widgets/account_pills.dart';

const _pills = [
  AccountPill(id: 'all', label: 'All', amount: '₹90'),
  AccountPill(id: 'a', label: 'HDFC', amount: '₹50'),
  AccountPill(id: 'b', label: 'Paytm', amount: '₹40'),
];

Widget _app({bool still = false, List<AccountPill> pills = _pills}) {
  var selected = 'all';
  return MaterialApp(
    home: MediaQuery(
      data: MediaQueryData(disableAnimations: still),
      child: Scaffold(
        body: StatefulBuilder(
          builder: (_, set) => AccountPills(pills: pills, selectedId: selected, onSelected: (id) => set(() => selected = id)),
        ),
      ),
    ),
  );
}

Finder _pill(String id) => find.byKey(ValueKey('account-pill-$id'));

/// How far a pill's contents sit from where they were laid out.
double _shift(WidgetTester tester, String id) => tester
    .widget<Transform>(find.descendant(of: _pill(id), matching: find.byType(Transform)).first)
    .transform
    .getTranslation()
    .x;

void main() {
  testWidgets('a held pill pushes its neighbours away, and they spring back past rest', (tester) async {
    await tester.pumpWidget(_app());
    final widths = [for (final p in _pills) tester.getSize(_pill(p.id))];
    final g = await tester.startGesture(tester.getCenter(_pill('a')));
    await tester.pumpAndSettle();
    expect(_shift(tester, 'all'), lessThan(-3));
    expect(_shift(tester, 'b'), greaterThan(3));
    expect([for (final p in _pills) tester.getSize(_pill(p.id))], widths, reason: 'nothing is laid out again');

    await g.up();
    var lowest = 0.0;
    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(milliseconds: 8));
      lowest = lowest < _shift(tester, 'b') ? lowest : _shift(tester, 'b');
    }
    expect(lowest, lessThan(-0.2), reason: 'the spring overshoots');
    await tester.pumpAndSettle();
    expect(_shift(tester, 'b'), 0);
  });

  testWidgets('a quick tap selects and still bounces', (tester) async {
    await tester.pumpWidget(_app());
    final handle = tester.ensureSemantics();
    await tester.tap(_pill('b'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 40));
    expect(_shift(tester, 'a'), lessThan(-0.5));
    await tester.pumpAndSettle();
    expect(tester.getSemantics(find.text('Paytm')), containsSemantics(isSelected: true, isButton: true));
    handle.dispose();
  });

  testWidgets('dragging the strip lets go of the pill and selects nothing', (tester) async {
    await tester.pumpWidget(_app(pills: [
      ..._pills,
      for (var i = 0; i < 12; i++) AccountPill(id: 'x$i', label: 'Account $i', amount: '₹1,000'),
    ]));
    final handle = tester.ensureSemantics();
    await tester.drag(_pill('b'), const Offset(-150, 0));
    await tester.pumpAndSettle();
    expect(_shift(tester, 'a'), 0);
    expect(tester.getSemantics(find.text('All')), containsSemantics(isSelected: true));
    handle.dispose();
  });

  testWidgets('a tap while the strip still slides picks that pill and brings it into view', (tester) async {
    await tester.pumpWidget(_app(pills: [
      ..._pills,
      for (var i = 0; i < 12; i++) AccountPill(id: 'x$i', label: 'Account $i', amount: '₹1,000'),
    ]));
    final handle = tester.ensureSemantics();
    await tester.tap(_pill('x1'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    await tester.tap(_pill('b'));
    await tester.pumpAndSettle();
    expect(tester.getSemantics(find.text(_pills.last.label)), containsSemantics(isSelected: true));
    expect(tester.getTopLeft(_pill('b')).dx, greaterThanOrEqualTo(0));
    handle.dispose();
  });

  testWidgets('with animations off nothing moves on a tap', (tester) async {
    await tester.pumpWidget(_app(still: true));
    await tester.tap(_pill('b'));
    await tester.pump();
    expect(_shift(tester, 'a'), 0);
    expect(tester.hasRunningAnimations, isFalse);
  });

  testWidgets('accounts can come and go', (tester) async {
    await tester.pumpWidget(_app());
    await tester.pumpWidget(_app(pills: _pills.sublist(0, 2)));
    await tester.pumpAndSettle();
    expect(_pill('b'), findsNothing);
    expect(tester.takeException(), isNull);
  });
}
