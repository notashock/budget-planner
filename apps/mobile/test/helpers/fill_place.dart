import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

/// Spends and income need a place before they save: type one into the entry
/// sheet's Place field (no-op when the sheet has none, e.g. a planned bill).
Future<void> fillPlace(WidgetTester tester, [String place = 'Home']) async {
  final field = find.byKey(const ValueKey('entry-place'));
  if (field.evaluate().isEmpty) return;
  await tester.ensureVisible(field);
  await tester.enterText(field, place);
  await tester.pump();
}
