import 'dart:io';

import 'package:budget_mobile/theme/app_menu.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _panel = ValueKey('app-menu');

Future<void> _show(WidgetTester tester, Alignment at, Widget child, {ThemeData? theme}) async {
  tester.view.physicalSize = const Size(390, 800);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    theme: theme ?? AppTheme.lightTheme,
    home: Scaffold(body: Align(alignment: at, child: child)),
  ));
}

Widget _button(List<String> picked, {int rows = 3}) => AppMenuButton(
      key: const ValueKey('trigger'),
      tooltip: 'Actions',
      entries: () => [for (var i = 0; i < rows; i++) AppMenuItem('Row $i', checked: i == 1, onTap: () => picked.add('Row $i'))],
      child: const SizedBox(width: 48, height: 48, child: AppMenuChevron()),
    );

void main() {
  testWidgets('opens under its trigger, lined up with its right edge, and runs the picked row', (tester) async {
    final picked = <String>[];
    await _show(tester, Alignment.topRight, _button(picked));
    await tester.tap(find.byKey(const ValueKey('trigger')));
    await tester.pumpAndSettle();
    final menu = tester.getRect(find.byKey(_panel));
    final trigger = tester.getRect(find.byKey(const ValueKey('trigger')));
    expect(menu.top, trigger.bottom + AppMenu.gap);
    // The trigger touches the screen edge: the menu keeps its margin
    expect(menu.right, 390 - AppMenu.margin);
    expect(menu.width, AppMenu.minWidth);

    await tester.tap(find.text('Row 2'));
    await tester.pumpAndSettle();
    expect(picked, ['Row 2']);
    expect(find.byKey(_panel), findsNothing);
  });

  testWidgets('opens above a trigger at the foot of the screen; a tap outside only closes it', (tester) async {
    final picked = <String>[];
    await _show(tester, Alignment.bottomLeft, _button(picked));
    await tester.tap(find.byKey(const ValueKey('trigger')));
    await tester.pumpAndSettle();
    final menu = tester.getRect(find.byKey(_panel));
    expect(menu.bottom, tester.getRect(find.byKey(const ValueKey('trigger'))).top - AppMenu.gap);
    expect(menu.left, AppMenu.margin);

    await tester.tapAt(const Offset(300, 100));
    await tester.pumpAndSettle();
    expect(find.byKey(_panel), findsNothing);
    expect(picked, isEmpty);
  });

  testWidgets('a long list scrolls inside the menu', (tester) async {
    final picked = <String>[];
    await _show(tester, Alignment.topRight, _button(picked, rows: 30));
    await tester.tap(find.byKey(const ValueKey('trigger')));
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byKey(_panel)).height, AppMenu.maxHeight);
    await tester.drag(find.text('Row 3'), const Offset(0, -2000));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Row 29'));
    await tester.pumpAndSettle();
    expect(picked, ['Row 29']);
  });

  testWidgets('it fades in and out in place', (tester) async {
    await _show(tester, Alignment.topRight, _button([]));
    await tester.tap(find.byKey(const ValueKey('trigger')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 40));
    final opening = tester.getRect(find.byKey(_panel)).width;
    expect(opening, inExclusiveRange(AppMenu.minWidth * 0.92, AppMenu.minWidth));
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(50, 700));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byKey(_panel), findsOneWidget);
    expect(tester.getRect(find.byKey(_panel)).width, inExclusiveRange(AppMenu.minWidth * 0.95, AppMenu.minWidth));
    await tester.pumpAndSettle();
    expect(find.byKey(_panel), findsNothing);
  });

  testWidgets('a select field opens a menu as wide as itself', (tester) async {
    var value = 'a';
    await _show(
      tester,
      Alignment.topCenter,
      StatefulBuilder(
        builder: (context, setState) => Padding(
          padding: const EdgeInsets.all(20),
          child: AppSelectField<String>(
            key: const ValueKey('field'),
            value: value,
            decoration: const InputDecoration(labelText: 'Person'),
            options: const [AppSelectOption('a', 'Asha'), AppSelectOption('b', 'Bala', tag: 'New', detail: '₹200')],
            onChanged: (v) => setState(() => value = v),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('field')));
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byKey(_panel)).width, 350);
    await tester.tap(find.text('Bala'));
    await tester.pumpAndSettle();
    expect(value, 'b');
    expect(find.text('Asha'), findsNothing);
  });

  test("no screen uses Material's own menus", () {
    final stray = RegExp(r'\b(PopupMenuButton|PopupMenuItem|showMenu|DropdownButton\w*|DropdownMenu\w*|MenuAnchor)\b');
    final files = Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'));
    expect([for (final f in files) if (stray.hasMatch(f.readAsStringSync())) f.path], isEmpty);
  });
}
