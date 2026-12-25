import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../models/transaction.dart';
import '../theme/app_form.dart';
import '../theme/app_colors.dart';
import '../theme/app_palette.dart';
import '../widgets/floor_breach_notice.dart';
import '../widgets/app_date_picker.dart';
import '../widgets/account_selector.dart';
import '../widgets/haptics.dart';

class MarkPaidModal extends StatefulWidget {
  final Transaction transaction;

  /// Opened on a bill one tap already paid in full: takes that payment back
  /// first, once, so the one confirmed here replaces it.
  final Future<void> Function()? undoFirst;

  const MarkPaidModal({
    super.key,
    required this.transaction,
    this.undoFirst,
  });

  @override
  State<MarkPaidModal> createState() => _MarkPaidModalState();
}

class _MarkPaidModalState extends State<MarkPaidModal> {
  final _amountCtrl = TextEditingController();
  late DateTime _selectedDate;
  String _accountType = 'bank';
  String? _selectedAccountId;
  bool _submitting = false;
  bool _undone = false;

  /// Paid less than planned: keep the rest as a planned bill, or let it go.
  bool _keepRest = false;

  /// Shown in the sheet: a snackbar would be drawn on the page under it.
  String? _error;

  @override
  void initState() {
    super.initState();
    final tx = widget.transaction;
    _amountCtrl.text = (tx.displayAmount / 100).toStringAsFixed(2);
    _amountCtrl.addListener(() => setState(() {}));
    _selectedDate = DateTime.now();

    final budget = Provider.of<BudgetProvider>(context, listen: false);
    final from = defaultPayFrom(budget, tx);
    if (from != null) {
      _accountType = from.type;
      _selectedAccountId = from.id;
    }
  }

  @override
  void dispose() {
    _amountCtrl.dispose();
    super.dispose();
  }

  /// Paid less than planned: what is left of the plan, else 0.
  int get _rest {
    final paid = ((double.tryParse(_amountCtrl.text.trim()) ?? 0) * 100).round();
    final rest = widget.transaction.displayAmount - paid;
    return paid > 0 && rest > 0 ? rest : 0;
  }

  /// The rest as a planned bill, as web's SettleForm sends it.
  Map<String, dynamic>? _remainder(String paidOn) {
    final tx = widget.transaction;
    if (_rest == 0 || !_keepRest || !_canChooseRest) return null;
    return {
      'amount': _rest,
      'name': '${tx.name.isEmpty ? 'Bill' : tx.name} (remainder)',
      if (tx.category.isNotEmpty) 'category': tx.category,
      'date': tx.dueDate.compareTo(paidOn) > 0 ? tx.dueDate : paidOn,
      'accountId': ?_selectedAccountId,
    };
  }

  /// A payment into another account (a card bill) always keeps its rest planned,
  /// and income that came in short is not owed by the user.
  bool get _canChooseRest => !widget.transaction.isIncome && widget.transaction.destinationAccountId == null;

  String _formatDateYmd(DateTime d) {
    String pad(int n) => n.toString().padLeft(2, '0');
    return '${d.year}-${pad(d.month)}-${pad(d.day)}';
  }

  Future<void> _submit() async {
    final double? parsed = double.tryParse(_amountCtrl.text.trim());
    if (parsed == null || parsed <= 0) {
      setState(() => _error = 'Enter an amount above zero.');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    final budget = context.read<BudgetProvider>();
    final txId = widget.transaction.id;
    final amountInCents = (parsed * 100).round();
    final dateStr = _formatDateYmd(_selectedDate);

    try {
      if (widget.undoFirst != null && !_undone) {
        await widget.undoFirst!();
        _undone = true;
      }
      final result = await budget.payTransaction(
        txId,
        accountId: _selectedAccountId,
        amount: amountInCents,
        date: dateStr,
        remainder: _remainder(dateStr),
      );
      if (mounted) {
        Haptics.confirm();
        Navigator.of(context).pop(true);
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(result.keptNote('The payment') ?? 'Transaction successfully marked as paid'),
        ));
      }
    } catch (e) {
      if (mounted) {
        Haptics.reject();
        setState(() {
          _submitting = false;
          _error = 'Couldn\u2019t mark this paid: $e';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final tx = widget.transaction;
    final name = tx.name.isEmpty ? 'Planned Transaction' : tx.name;
    final currency = budget.monthInfo?.currencySymbol ?? kDefaultCurrencySymbol;
    final plannedRaw = tx.displayAmount;

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        padding: AppForm.sheetPadding,
        decoration: BoxDecoration(
          color: isDark ? AppColors.darkSurface : AppColors.lightSurface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Header
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Mark as paid',
                          style: TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                            color: isDark ? AppColors.darkText : AppColors.lightText,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          name,
                          style: TextStyle(
                            fontSize: 13,
                            color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                          ),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ],
                    ),
                  ),
                  IconButton(
                    icon: Icon(Icons.close, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
                    onPressed: () => Navigator.pop(context),
                  ),
                ],
              ),
              const SizedBox(height: 16),

              // Planned Reference Pill
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Planned',
                      style: TextStyle(
                        fontSize: 12,
                        color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                      ),
                    ),
                    Text(
                      formatCurrency(plannedRaw, symbol: currency),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: isDark ? AppColors.darkText : AppColors.lightText,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Actual Amount Input
              Text(
                'Amount paid',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                ),
              ),
              const SizedBox(height: 6),
              TextField(
                controller: _amountCtrl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                autofocus: false,
                autofillHints: const <String>[],
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                  color: isDark ? AppColors.darkText : AppColors.lightText,
                ),
                decoration: InputDecoration(
                  prefixText: '$currency ',
                  hintText: '0.00',
                  filled: true,
                  fillColor: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                    borderSide: BorderSide(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                    borderSide: BorderSide(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(8),
                    borderSide: BorderSide(color: context.palette.accent, width: 1.5),
                  ),
                  contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                ),
              ),
              if (_rest > 0 && !tx.isIncome) ...[
                const SizedBox(height: 12),
                if (_canChooseRest)
                  _RestChoice(
                    rest: formatCurrency(_rest, symbol: currency),
                    keep: _keepRest,
                    onChanged: (keep) => setState(() => _keepRest = keep),
                  )
                else
                  Text(
                    '${formatCurrency(_rest, symbol: currency)} less than planned. The rest stays planned.',
                    style: TextStyle(fontSize: 13, color: context.palette.textMuted),
                  ),
              ],
              const SizedBox(height: 16),

