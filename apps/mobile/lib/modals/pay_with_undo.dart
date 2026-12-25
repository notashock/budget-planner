import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/transaction.dart';
import '../providers/budget_provider.dart';
import '../services/outbox.dart' show WriteResult;
import '../widgets/haptics.dart';
import 'mark_paid_modal.dart';

/// Plans that open the details instead of being paid in one tap: income (a
/// salary can start a new cycle) and payments into another account. Neither
/// can be undone in one step. As web's needsPayDetails.
bool needsPayDetails(Transaction? tx) => tx != null && (tx.isIncome || tx.destinationAccountId != null);

Transaction? _find(BudgetProvider budget, String id) {
  for (final t in budget.transactionModels) {
    if (t.id == id) return t;
  }
  return null;
}

/// One tap or swipe pays a plan on every screen. The payment is sent (or kept
/// on the phone when offline) at once, so closing the app can't lose it; the
/// message has Undo, which takes it back, and Details, which asks what was really
/// paid, when and from where, and whether the rest is still owed.
Future<void> payWithUndo(
  BuildContext context, {
  required String id,
  required String name,
  required int amount,
  required String date,
  String? accountId,
}) async {
  final budget = context.read<BudgetProvider>();
  final messenger = ScaffoldMessenger.of(context);
  final plan = _find(budget, id);
  if (plan != null && needsPayDetails(plan)) {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => MarkPaidModal(transaction: plan),
    );
    return;
  }
  if (budget.isPaymentPending(id)) return; // a second tap on the same bill

  void say(String text) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(text)));

  final payment = budget.payTransaction(id, accountId: accountId, amount: amount, date: date);

  Future<void> undo() async {
    try {
      await payment;
    } catch (_) {
      return; // refused: already reported, nothing to take back
    }
    try {
      await budget.undoPayment(id, accountId: plan?.accountId);
    } catch (e) {
      say('Couldn’t undo “$name”: $e');
    }
  }

  Future<void> details() async {
    try {
      if (await payment != WriteResult.saved) return;
    } catch (_) {
      return;
    }
    if (plan == null || !context.mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => MarkPaidModal(transaction: plan, undoFirst: () => budget.undoPayment(id, accountId: plan.accountId)),
    );
  }

  void offerUndo(String text, {bool withDetails = true}) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(
      duration: const Duration(seconds: 5),
      content: Row(children: [
        Expanded(child: Text(text)),
        if (withDetails)
          TextButton(
            onPressed: () {
              messenger.hideCurrentSnackBar();
              details();
            },
            style: TextButton.styleFrom(// The colour of Undo beside it: readable on the bar in both themes
                foregroundColor: Theme.of(messenger.context).snackBarTheme.actionTextColor),
            child: const Text('Details'),
          ),
      ]),
      action: SnackBarAction(label: 'Undo', onPressed: undo),
    ));

  Haptics.confirm();
  offerUndo('Marked “$name” paid');
  try {
    final kept = (await payment).keptNote('The payment');
    if (kept != null && budget.isPaymentPending(id)) offerUndo(kept, withDetails: false);
  } catch (e) {
    Haptics.reject();
    say('Couldn’t mark “$name” paid: $e');
  }
}
