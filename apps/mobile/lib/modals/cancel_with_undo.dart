import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../models/transaction.dart';
import '../providers/budget_provider.dart';
import '../theme/app_palette.dart';
import '../widgets/haptics.dart';

/// Plans with a one-tap cancel in their row. The planned salary is not one of
/// them: a slip of the finger there would empty the forecast.
bool canCancelInOneTap(Transaction t) => t.isPlanned && t.origin != TxOrigin.salary;

/// One tap cancels a plan on every screen, with Undo in the message. A plan
/// that pays for a goal first asks what happens to the goal. True once cancelled.
Future<bool> cancelWithUndo(BuildContext context, Transaction tx) async {
  final budget = context.read<BudgetProvider>();
  final messenger = ScaffoldMessenger.of(context);
  final name = tx.name.isEmpty ? 'the plan' : tx.name;
  String? goalAction;
  if (tx.isFromGoal) {
    goalAction = await _askAboutGoal(context, tx);
    if (goalAction == null) return false;
  }

  void say(String text, {SnackBarAction? action}) => messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(duration: const Duration(seconds: 5), content: Text(text), action: action));

  Future<void> undo() async {
    try {
      await budget.undoCancel(tx.id);
    } catch (e) {
      say('Couldn’t undo “$name”: $e');
    }
  }

  try {
    await budget.cancelTransaction(tx.id, goalAction: goalAction);
  } catch (e) {
    Haptics.reject();
    say('Couldn’t cancel “$name”: $e');
    return false;
  }
  Haptics.confirm();
  say('Cancelled “$name”', action: SnackBarAction(label: 'Undo', onPressed: undo));
  return true;
}

/// Keep the goal or drop it; null when dismissed. The server reads these two
/// values (BudgetExecution.cancelTransaction).
Future<String?> _askAboutGoal(BuildContext context, Transaction tx) => showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel this planned goal?'),
        content: Text.rich(TextSpan(children: [
          const TextSpan(text: 'This planned transaction is linked to your goal '),
          TextSpan(text: tx.name, style: const TextStyle(fontWeight: FontWeight.bold)),
          const TextSpan(text: '. What should happen to the goal?'),
        ])),
        actions: [
          FilledButton(
            key: const ValueKey('goal-cancel-return'),
            onPressed: () => Navigator.pop(ctx, 'return_to_logged'),
            child: const Text('Keep the goal, plan it later', textAlign: TextAlign.center),
          ),
          TextButton(
            key: const ValueKey('goal-cancel-drop'),
            onPressed: () => Navigator.pop(ctx, 'dropped'),
            child: Text('Drop the goal', style: TextStyle(color: context.palette.badInk)),
          ),
        ],
      ),
    );
