import 'package:budget_mobile/modals/scan_pay_sheet.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/services/entry_memory.dart';
import 'package:budget_mobile/services/upi_service.dart';
import 'package:budget_mobile/theme/app_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// Scan and pay from Flutter's side: the native code is driven only through
/// the `budget_planner/upi` channel (android/.../UpiPay.kt).
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late List<MethodCall> calls;
  late Object? scanned;
  late Object? reply;
  String? copied;

  setUp(() {
    EntryMemory.resetForTest({});
    calls = [];
    reply = null;
    copied = null;
    messenger.setMockMethodCallHandler(const MethodChannel('budget_planner/upi'), (call) async {
      calls.add(call);
      final answer = switch (call.method) {
        'scan' => scanned,
        'apps' => [
            {'package': 'app.two', 'name': 'Two Pay', 'icon': null},
            {'package': 'app.one', 'name': 'One Pay', 'icon': null},
          ],
        'pay' => reply,
        _ => true,
      };
      if (answer is Exception) throw answer;
      return answer;
    });
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') copied = (call.arguments as Map)['text'] as String;
      return null;
    });
  });

  Future<void> open(WidgetTester tester, {bool resume = false}) async {
    final budget = await tester.runAsync(() => FixtureBudget().load());
    if (resume) await UpiService.setPending(PendingPayment(amount: 4200, name: 'Corner Shop', at: DateTime.now()));
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: budget!,
      child: MaterialApp(
        theme: AppTheme.build(Brightness.light),
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () => resume ? ScanPay.resume(context) : ScanPay.start(context),
              child: const Text('go'),
            ),
          ),
        ),
      ),
    ));
    await tester.tap(find.text('go'));
    await tester.pumpAndSettle();
  }

  String amountIn(WidgetTester tester) =>
      tester.widget<UnifiedEntryModal>(find.byType(UnifiedEntryModal)).carry!.amountText;

  testWidgets('a paid shop QR goes to the picked app, then to a filled entry', (tester) async {
    scanned = 'upi://pay?pa=shop@okaxis&pn=Corner%20Shop&mc=5411&am=250';
    reply = 'Status=SUCCESS';
    await open(tester);
    expect(find.byKey(const ValueKey('scan-amount-fixed')), findsOneWidget);
    await tester.tap(find.text('Two Pay'));
    await tester.pumpAndSettle();
    expect(calls.last.arguments, {'package': 'app.two', 'link': scanned});
    expect(amountIn(tester), '250');
    expect(find.text('Corner Shop'), findsWidgets);
    expect(await UpiService.pending(), isNull);
    // The order never changes
    expect([for (final a in await UpiService.apps()) a.package], ['app.one', 'app.two']);
  });

  testWidgets('no amount in the QR: it has to be typed', (tester) async {
    scanned = 'upi://pay?pa=shop@okaxis&mc=5411';
    await open(tester);
    await tester.tap(find.text('One Pay'));
    await tester.pumpAndSettle();
    expect(find.text('Enter an amount'), findsOneWidget);
    expect(calls.map((c) => c.method), isNot(contains('pay')));
    await tester.enterText(find.byKey(const ValueKey('scan-amount')), '42');
    await tester.tap(find.text('One Pay'));
    await tester.pumpAndSettle();
    expect((calls.last.arguments as Map)['link'], endsWith('&am=42.00'));
    // No answer from the app: ask
    await tester.tap(find.byKey(const ValueKey('scan-paid')));
    await tester.pumpAndSettle();
    expect(amountIn(tester), '42');
  });

  testWidgets('a failed payment is not logged', (tester) async {
    scanned = 'upi://pay?pa=shop@okaxis&mc=5411&am=5';
    reply = 'Status=FAILURE';
    await open(tester);
    await tester.tap(find.text('One Pay'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('scan-error')), findsOneWidget);
    expect(find.byType(UnifiedEntryModal), findsNothing);
    expect(await UpiService.pending(), isNull);
  });

  testWidgets('a person: the UPI ID is copied and the app opened', (tester) async {
    scanned = 'upi://pay?pa=asha@oksbi&pn=Asha&am=10';
    await open(tester);
    expect(find.text('COPY UPI ID AND OPEN'), findsOneWidget);
    await tester.tap(find.text('One Pay'));
    await tester.pumpAndSettle();
    expect((calls.last.method, calls.last.arguments, copied), ('open', 'app.one', 'asha@oksbi'));
    await tester.tap(find.byKey(const ValueKey('scan-not-paid')));
    await tester.pumpAndSettle();
    expect(find.byType(UnifiedEntryModal), findsNothing);
    expect(await UpiService.pending(), isNull);
  });

  testWidgets('asked again after Android closed the app', (tester) async {
    await open(tester, resume: true);
    expect(find.text('Did it go through?'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('scan-paid')));
    await tester.pumpAndSettle();
    expect(amountIn(tester), '42');
  });

  testWidgets('not a payment QR, and no scanner', (tester) async {
    scanned = 'https://example.com';
    await open(tester);
    expect(find.text('This is not a UPI payment QR'), findsOneWidget);
    scanned = PlatformException(code: 'downloading');
    ScaffoldMessenger.of(tester.element(find.text('go'))).clearSnackBars();
    await tester.tap(find.text('go'));
    await tester.pumpAndSettle();
    expect(find.textContaining('downloading'), findsOneWidget);
  });
}
