import 'dart:convert';

import 'package:budget_mobile/screens/sms_capture_screen.dart';
import 'package:budget_mobile/services/capture_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// Settings > Bank SMS asks for what background detection needs, until it has it.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const channel = MethodChannel('budget_planner/capture');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  late Map<String, dynamic> native;
  late List<String> calls;

  setUp(() {
    CaptureService.debugSupported = true;
    calls = [];
    native = {
      'smsAvailable': true,
      'smsPermission': true,
      'notificationPermission': true,
      'enabled': true,
      'locationAlways': false,
      'batteryUnrestricted': false,
    };
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call.method);
      if (call.method == 'status') return jsonEncode(native);
      if (call.method == 'requestLocation') return native['locationAlways'] = true;
      return null;
    });
  });
  tearDown(() {
    CaptureService.debugSupported = null;
    messenger.setMockMethodCallHandler(channel, null);
  });

  final location = find.byKey(const ValueKey('capture-location'));
  final battery = find.byKey(const ValueKey('capture-battery'));

  testWidgets('asks for location all the time, and stops once it is given', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SmsCaptureScreen()));
    await tester.pumpAndSettle();
    await tester.ensureVisible(location);
    await tester.tap(location);
    await tester.pumpAndSettle();
    expect(calls, contains('requestLocation'));
    expect(location, findsNothing);
    expect(battery, findsOneWidget);
  });

  testWidgets('a Xiaomi phone without Autostart is asked for it, others are not', (tester) async {
    final autostart = find.byKey(const ValueKey('capture-autostart'));
    await tester.pumpWidget(const MaterialApp(home: SmsCaptureScreen()));
    await tester.pumpAndSettle();
    expect(autostart, findsNothing);
    native['autostartOff'] = true;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    await tester.ensureVisible(autostart);
    await tester.tap(autostart);
    expect(calls, contains('openAutostart'));
  });

  testWidgets('opens the battery question, and drops the row when back with it allowed', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: SmsCaptureScreen()));
    await tester.pumpAndSettle();
    await tester.ensureVisible(battery);
    await tester.tap(battery);
    expect(calls, contains('requestBattery'));
    native['batteryUnrestricted'] = true;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(battery, findsNothing);
  });
}
