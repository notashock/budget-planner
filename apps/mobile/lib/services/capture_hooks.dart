import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/category_book.dart';
import '../engine/category_model.dart';
import '../providers/auth_provider.dart';
import '../providers/budget_provider.dart';
import '../screens/account_security_screen.dart';
import '../screens/detections_screen.dart';
import 'api_service.dart';
import 'capture_service.dart';
import 'category_learner.dart';
import 'entry_memory.dart';
import 'gmail_link.dart';

/// The categories the capture notification offers: the user's two most used
/// for the buttons, and every known one to read a typed reply.
Future<({List<String> quick, List<String> known})> captureCategories(BudgetProvider budget) async {
  final memory = await EntryMemory.load();
  CategoryLearner.refresh(budget.api); // ready for the next open; this one must not wait for it
  final ranked = CategoryBook.rank(
    uses: CategoryLearner.uses ?? [...CategoryBook.usesFrom(budget.transactionModels), ...memory.categoryUses()],
    defaults: defaultSpendCategories,
  );
  return (quick: ranked.top.take(2).toList(), known: [...ranked.top, ...ranked.rest]);
}

/// Called by the app shell when it opens and on every resume: opens the inbox
/// when a capture notification was tapped, and keeps the phone's capture in
/// step with this user (token, server, categories, catch-up scan).
Future<void> onShellOpened(BuildContext context, {bool firstOpen = false}) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  finishGmail().then((message) {
    if (message != null) messenger?.showSnackBar(SnackBar(content: Text(message)));
  });
  final auth = context.read<AuthProvider?>();
  if (auth != null) _finishConnectingGoogle(auth, messenger, Navigator.of(context));
  final capture = CaptureService.instance;
  if (!capture.isSupported) return;
  final target = await capture.takeLaunchTarget();
  if (!context.mounted) return;
  if (target == 'inbox') {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DetectionsScreen()));
  }
  if (!firstOpen) return;
  final userId = context.read<AuthProvider>().user?['id']?.toString();
  if (userId == null) return;
  final cats = await captureCategories(context.read<BudgetProvider>());
  await capture.syncOnOpen(userId: userId, quickCategories: cats.quick, knownCategories: cats.known);
}

/// Back from connecting Google (Settings): says how it went, or asks for the password.
Future<void> _finishConnectingGoogle(AuthProvider auth, ScaffoldMessengerState? messenger, NavigatorState navigator) async {
  void say(String text) => messenger?.showSnackBar(SnackBar(content: Text(text)));
  try {
    final connected = await auth.finishConnectingGoogle();
    if (connected == true) say('Google connected');
    if (connected == false && navigator.mounted) {
      await navigator.push<void>(MaterialPageRoute(builder: (_) => const AccountSecurityScreen(AccountChange.google)));
    }
  } on ApiException catch (e) {
    say(e.message);
  }
}
