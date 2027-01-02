import 'package:budget_mobile/main.dart';
import 'package:budget_mobile/modals/unified_entry_modal.dart';
import 'package:budget_mobile/providers/app_lock_provider.dart';
import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/providers/theme_provider.dart';
import 'package:budget_mobile/screens/plan_screen.dart';
import 'package:budget_mobile/screens/settings_screen.dart';
import 'package:budget_mobile/screens/transactions_screen.dart';
import 'package:budget_mobile/widgets/add_button.dart';
import 'package:budget_mobile/widgets/app_dock.dart';
import 'package:budget_mobile/widgets/month_menu.dart';
import 'package:budget_mobile/widgets/screen_header.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';

import 'helpers/fake_device_auth.dart';
import 'helpers/fixture_budget.dart';

/// Found on a real phone (Xiaomi, 393 dp wide, Phase 3 device check): the
/// header overflowed by 10 px and a new user had no way to create a month.
/// Widget tests ran at 800 dp, where neither shows.
void main() {
  Future<BudgetProvider> loaded(WidgetTester tester, {bool newUser = false}) async {
    late BudgetProvider budget;
    await tester.runAsync(() async {
      final fb = FixtureBudget()..monthMissing = newUser;
      budget = await fb.load(edit: newUser ? (f) => f['periods'] = <dynamic>[] : null);
    });
    return budget;
  }

  Future<void> pumpAt(WidgetTester tester, Widget child, BudgetProvider budget,
      {required double width, double textScale = 1.0}) async {
    tester.view.devicePixelRatio = 2.75;
    tester.view.physicalSize = Size(width * 2.75, 800 * 2.75);
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MultiProvider(
      providers: [
        ChangeNotifierProvider<BudgetProvider>.value(value: budget),
        ChangeNotifierProvider(create: (_) => ThemeProvider()),
        ChangeNotifierProvider(create: (_) => AuthProvider()),
        ChangeNotifierProvider(
          create: (_) => AppLockProvider(authenticator: FakeAuthenticator(), screenSecurity: FakeScreenSecurity()),
        ),
      ],
      child: MaterialApp(
        builder: (context, app) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(textScale)),
          child: app!,
        ),
        home: Scaffold(body: child),
      ),
    ));
    await tester.pump();
  }

  Widget shell() => Column(children: [
        const Expanded(child: ScreenHeader(title: 'Transactions', actions: [MonthMenu()], child: SizedBox.expand())),
        AddButton(visible: ValueNotifier(true)),
        AppDock(index: 0, onTab: (_) {}),
      ]);

  for (final (width, scale) in [(360.0, 1.0), (393.0, 1.0), (393.0, 1.3), (320.0, 1.0), (393.0, 2.0)]) {
    testWidgets('the header and dock fit ${width.toInt()} dp at ${scale}x text', (tester) async {
      final budget = await loaded(tester);
      await pumpAt(tester, shell(), budget, width: width, textScale: scale);
      expect(tester.takeException(), isNull, reason: 'no RenderFlex overflow');
      expect(find.byKey(const ValueKey('header-month')), findsOneWidget);
      for (final tab in ['Plan', 'Transactions', 'Detected', 'Wealth', 'Accounts']) {
        expect(find.byKey(ValueKey('dock-tab-$tab')), findsOneWidget);
      }
    });
  }

  testWidgets('the profile bubble beside the dock shows on Plan only, and opens Settings with salary, assistant, theme, app lock, server and sign-out', (tester) async {
    final budget = await loaded(tester);
    // Other tabs: the bubble is tucked away and can't be tapped
    await pumpAt(
      tester,
      Column(children: [const Expanded(child: SizedBox.expand()), AppDock(index: 3, onTab: (_) {})]),
      budget,
      width: 393,
    );
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('dock-you')).hitTestable(), findsNothing);

    await pumpAt(tester, shell(), budget, width: 393);
    await tester.pumpAndSettle();

    expect(tester.getSize(find.byKey(const ValueKey('dock-you'))).height, greaterThanOrEqualTo(48));
    await tester.tap(find.byKey(const ValueKey('dock-you')));
    await tester.pumpAndSettle();
    for (final label in ['Salary schedule', 'Assistant', 'Theme', 'App lock', 'Server settings', 'Sign out']) {
      await tester.scrollUntilVisible(find.text(label), 100, scrollable: find.byType(Scrollable).last);
      expect(find.text(label), findsOneWidget, reason: label);
    }
    expect(find.text('Wealth'), findsNothing, reason: 'Wealth is a tab of the dock');
  });

  group('the floating +', () {
    double opacity(WidgetTester tester) =>
        tester.widget<AnimatedOpacity>(find.byKey(const ValueKey('add-button-fade'))).opacity;
    final add = find.byKey(const ValueKey('today-bar'));

    testWidgets('sits right above the profile bubble', (tester) async {
      await pumpAt(tester, const AppShell(), await loaded(tester), width: 393);
      await tester.pumpAndSettle();
      final button = tester.getRect(add), bubble = tester.getRect(find.byKey(const ValueKey('dock-you')));
      expect(button.center.dx, moreOrLessEquals(bubble.center.dx, epsilon: 1));
      expect(button.bottom, lessThan(tester.getRect(find.byType(AppDock)).top));
      expect(bubble.top - button.bottom, lessThan(32));
    });

    testWidgets('tucks away while scrolling down, comes back on scrolling up or changing tab', (tester) async {
      await pumpAt(tester, const AppShell(), await loaded(tester), width: 393);
      await tester.pumpAndSettle();
      expect(opacity(tester), 1);
      final plan = find.byType(PlanScreen);
      await tester.drag(plan, const Offset(0, -300));
      await tester.pumpAndSettle();
      expect(opacity(tester), 0);
      expect(add.hitTestable(), findsNothing);
      await tester.drag(plan, const Offset(0, 120));
      await tester.pumpAndSettle();
      expect(opacity(tester), 1);

      await tester.drag(plan, const Offset(0, -120));
      await tester.pumpAndSettle();
      expect(opacity(tester), 0);
      await tester.tap(find.byKey(const ValueKey('dock-tab-Wealth')));
      await tester.pumpAndSettle();
      expect(opacity(tester), 1);
    });
  });

  testWidgets('Back goes to Plan from any tab, and only leaves the app from there', (tester) async {
    await pumpAt(tester, const AppShell(), await loaded(tester), width: 393);
    bool leaves() => tester.widget<PopScope>(find.byWidgetPredicate((w) => w is PopScope)).canPop;
    int shown() => tester.widget<AppDock>(find.byType(AppDock)).index;
    expect(leaves(), isTrue);
    for (final tab in ['Transactions', 'Accounts']) {
      await tester.tap(find.byKey(ValueKey('dock-tab-$tab')));
      await tester.pumpAndSettle();
      expect(shown(), isNot(0));
      expect(leaves(), isFalse);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();
      expect(shown(), 0);
      expect(leaves(), isTrue);
    }
  });

  // The Detected inbox opens as a tab or, from a notification, as a page: both
  // carry the Transactions header, and the page only adds a back arrow.
  for (final width in [320.0, 360.0, 393.0]) {
    testWidgets('a page over a tab has the same header as the tabs at ${width.toInt()} dp', (tester) async {
      final budget = await loaded(tester);
      Future<(double, TextStyle, bool)> header(Widget screen) async {
        await pumpAt(tester, screen, budget, width: width);
        await tester.pumpAndSettle();
        final title = find.text('Detected transactions');
        return (
          tester.getCenter(title).dy,
          tester.widget<Text>(title).style!,
          tester.renderObject<RenderParagraph>(title).didExceedMaxLines,
        );
      }

      final (tabY, tabStyle, tabCut) =
          await header(const ScreenHeader(title: 'Detected transactions', child: SizedBox.expand()));
      expect(find.byKey(const ValueKey('page-back')), findsNothing);
      final (withMenuY, _, _) = await header(
          const ScreenHeader(title: 'Detected transactions', actions: [SizedBox(width: 48, height: 48)], child: SizedBox.expand()));
      expect(tabY, withMenuY, reason: 'on the same line as the Transactions title, which has a menu beside it');
      final (pageY, pageStyle, pageCut) =
          await header(const SubPage(title: 'Detected transactions', child: SizedBox.expand()));
      expect(find.byKey(const ValueKey('page-back')), findsOneWidget);
      expect(pageY, tabY);
      expect(pageStyle, tabStyle);
      expect([tabCut, pageCut], [false, false], reason: 'the whole title fits');
    });
  }

  for (final (width, scale) in [(320.0, 1.0), (393.0, 2.0)]) {
    testWidgets('Settings fits ${width.toInt()} dp at ${scale}x text, with 48 dp targets', (tester) async {
      final handle = tester.ensureSemantics();
      final budget = await loaded(tester);
      await pumpAt(tester, const SettingsScreen(), budget, width: width, textScale: scale);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await tester.scrollUntilVisible(find.text('Sign out'), 200, scrollable: find.byType(Scrollable).last);
      expect(tester.takeException(), isNull);
      handle.dispose();
    });
  }

  testWidgets('screen readers can activate the Today bar and every tab', (tester) async {
    final handle = tester.ensureSemantics();
    final budget = await loaded(tester);
    await pumpAt(tester, shell(), budget, width: 393);
    for (final label in ['Quick Add Entry', 'Plan', 'Transactions', 'Detected', 'Wealth', 'Accounts']) {
      final within = label == 'Quick Add Entry' ? find.byType(AddButton) : find.byType(AppDock);
      final node = tester.getSemantics(find.descendant(of: within, matching: find.bySemanticsLabel(label)));
      expect(node.getSemanticsData().hasAction(SemanticsAction.tap), isTrue, reason: label);
    }
    handle.dispose();
  });

  // Found on the phone: the last transactions sat behind the floating dock. The
  // shell read the padding above its Scaffold, so lists cleared only the system
  // inset, never the dock's height.
  testWidgets('tab lists are padded clear of the floating dock', (tester) async {
    final budget = await loaded(tester);
    await pumpAt(tester, const AppShell(), budget, width: 393);
    await tester.pumpAndSettle();
    final dock = tester.getSize(find.byType(AppDock)).height;
    expect(dock, greaterThan(56)); // the slim one-row dock plus its bottom margin
    final screen = tester.element(find.byType(TransactionsScreen, skipOffstage: false));
    expect(MediaQuery.paddingOf(screen).bottom, greaterThanOrEqualTo(dock));
  });

  testWidgets('the Today bar opens the entry sheet on Spend', (tester) async {
    final budget = await loaded(tester);
    await pumpAt(tester, shell(), budget, width: 393);
    await tester.tap(find.byKey(const ValueKey('today-bar')));
    await tester.pumpAndSettle();
    final sheet = tester.widget<UnifiedEntryModal>(find.byType(UnifiedEntryModal));
    expect(sheet.initialType, EntryType.transaction);
  });

  testWidgets('the title sits on the left of the header row, beside its buttons, and stays put on scroll', (tester) async {
    final budget = await loaded(tester);
    await pumpAt(
        tester,
        ScreenHeader(
          title: 'Wealth',
          actions: [IconButton(key: const ValueKey('header-action'), onPressed: () {}, icon: const Icon(Icons.add))],
          child: ListView(children: [for (var i = 0; i < 60; i++) ListTile(title: Text('row $i'))]),
        ),
        budget,
        width: 393);
    final title = tester.getRect(find.text('Wealth'));
    final action = tester.getRect(find.byKey(const ValueKey('header-action')));
    expect(find.text('Wealth'), findsOneWidget);
    expect(title.left, lessThan(40), reason: 'title at the left edge');
    expect(title.right, lessThanOrEqualTo(action.left), reason: 'title left of the buttons');
    expect((title.center.dy - action.center.dy).abs(), lessThan(4), reason: 'one row');
    await tester.drag(find.text('row 3'), const Offset(0, -400));
    await tester.pumpAndSettle();
    expect(tester.getRect(find.text('Wealth')).top, title.top, reason: 'pinned');
  });

  testWidgets('months are never created by hand (same as web)', (tester) async {
    final budget = await loaded(tester, newUser: true);
    await pumpAt(tester, const PlanScreen(), budget, width: 393);
    expect(budget.monthMissing, isTrue);
    expect(find.textContaining('Create'), findsNothing);

    await pumpAt(tester, shell(), budget, width: 393);
    await tester.tap(find.byKey(const ValueKey('header-month')));
    await tester.pumpAndSettle();
    expect(find.text('Create Month'), findsNothing);
    expect(find.text('Rollover Month'), findsNothing, reason: 'web has no rollover item');
    expect(find.text('Set up a monthly salary'), findsOneWidget, reason: 'there is no month to go on from');
  });

  testWidgets('the month menu lists the current cycle as web does, without rollover', (tester) async {
    // The fixture month is Nov 2026; keep its cycle open whatever today's date is
    late BudgetProvider budget;
    await tester.runAsync(() async {
      budget = await FixtureBudget().load(edit: (f) => ((f['periods'] as List).first as Map)['endDate'] = '2099-12-31');
    });
    await pumpAt(tester, shell(), budget, width: 393);
    await tester.tap(find.byKey(const ValueKey('header-month')));
    await tester.pumpAndSettle();
    expect(find.text('Active planning cycle'), findsOneWidget);
    expect(find.text('Current'), findsOneWidget);
    expect(find.byKey(const ValueKey('header-start-month')), findsNothing);
    expect(find.text('Rollover Month'), findsNothing);
  });
}
