import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../models/account.dart';
import '../theme/app_form.dart';
import '../theme/app_tokens.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/sheet_header.dart';
import '../widgets/floor_breach_notice.dart';
import '../widgets/app_date_picker.dart';
import '../widgets/choice_rail.dart';
import '../widgets/form_rows.dart';
import '../widgets/glass.dart';
import '../widgets/motion.dart';
import '../widgets/springs.dart';
import '../widgets/web_icons.dart';
import '../widgets/haptics.dart';

String _ymd(DateTime d) {
  String pad(int n) => n.toString().padLeft(2, '0');
  return '${d.year}-${pad(d.month)}-${pad(d.day)}';
}

/// The account type ('bank' | 'wallet') a card bill is paid from. The account
/// selector lists one type at a time, so the sheet must open on the right one.
String payFromAccountType(String? accountId, List<Account> bankAccounts, List<Account> wallets) {
  if (accountId != null && wallets.any((w) => w.id == accountId)) return 'wallet';
  if (accountId == null && bankAccounts.isEmpty && wallets.isNotEmpty) return 'wallet';
  return 'bank';
}

/// Default pay-from account: the primary bank, else the first bank, else the first wallet.
String? defaultPayFromAccountId(List<Account> bankAccounts, List<Account> wallets) {
  if (bankAccounts.isNotEmpty) {
    for (final b in bankAccounts) {
      if (b.isPrimary) return b.id;
    }
    return bankAccounts.first.id;
  }
  return wallets.isNotEmpty ? wallets.first.id : null;
}

/// Shared bottom-sheet frame, in the entry sheet's look: frosted glass with
/// no edge line, a grabber, Cancel and a centred title, and the form below. The form eases up into place as the sheet opens.
class AppSheet extends StatelessWidget {
  final String title;
  final List<Widget> children;

