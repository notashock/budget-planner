import 'dart:convert';
import 'dart:io';

import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/screens/auth_screen.dart';
import 'package:budget_mobile/screens/legal_screen.dart';
import 'package:budget_mobile/widgets/app_icon.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show rootBundle;
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

void main() {
  test('the icon and legal text are the web\'s own', () {
    String read(String path) => File(path).readAsStringSync().replaceAll('\r\n', '\n');
    expect(read('assets/legal.json'), read('../web/src/legal.json'));
    expect(read('assets/app_icon.svg'), read('../web/public/icon.svg'));
    expect((jsonDecode(read('assets/legal.json')) as Map)['notice'], legalNotice);
  });

  // 320 dp: the narrowest phone, where a long line would wrap or overflow
  for (final width in [320.0, 393.0]) {
    testWidgets('sign-in at $width dp has the app icon, notice and both documents', (tester) async {
      tester.view.devicePixelRatio = 1;
      tester.view.physicalSize = Size(width, 700);
      addTearDown(tester.view.reset);
      rootBundle.clear(); // a text cached by the test before never arrives in this one
      await tester.pumpWidget(ChangeNotifierProvider(
        create: (_) => AuthProvider(),
        child: const MaterialApp(home: AuthScreen()),
      ));
      await tester.pump();
      expect(find.byType(AppIcon), findsOneWidget);
      expect(find.text(legalNotice), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('ob-seg-register')));
      await tester.pump();
      expect(find.textContaining('Signing up accepts the'), findsOneWidget);

      for (final (doc, heading) in [(LegalDoc.terms, 'What this app is'), (LegalDoc.privacy, 'In short')]) {
        await tester.tap(find.byKey(ValueKey('legal-${doc.name}')));
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
        await tester.pumpAndSettle();
        expect(find.text(doc.title), findsOneWidget);
        expect(find.text(heading), findsOneWidget);
        await tester.tap(find.byKey(const ValueKey('page-back')));
        await tester.pumpAndSettle();
      }
      expect(tester.takeException(), isNull);
    });
  }
}