              // Payment Date Picker
              AppDatePickerField(
                label: 'Paid on',
                selectedDate: _selectedDate,
                onDateSelected: (newDate) => setState(() => _selectedDate = newDate),
              ),
              const SizedBox(height: 16),

              // Disbursement Account Selector
              AccountSelector(
                label: 'Paid From Account',
                accountType: _accountType,
                selectedAccountId: _selectedAccountId,
                bankAccounts: budget.bankAccountModels,
                wallets: budget.walletModels,
                creditCards: budget.cardAccountModels,
                onChanged: (newType, newId) {
                  setState(() {
                    _accountType = newType;
                    _selectedAccountId = newId;
                  });
                },
              ),
              FloorBreachNotice(amountController: _amountCtrl, accountId: _selectedAccountId),
              const SizedBox(height: 24),
              if (_error != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(_error!, key: const ValueKey('mark-paid-error'), style: TextStyle(fontSize: 13, color: context.palette.badInk)),
                  ),
                ),

              // Confirm Button
              ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: context.palette.goodInk,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  elevation: 0,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                icon: _submitting
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.check_circle_outline, size: 18),
                label: Text(
                  _submitting ? 'Recording Payment...' : 'Confirm Payment',
                  style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
                ),
                onPressed: _submitting ? null : _submit,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Web's "What about the rest?" for a bill paid with less than planned.
class _RestChoice extends StatelessWidget {
  const _RestChoice({required this.rest, required this.keep, required this.onChanged});

  final String rest;
  final bool keep;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('$rest less than planned. What about the rest?',
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: p.textSecondary)),
      RadioGroup<bool>(
        groupValue: keep,
        onChanged: (v) => onChanged(v ?? false),
        child: Column(children: [
          RadioListTile<bool>(
            key: const ValueKey('rest-release'),
            contentPadding: EdgeInsets.zero,
            value: false,
            title: Text('Done, release $rest'),
            subtitle: const Text('The bill is paid; the rest goes back to your spending money.'),
          ),
          RadioListTile<bool>(
            key: const ValueKey('rest-keep'),
            contentPadding: EdgeInsets.zero,
            value: true,
            title: Text('Still owed, keep $rest pending'),
            subtitle: const Text('Adds a planned bill for the rest.'),
          ),
        ]),
      ),
    ]);
  }
}

/// Where a planned transaction is paid from unless the user picks otherwise:
/// the account it was planned on (a card too; it used to fall back to the
/// first bank for a card, silently changing the account), else the first bank,
/// else the first wallet. Shared by this sheet and swipe-to-pay.
({String type, String id})? defaultPayFrom(BudgetProvider budget, Transaction tx) {
  final id = tx.accountId;
  if (budget.walletModels.any((w) => w.id == id)) return (type: 'wallet', id: id!);
  if (budget.bankAccountModels.any((b) => b.id == id)) return (type: 'bank', id: id!);
  if (budget.cardAccountModels.any((c) => c.id == id)) return (type: 'credit_card', id: id!);
  if (budget.bankAccountModels.isNotEmpty) return (type: 'bank', id: budget.bankAccountModels.first.id);
  if (budget.walletModels.isNotEmpty) return (type: 'wallet', id: budget.walletModels.first.id);
  return null;
}