  /// 'Done' for a sheet that only shows or switches things.
  final String closeLabel;
  const AppSheet({super.key, required this.title, required this.children, this.closeLabel = 'Cancel'});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.92),
        child: Glass(
          radius: const BorderRadius.vertical(top: Radius.circular(32)),
          blur: 40,
          shadow: false,
          rim: false,
          child: SafeArea(
            top: false,
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(AppForm.sheetPadding.left, 8, AppForm.sheetPadding.right, AppForm.sheetPadding.bottom),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SheetGrabber(),
                  const SizedBox(height: 10),
                  SheetHeader(title: title, closeLabel: closeLabel),
                  const SizedBox(height: 8),
                  FadeSlideIn(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: children,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Bank accounts and wallets as one-tap chips (Ashok's rule for account
/// pickers in forms; like "Paid from" in the entry sheet).
Widget _accountRail(BuildContext context,
    {required String label, required String? value, required ValueChanged<String> onSelected}) {
  final budget = context.budgetView();
  final accounts = [...budget.bankAccountModels, ...budget.walletModels];
  if (accounts.isEmpty) {
    return Text('Add a bank account or wallet first.', style: TextStyle(fontSize: 12, color: context.palette.textMuted));
  }
  return ChoiceRail<String>(
    key: const ValueKey('card-pay-from'),
    label: label,
    value: value,
    options: [
      for (final a in accounts)
        RailOption(a.id, a.name.isEmpty ? 'Account' : a.name,
            key: ValueKey('pay-from-${a.id}'),
            icon: budget.walletModels.contains(a) ? Icons.account_balance_wallet_outlined : Icons.account_balance_outlined),
    ],
    onSelected: onSelected,
  );
}

Widget _primaryButton(BuildContext context, String label, VoidCallback? onPressed) {
  return SizedBox(
    width: double.infinity,
    child: ElevatedButton(
      style: ElevatedButton.styleFrom(
        backgroundColor: Theme.of(context).colorScheme.primary,
        foregroundColor: Theme.of(context).colorScheme.onPrimary,
        padding: const EdgeInsets.symmetric(vertical: 14),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
      ),
      onPressed: onPressed,
      child: Text(label),
    ),
  );
}

/// Add a credit card. The bill generation day and due day are the user's own.
class AddCardModal extends StatefulWidget {
  /// Editing: the card to change. Null adds a new card.
  final CreditCardSummary? card;
  const AddCardModal({super.key, this.card});

  @override
  State<AddCardModal> createState() => _AddCardModalState();
}

class _AddCardModalState extends State<AddCardModal> {
  final _name = TextEditingController();
  final _limit = TextEditingController();
  final _owed = TextEditingController();
  final _billDay = TextEditingController();
  final _dueDay = TextEditingController();
  String? _payFrom;
  bool _saving = false;
  bool _confirmRemove = false;
  String? _error;
  int _originalOwed = 0;

  bool get _isEdit => widget.card != null;

  @override
  void initState() {
    super.initState();
    final budget = Provider.of<BudgetProvider>(context, listen: false);
    final banks = budget.bankAccountModels;
    final wallets = budget.walletModels;
    final card = widget.card?.account;
    if (card != null) {
      String major(int? n) => n == null || n == 0 ? '' : (n / 100).toStringAsFixed(n % 100 == 0 ? 0 : 2);
      _name.text = card.name;
      _limit.text = major(card.creditLimit);
      // A card's opening balance is minus what it owed when added.
      _originalOwed = (-card.openingBalance).clamp(0, 1 << 52).toInt();
      _owed.text = major(_originalOwed);
      _billDay.text = card.statementDay != null ? '${card.statementDay}' : '';
      _dueDay.text = card.dueDay != null ? '${card.dueDay}' : '';
      _payFrom = card.payFromAccountId ?? defaultPayFromAccountId(banks, wallets);
    } else {
      _payFrom = defaultPayFromAccountId(banks, wallets);
    }
  }

  Future<void> _remove() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await Provider.of<BudgetProvider>(context, listen: false).archiveCard(widget.card!.account.id);
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  void dispose() {
    for (final c in [_name, _limit, _owed, _billDay, _dueDay]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    final sd = int.tryParse(_billDay.text);
    final dd = int.tryParse(_dueDay.text);
    if (_name.text.trim().isEmpty) return setState(() => _error = 'Give the card a name.');
    if (sd == null || sd < 1 || sd > 31) return setState(() => _error = 'Bill generation day must be between 1 and 31.');
    if (dd == null || dd < 1 || dd > 31) return setState(() => _error = 'Due day must be between 1 and 31.');
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      final budget = Provider.of<BudgetProvider>(context, listen: false);
      final body = {
        'name': _name.text.trim(),
        'creditLimit': toMinorUnits(num.tryParse(_limit.text) ?? 0),
        'currentOutstanding': toMinorUnits(num.tryParse(_owed.text) ?? 0),
        'statementDay': sd,
        'dueDay': dd,
        'payFromAccountId': _payFrom,
      };
      if (_isEdit) {
        await budget.updateCard(widget.card!.account.id, body);
      } else {
        await budget.createCard(body);
      }
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final owedShift = _isEdit ? toMinorUnits(num.tryParse(_owed.text) ?? 0) - _originalOwed : 0;
    return AppSheet(title: _isEdit ? 'Edit card' : 'Add a credit card', children: [
      FormGroup(children: [
        FormRow(label: 'Name', child: RowInput(controller: _name, hint: 'e.g. HDFC Millennia', maxLength: 60, words: true)),
        FormRow(
          label: 'Credit limit ($moneySymbol)',
          labelWidth: 150,
          child: RowInput(
              controller: _limit, hint: '0', keyboardType: const TextInputType.numberWithOptions(decimal: true)),
        ),
        FormRow(
          label: _isEdit ? 'Owed when added ($moneySymbol)' : 'Owed now ($moneySymbol)',
          labelWidth: 190,
          child: RowInput(
            controller: _owed,
            hint: '0',
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
          ),
        ),
      ]),
      AnimatedSize(
        duration: AppMotion.of(context, AppTokens.durBase),
        curve: AppTokens.easeOut,
        child: owedShift == 0
            ? const SizedBox(width: double.infinity)
            : Padding(
                key: const ValueKey('card-owed-warning'),
                padding: const EdgeInsets.fromLTRB(16, 6, 16, 0),
                child: Text(
                  'Changing this shifts what the card owed on every day since it was added by ${owedShift > 0 ? '+' : '−'}${formatCurrency(owedShift.abs())}.',
                  style: TextStyle(fontSize: 12, color: context.palette.warnInk),
                ),
              ),
      ),
      const SizedBox(height: 16),
      FormGroup(
        footer: 'On the bill day the app adds up this card\'s spending into a bill for you to confirm. '
            'If the due day comes before the bill day, it is due the next month.',
        children: [
          FormRow(label: 'Bill day', child: RowInput(controller: _billDay, hint: '1–31', keyboardType: TextInputType.number, maxLength: 2)),
          FormRow(label: 'Due day', child: RowInput(controller: _dueDay, hint: '1–31', keyboardType: TextInputType.number, maxLength: 2)),
        ],
      ),
      const SizedBox(height: 16),
      _accountRail(context, label: 'Pay the bill from', value: _payFrom, onSelected: (id) => setState(() => _payFrom = id)),
      if (_error != null) ...[
        const SizedBox(height: 10),
        Text(_error!, style: TextStyle(color: context.palette.badInk, fontSize: 13)),
      ],
      if (_isEdit && _confirmRemove) ...[
        const SizedBox(height: 10),
          Row(key: const ValueKey('card-remove-confirm'), children: [
            Expanded(child: Text('Remove ${widget.card!.account.name.isEmpty ? 'this card' : widget.card!.account.name}? Its history is kept; it stops showing here.', style: const TextStyle(fontSize: 13))),
            TextButton(onPressed: () => setState(() => _confirmRemove = false), child: const Text('Keep')),
            TextButton(
              onPressed: _saving ? null : _remove,
              style: TextButton.styleFrom(foregroundColor: context.palette.badInk),
              child: const Text('Remove'),
            ),
          ]),
      ],
      const SizedBox(height: 16),
      ElevatedButton(
        key: const ValueKey('card-save'),
        onPressed: _saving ? null : _save,
        child: Text(_saving ? 'Saving…' : (_isEdit ? 'Save' : 'Add card')),
      ),
      if (_isEdit && !_confirmRemove)
        TextButton(
          onPressed: _saving ? null : () => setState(() => _confirmRemove = true),
          style: TextButton.styleFrom(foregroundColor: context.palette.badInk),
          child: const Text('Remove card'),
        ),
    ]);
  }
}

/// Confirm a generated bill, editing it to match the bank's statement.
class ConfirmBillModal extends StatefulWidget {
  final CreditCardSummary card;
  final CardStatement statement;
  const ConfirmBillModal({super.key, required this.card, required this.statement});

  @override
  State<ConfirmBillModal> createState() => _ConfirmBillModalState();
}

class _ConfirmBillModalState extends State<ConfirmBillModal> {
  late final TextEditingController _amount;
  final _minimum = TextEditingController();
  late DateTime _dueDate = DateTime.tryParse(widget.statement.dueDate) ?? DateTime.now();
  bool? _logChoice;
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    // Start from the bill as worked out (statements have no 'amount' field: the
    // old code read one and opened at 0, which would log the whole bill as credit).
    final amount = widget.statement.billAmount;
    _amount = TextEditingController(text: (amount / 100).toStringAsFixed(amount % 100 == 0 ? 0 : 2));
  }

  @override
  void dispose() {
    _amount.dispose();
    _minimum.dispose();
    super.dispose();
  }

  int get _diff => toMinorUnits(num.tryParse(_amount.text) ?? 0) - widget.statement.computedAmount;

  /// Less than the app's figure is usually spending the bank has not billed yet: it stays unbilled.
  bool get _logDiff => _logChoice ?? _diff > 0;

  /// [payNext] is "Confirm & pay": the sheet closes with 'pay' so the card list opens the pay sheet.
  Future<void> _save({bool payNext = false}) async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await Provider.of<BudgetProvider>(context, listen: false).confirmCardStatement(widget.statement.id, {
        'statementAmount': toMinorUnits(num.tryParse(_amount.text) ?? 0),
        'minimumDue': _minimum.text.trim().isEmpty ? null : toMinorUnits(num.tryParse(_minimum.text) ?? 0),
        'dueDate': _ymd(_dueDate),
        'logChargesDifference': _diff != 0 && _logDiff,
      });
      Haptics.confirm();
      navigator.pop(payNext ? 'pay' : true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final diff = _diff;
    final s = widget.statement;
    final p = context.palette;
    String money(int n) => formatCurrency(n, digits: MoneyDigits.auto);
    String day(String iso) => iso.isEmpty ? '—' : formatDisplayDate(iso, includeWeekday: false);
    Widget choice(bool value, String title, String sub) {
      final active = _logDiff == value;
      return InkWell(
        key: ValueKey('bill-diff-${value ? 'log' : 'keep'}'),
        borderRadius: BorderRadius.circular(8),
        onTap: () => setState(() => _logChoice = value),
        child: Container(
          width: double.infinity,
          margin: const EdgeInsets.only(top: 8),
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: active ? p.accent : p.border, width: active ? 1.5 : 1),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
            const SizedBox(height: 2),
            Text(sub, style: TextStyle(fontSize: 12, color: p.textSecondary)),
          ]),
        ),
      );
    }

    return AppSheet(title: 'Confirm ${widget.card.account.name} bill', children: [
      Text(
        'Bill for ${day(s.cycleStart)} to ${day(s.cycleEnd)}. The app worked out ${money(s.computedAmount)} from your card entries '
        '(${money(s.newSpend)} spent this cycle). Change it if your bank\'s statement says otherwise.',
        style: TextStyle(fontSize: 12, color: p.textSecondary),
      ),
      const SizedBox(height: 12),
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: TextField(
            key: const ValueKey('cb-amount'),
            controller: _amount,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() {}),
            decoration: InputDecoration(labelText: 'Bill amount ($moneySymbol)'),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: TextField(
            controller: _minimum,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: const InputDecoration(labelText: 'Minimum due (optional)'),
          ),
        ),
      ]),
      Padding(
        key: const ValueKey('bill-difference'),
        padding: const EdgeInsets.only(top: 6),
        child: Text(
          diff == 0
              ? 'Matches what the app worked out (${money(s.computedAmount)}).'
              : '${diff > 0 ? '+' : '−'}${money(diff.abs())} vs the app\'s ${money(s.computedAmount)} — ${diff > 0 ? 'fees or interest?' : 'cashback or a reversal?'}',
          style: TextStyle(fontSize: 12, color: p.textMuted),
        ),
      ),
      const SizedBox(height: 10),
      AppDatePickerField(label: 'Due date', selectedDate: _dueDate, onDateSelected: (d) => setState(() => _dueDate = d)),
      if (diff != 0) ...[
        choice(true, 'Log the ${money(diff.abs())} difference as card ${diff > 0 ? 'charges' : 'credit'}',
            '${diff > 0 ? 'Fees or interest' : 'Cashback or a reversal'}, so the card matches the bank.'),
        choice(false, 'Just update the bill', 'Card entries stay as they are.'),
      ],
      if (_error != null)
        Padding(
          padding: const EdgeInsets.only(top: 10),
          child: Text(_error!, style: TextStyle(color: p.badInk, fontSize: 13)),
        ),
      const SizedBox(height: 16),
      Wrap(alignment: WrapAlignment.end, spacing: 8, runSpacing: 8, children: [
        OutlinedButton(
          key: const ValueKey('confirm-and-pay'),
          onPressed: _saving ? null : () => _save(payNext: true),
          child: const Text('Confirm & pay'),
        ),
        ElevatedButton(
          key: const ValueKey('confirm-bill'),
          onPressed: _saving ? null : _save,
          child: Text(_saving ? 'Saving…' : 'Confirm bill'),
        ),
      ]),
    ]);
  }
}

