import 'package:dynamic_color/dynamic_color.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import 'providers/theme_provider.dart';
import 'providers/auth_provider.dart';
import 'providers/budget_provider.dart';
import 'providers/app_lock_provider.dart';
import 'providers/notification_provider.dart';
import 'providers/update_provider.dart';
import 'providers/user_scope.dart';
import 'services/capture_hooks.dart';
import 'theme/app_theme.dart';
import 'theme/app_typography.dart';
import 'screens/auth_screen.dart';
import 'screens/onboarding_screen.dart';
import 'screens/plan_screen.dart';
import 'screens/transactions_screen.dart';
import 'screens/detections_screen.dart';
import 'screens/accounts_screen.dart';
import 'screens/goals_screen.dart';
import 'widgets/add_button.dart';
import 'widgets/app_dock.dart';
import 'widgets/month_menu.dart';
import 'widgets/screen_header.dart';
import 'widgets/load_error_banner.dart';
import 'widgets/sync_strip.dart';
import 'widgets/app_lock_gate.dart';
import 'widgets/motion.dart';
import 'widgets/press_tick.dart';
import 'widgets/tab_states.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // Touches arrive at another rate than the screen draws, which makes a list
  // jitter under the finger: read the finger's place at each frame instead. 20 ms
  // back is enough for phones that report touches 120 times a second.
  if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
    GestureBinding.instance
      ..resamplingEnabled = true
      ..samplingOffset = const Duration(milliseconds: -20);
  }
  // Draw behind the status and navigation bars (upgrade plan 3.2); SafeArea
  // and the bottom bar keep content clear of them.
  SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  // Portrait only (the manifest and Info.plist say the same)
  final orientation = SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  AppTypography.useBundledFonts();

  // All three read only local storage (the session is confirmed with the
  // server after the first frame, see AuthProvider.init), so they run side by
  // side. App lock still finishes before the first frame, so a locked app
  // never shows its contents.
  final themeProvider = ThemeProvider();
  final authProvider = AuthProvider();
  final appLock = AppLockProvider();
  final updates = UpdateProvider();
  final notifications = NotificationProvider();
  // One user's data never stays on screen for the next (user_scope.dart).
  // Bound before the saved login is checked, so a rejected one is noticed too.
  final budgetProvider = BudgetProvider();
  bindUserScope(authProvider, budgetProvider);
  await Future.wait([
    orientation,
    themeProvider.init(),
    authProvider.init(),
    appLock.init(),
    updates.init(),
    notifications.init(),
  ]);

  // Morning summary and bill reminders follow each new plan load.
  notifications.attach(budgetProvider);

  runApp(
    MultiProvider(
      providers: [
        ChangeNotifierProvider.value(value: themeProvider),
        ChangeNotifierProvider.value(value: authProvider),
        ChangeNotifierProvider.value(value: appLock),
        ChangeNotifierProvider.value(value: updates),
        ChangeNotifierProvider.value(value: notifications),
        ChangeNotifierProvider.value(value: budgetProvider),
      ],
      child: const BudgetMobileApp(),
    ),
  );
}

class BudgetMobileApp extends StatefulWidget {
  const BudgetMobileApp({super.key});

  @override
  State<BudgetMobileApp> createState() => _BudgetMobileAppState();
}

class _BudgetMobileAppState extends State<BudgetMobileApp>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    context.read<AppLockProvider>().handleLifecycle(state);
    if (state == AppLifecycleState.resumed) context.read<UpdateProvider?>()?.autoCheck();
  }

  @override
  Widget build(BuildContext context) {
    final themeProvider = context.watch<ThemeProvider>();
    final authProvider = context.watch<AuthProvider>();
    final accent = themeProvider.accent;

    // The accent picked in Settings, or the phone's own colours where it has
    // them (Android 12+): only the accent changes, never the money colours.
    return DynamicColorBuilder(
      builder: (lightDynamic, darkDynamic) => MaterialApp(
        title: 'Budget Planner',
        debugShowCheckedModeBanner: false,
        navigatorObservers: [_DropFocusOnPop()],
        theme: AppTheme.build(
          Brightness.light,
          accent: accent.color(Brightness.light, device: lightDynamic?.primary),
          onAccent: accent.onColor(Brightness.light),
          darkAccent: accent.color(Brightness.dark, device: darkDynamic?.primary),
        ),
        darkTheme: AppTheme.build(
          Brightness.dark,
          accent: accent.color(Brightness.dark, device: darkDynamic?.primary),
          onAccent: accent.onColor(Brightness.dark),
        ),
        themeMode: themeProvider.themeMode,
        // App lock sits above the navigator, so it also covers open sheets and
        // dialogs. The app underneath stays mounted (state kept) but offstage:
        // not painted and not read by screen readers.
        builder: (context, child) => AnnotatedRegion<SystemUiOverlayStyle>(
          // Transparent bars over the app's own background, icons readable
          // in either theme.
          value: _systemBars(Theme.of(context).brightness),
          child: AppLockGate(
            signedIn: authProvider.isAuthenticated,
            child: PressTick(child: child ?? const SizedBox.shrink()),
          ),
        ),
        // Signing out shows it too; signing in must not, or the form starts over.
        home: authProvider.isStarting || (authProvider.isAuthenticated && authProvider.isLoading)
            ? const Scaffold(body: SafeArea(child: TabSkeleton()))
            : (authProvider.isAuthenticated
                  ? const AppShell()
                  : const AuthScreen()),
      ),
    );
  }
}

