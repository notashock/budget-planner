import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:budget_mobile/services/entry_memory.dart';

import 'refund_link_test.dart' show pumpSheet;

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    EntryMemory.resetForTest();
  });

  testWidgets('a spend saves a typed place, and a recent place is one tap', (tester) async {
    final budget = await pumpSheet(tester, extra: [
      {'_id': 't9', 'title': 'Tea', 'amount': 2000, 'status': 'successful', 'origin': 'spot', 'category': 'Food',
        'accountId': 'b1', 'date': '2026-11-14', 'location': 'Office canteen', 'locationLat': null, 'locationLng': null},
    ]);
    expect(find.byKey(const ValueKey('entry-place')), findsOneWidget);
    expect(find.byKey(const ValueKey('entry-place-gps')), findsOneWidget);

    await tester.ensureVisible(find.byKey(const ValueKey('entry-place-Office canteen')));
    await tester.tap(find.byKey(const ValueKey('entry-place-Office canteen')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('entry-amount')), '20');
    await tester.ensureVisible(find.byKey(const ValueKey('entry-primary')));
    await tester.tap(find.byKey(const ValueKey('entry-primary')));
    await tester.pumpAndSettle();

    final tx = budget.created.single;
    expect(tx['location'], 'Office canteen');
    expect(tx['locationLat'], isNull);
  });

  testWidgets('editing shows the stored place and its GPS mark', (tester) async {
    await pumpSheet(tester, item: {
      '_id': 't9', 'title': 'Tea', 'amount': 2000, 'origin': 'spot', 'category': 'Food', 'accountId': 'b1',
      'date': '2026-11-14', 'location': 'Office canteen', 'locationLat': 12.9, 'locationLng': 77.6,
    });
    final field = tester.widget<TextField>(find.byKey(const ValueKey('entry-place')));
    expect(field.controller!.text, 'Office canteen');
    expect(find.byIcon(Icons.my_location), findsOneWidget);
  });
}