/// Pay a bill: full, minimum or another amount, from a bank account or wallet.
class PayBillModal extends StatefulWidget {
  final CreditCardSummary card;
  final CardBill bill;
  const PayBillModal({super.key, required this.card, required this.bill});

  @override
  State<PayBillModal> createState() => _PayBillModalState();
}

class _PayBillModalState extends State<PayBillModal> {
  String _choice = 'full';
  final _custom = TextEditingController();
  String? _payFrom;
  DateTime _date = DateTime.now();
  bool _saving = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final budget = Provider.of<BudgetProvider>(context, listen: false);
    _payFrom = widget.card.account.payFromAccountId ??
        defaultPayFromAccountId(budget.bankAccountModels, budget.walletModels);
  }

  @override
  void dispose() {
    _custom.dispose();
    super.dispose();
  }

  int get _amount {
    final remaining = widget.bill.remaining;
    if (_choice == 'full') return remaining;
    if (_choice == 'minimum') return (widget.bill.minimumDue ?? 0).clamp(0, remaining);
    return toMinorUnits(num.tryParse(_custom.text) ?? 0);
  }

  Future<void> _save() async {
    if (_amount <= 0) return setState(() => _error = 'Enter an amount to pay.');
    final owed = math.max(widget.bill.remaining, widget.card.outstanding);
    if (_amount > owed) {
      return setState(() => _error = 'You owe ${formatCurrency(owed, digits: MoneyDigits.auto)} on this card.');
    }
    if (_payFrom == null) return setState(() => _error = 'Choose the account to pay from.');
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await Provider.of<BudgetProvider>(context, listen: false).payCardStatement(widget.bill.statementId, {
        'amount': _amount,
        'fromAccountId': _payFrom,
        'date': _ymd(_date),
      });
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette, bill = widget.bill, amount = _amount;
    final budget = context.budgetView();
    final minimum = (bill.minimumDue ?? 0).clamp(0, bill.remaining);
    final total = math.max(bill.amount, bill.remaining), paid = total - bill.remaining;
    final left = math.max(0, bill.remaining - amount);
    final payer = [...budget.bankAccountModels, ...budget.walletModels].where((a) => a.id == _payFrom).firstOrNull;
    final balance = payer == null ? null : budget.getAccountSimulation(payer.id)?.todaysBalance ?? payer.currentBalance;
    final after = balance == null ? null : balance - amount;

    String money(num v) => formatCurrency(v, digits: MoneyDigits.auto);
    TextStyle text(double size, Color color, [FontWeight weight = FontWeight.w400]) =>
        AppTypography.inter(fontSize: size, fontWeight: weight, color: color).copyWith(fontFeatures: const [FontFeature.tabularFigures()]);
    final big = text(34, p.text, FontWeight.w700).copyWith(letterSpacing: -0.7, height: 1.2);
    Widget line(Widget start, String end, {bool isLate = false}) => Row(children: [
          Expanded(child: start),
          const SizedBox(width: 12),
          Text(end, style: text(13, isLate ? p.badInk : p.textSecondary)),
        ]);

    Widget option(String key, String label, String value) {
      final isOn = _choice == key;
      return Expanded(
        child: Semantics(
          inMutuallyExclusiveGroup: true,
          checked: isOn,
          child: Material(
            color: isOn ? p.accent.withAlpha(24) : Colors.transparent,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: BorderSide(color: isOn ? p.accent : p.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              key: ValueKey('pay-$key'),
              onTap: () => setState(() {
                _choice = key;
                _error = null;
              }),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label, style: text(13, p.textSecondary)),
                  const SizedBox(height: 2),
                  FittedBox(fit: BoxFit.scaleDown, child: Text(value, style: text(14, p.text, FontWeight.w600))),
                ]),
              ),
            ),
          ),
        ),
      );
    }

    return AppSheet(title: 'Pay bill', children: [
      Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(16)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          line(
            Row(children: [
              WebIcon(WebIcons.creditCard, size: 14, color: p.text),
              const SizedBox(width: 6),
              Flexible(
                child: Text(widget.card.account.name,
                    maxLines: 1, overflow: TextOverflow.ellipsis, style: text(13, p.text, FontWeight.w600)),
              ),
            ]),
            '${bill.isOverdue ? 'Overdue since' : 'Due'} ${formatDisplayDate(bill.dueDate, includeWeekday: false)}',
            isLate: bill.isOverdue,
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 44,
            child: _choice == 'custom'
                ? Row(children: [
                    Text(moneySymbol, style: big),
                    Expanded(
                      child: TextField(
                        key: const ValueKey('pay-other-amount'),
                        controller: _custom,
                        autofocus: true,
                        keyboardType: const TextInputType.numberWithOptions(decimal: true),
                        onChanged: (_) => setState(() => _error = null),
                        style: big,
                        decoration: InputDecoration.collapsed(hintText: '0', hintStyle: big.copyWith(color: p.textMuted)).copyWith(
                          filled: false,
                          focusedBorder: InputBorder.none,
                          enabledBorder: InputBorder.none,
                        ),
                      ),
                    ),
                  ])
                : FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: AlignmentDirectional.centerStart,
                    child: Text(money(amount), key: const ValueKey('pay-amount'), style: big),
                  ),
          ),
          const SizedBox(height: 12),
          // What was paid before, then this payment, of the whole bill
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: SizedBox(
              height: 8,
              child: SpringBuilder(
                value: total > 0 ? math.min(amount, bill.remaining) / total : 0,
                builder: (context, share, _) => LayoutBuilder(
                  builder: (context, box) => ColoredBox(
                    color: p.border,
                    child: Row(children: [
                      Container(width: total > 0 ? box.maxWidth * paid / total : 0, color: p.accent.withAlpha(115)),
                      Container(
                        width: (box.maxWidth * share).clamp(0.0, total > 0 ? box.maxWidth * bill.remaining / total : 0.0),
                        color: p.accent,
                      ),
                    ]),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          line(Text(paid > 0 ? '${money(paid)} paid' : 'Bill ${money(total)}', style: text(13, p.textSecondary)),
              '${money(left)} left'),
        ]),
      ),
      const SizedBox(height: 12),
      Row(children: [
        option('full', 'Full', money(bill.remaining)),
        if (minimum > 0 && minimum < bill.remaining) ...[
          const SizedBox(width: 8),
          option('minimum', 'Minimum', money(minimum)),
        ],
        const SizedBox(width: 8),
        option('custom', 'Other', _choice == 'custom' && amount > 0 ? money(amount) : 'Amount'),
      ]),
      const SizedBox(height: 16),
      _accountRail(context, label: 'Pay from', value: _payFrom, onSelected: (id) => setState(() => _payFrom = id)),
      const SizedBox(height: 12),
      FormGroup(children: [
        if (after != null)
          FormRow(
            label: 'Balance after',
            child: Text(money(after), style: text(16, after < 0 ? p.badInk : p.text, FontWeight.w600)),
          ),
        FormRow(
          label: 'Date',
          child: RowDate(label: 'Date', value: _date, onChanged: (d) => setState(() => _date = d ?? _date)),
        ),
      ]),
      if (after != null && after < 0 && payer!.minimumBalance <= 0) ...[
        const SizedBox(height: 10),
        Text("${payer.name} doesn't hold that much.", style: text(13, p.badInk)),
      ],
      FloorBreachNotice(amountController: _custom, accountId: _payFrom, fixedAmount: amount),
      if (_error != null) ...[
        const SizedBox(height: 10),
        Text(_error!, style: TextStyle(color: p.badInk, fontSize: 13)),
      ],
      const SizedBox(height: 16),
      _primaryButton(context, _saving ? 'Saving…' : 'Pay ${money(amount)}', _saving ? null : _save),
    ]);
  }
}