class AppShell extends StatefulWidget {
  const AppShell({super.key});

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> with WidgetsBindingObserver {
  int _currentIndex = 0;

  /// The floating +: away while the user scrolls down a screen.
  final _addVisible = ValueNotifier(true);

  // Every tab: the large-title header (Apple-style plan §3) over the shared
  // loading / failed-load / pull-to-refresh states (upgrade plan 3.5). The
  // assistant moved to Settings.
  // Shared by the Transactions header's ⋯ filter menu and the screen (web's header menu).
  static final _txFilters = TxFilters();

  static final List<Widget> _screens = [
    const ScreenHeader(title: 'Plan', actions: [MonthMenu()], child: TabStates(child: PlanScreen())),
    ScreenHeader(
      title: 'Transactions',
      actions: [TxFilterMenu(filters: _txFilters)],
      child: TabStates(child: TransactionsScreen(filters: _txFilters)),
    ),
    // Bank SMS the user hasn't answered yet
    const ScreenHeader(title: 'Detected transactions', child: DetectionsScreen(embedded: true)),
    const ScreenHeader(
      title: 'Wealth',
      actions: [GoalsHeaderActions()],
      child: TabStates(child: GoalsScreen()),
    ),
    const ScreenHeader(
      title: 'Accounts',
      actions: [AccountsAddMenu()],
      child: TabStates(child: AccountsScreen()),
    ),
  ];

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<BudgetProvider>().loadInitialData();
      // Auto update (off unless turned on in Settings > App updates).
      context.read<UpdateProvider?>()?.autoCheck();
      // Bank SMS capture: open a tapped prompt's inbox, keep the phone's capture current.
      onShellOpened(context, firstOpen: true);
    });
    WidgetsBinding.instance.addObserver(this);
    tabRequest.addListener(_showRequestedTab);
  }

  void _showRequestedTab() {
    final i = AppDock.tabs.indexWhere((t) => t.$2 == tabRequest.value);
    tabRequest.value = null;
    if (i >= 0) _showTab(i);
  }

  void _showTab(int i) {
    // Tabs stay alive: the Detected list reloads each time it is opened
    if (i == _detectedTab) DetectionsScreen.reopened.value++;
    _addVisible.value = true;
    setState(() => _currentIndex = i);
  }

  @override
  void dispose() {
    tabRequest.removeListener(_showRequestedTab);
    WidgetsBinding.instance.removeObserver(this);
    _addVisible.dispose();
    super.dispose();
  }

  // A capture notification tapped while the app was in the background.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    onShellOpened(context);
    if (_currentIndex == _detectedTab) DetectionsScreen.reopened.value++;
  }

  /// The Detected tab's place in [_screens].
  static const _detectedTab = 2;

  @override
  Widget build(BuildContext context) {
    // No bank account or wallet yet: first-run setup, as web.
    if (context.select<BudgetProvider, bool>((b) => b.needsSetup)) return const OnboardingScreen();

    // A 401 on any load means the token is no longer valid: back to sign-in.
    final sessionExpired = context.select<BudgetProvider, bool>(
      (b) => b.loadError?.isSessionExpired ?? false,
    );
    if (sessionExpired) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) context.read<AuthProvider>().sessionExpired();
      });
    }

    // The dock floats over the content (extendBody), so lists scroll under
    // its blur; Scaffold passes its height to them as bottom padding.
    // One blur of the page for the header and the dock, not one each.
    // Back on any tab goes to Plan; only Plan's own Back leaves the app. Sheets
    // and pages over a tab are routes of their own and close first.
    return PopScope(canPop: _currentIndex == 0, onPopInvokedWithResult: (didPop, _) => didPop ? null : _showTab(0), child: BackdropGroup(child: Scaffold(
      extendBody: true,
      body: Column(
        children: [
          SafeArea(
            bottom: false,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: const [
                LoadErrorBanner(),
                SyncStrip(),
              ],
            ),
          ),
          Expanded(
            // Builder: the padding must be read below the Scaffold, where it
            // includes the dock's height; the outer context has only the system inset.
            child: Builder(
              builder: (context) => MediaQuery.removePadding(
                context: context,
                removeTop: true,
                child: AddButtonScroll(
                  visible: _addVisible,
                  child: TabPour(index: _currentIndex, children: _screens),
                ),
              ),
            ),
          ),
        ],
      ),
      // Scaffold keeps it above the dock, lined up with the profile bubble's
      // edge, and lifts snack bars over it.
      floatingActionButton: AddButton(visible: _addVisible),
      bottomNavigationBar: AppDock(
        index: _currentIndex,
        onTab: _showTab,
      ),
    )));
  }
}

SystemUiOverlayStyle _systemBars(Brightness brightness) {
  final dark = brightness == Brightness.dark;
  return SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    systemNavigationBarColor: Colors.transparent,
    systemNavigationBarContrastEnforced: false,
    statusBarIconBrightness: dark ? Brightness.light : Brightness.dark,
    statusBarBrightness: brightness, // iOS
    systemNavigationBarIconBrightness: dark ? Brightness.light : Brightness.dark,
  );
}

/// A sheet saved with the keyboard up left its field's focus behind, so the
/// keyboard came back over the screen below; closing any route drops it.
class _DropFocusOnPop extends NavigatorObserver {
  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) => FocusManager.instance.primaryFocus?.unfocus();
}
