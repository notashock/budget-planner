import 'package:budget_mobile/widgets/haptics.dart';
import 'package:budget_mobile/widgets/press_tick.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('a press ticks once; scrolling, plain text, fields and disabled buttons are silent', (tester) async {
    final felt = <String>[];
    const channel = MethodChannel('budget_planner/haptics');
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
      felt.add(call.arguments as String);
      return true;
    });
    addTearDown(() => tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));

    await tester.pumpWidget(MaterialApp(
      builder: (_, child) => PressTick(child: child!),
      home: Scaffold(
        body: ListView(children: [
          FilledButton(onPressed: () {}, child: const Text('button')),
          const FilledButton(onPressed: null, child: Text('off')),
          ListTile(title: const Text('row'), onTap: () {}),
          GestureDetector(onTap: () {}, child: const Text('bare')),
          GestureDetector(onTap: Haptics.select, child: const Text('chip')),
          GestureDetector(onTap: Haptics.confirm, child: const Text('save')),
          const Text('plain'),
          const TextField(decoration: InputDecoration(hintText: 'field')),
          const SizedBox(height: 2000),
        ]),
      ),
    ));
    Future<List<String>> tap(String text) async {
      felt.clear();
      await tester.tap(find.text(text));
      await tester.pump(const Duration(milliseconds: 400));
      return [...felt];
    }

    expect(await tap('button'), ['select']);
    expect(await tap('row'), ['select']);
    expect(await tap('bare'), ['select']);
    expect(await tap('chip'), ['select'], reason: 'its own tick is enough');
    expect(await tap('save'), ['confirm']);
    expect(await tap('off'), isEmpty);
    expect(await tap('plain'), isEmpty);
    expect(await tap('field'), isEmpty);

    felt.clear();
    await tester.drag(find.text('row'), const Offset(0, -60));
    await tester.pumpAndSettle();
    expect(felt, isEmpty);
  });
}
