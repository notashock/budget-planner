import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../models/person_fund.dart';
import '../theme/app_form.dart';
import '../theme/app_colors.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../screens/onboarding_screen.dart' show SetupGroup, SetupRow;
import '../widgets/floor_breach_notice.dart';
import '../widgets/app_date_picker.dart';
import '../services/entry_memory.dart';
import '../widgets/choice_rail.dart';
import '../widgets/cycle_button.dart';

/// One of the four Held & Lent cash movements (ADR 0069). None is income or spending.
class HeldLentAction {
  final String key;
  final String direction; // 'held' | 'lent'
  final String flow; // 'in' | 'out'
  final String label;

  /// What the tap-to-cycle button shows ("Lent", "Kept for them").
  final String cycleLabel;
  final String hint;
  const HeldLentAction(this.key, this.direction, this.flow, this.label, this.cycleLabel, this.hint);

  bool get startsNew => key == 'hold' || key == 'lend';

  FundDirection get fundDirection => direction == 'held' ? FundDirection.held : FundDirection.lent;
}

/// In tap order: lent, got back, kept for someone, returned.
const heldLentActions = <HeldLentAction>[
  HeldLentAction('lend', 'lent', 'out', 'Lend', 'Lent', 'Your money is going to someone. They will pay it back.'),
  HeldLentAction('repaid', 'lent', 'in', 'Got back', 'Got back', 'Someone is paying back money you lent.'),
  HeldLentAction('hold', 'held', 'in', 'Receive to hold', 'Kept for them', "Someone's money is coming to you. You'll give it back."),
  HeldLentAction('return', 'held', 'out', 'Return', 'Returned', 'You are giving back money you were holding.'),
];

const _newPerson = '__new__';

/// The Held & Lent form on its own (no sheet chrome), so it can sit in its own
/// sheet or inside the entry sheet's Move tab ("A person").
class HeldLentForm extends StatefulWidget {
  /// Null: start on the action this person picks most (Receive to hold at first).
  final String? initialAction;
  final String? initialFundId;

  /// Values carried over from the entry sheet, so switching to Held/Lent keeps what was typed.
  final String initialAmount;
  final String initialNote;
  final DateTime? initialDate;
  final String? initialAccountId;

  /// A name suggested by the entry sheet ("from Ravi"), used when adding a new person.
  final String initialPersonName;

  /// Called after a successful save.
  final VoidCallback? onSaved;

  const HeldLentForm({
    super.key,
    this.initialAction,
    this.initialFundId,
    this.initialAmount = '',
    this.initialNote = '',
    this.initialDate,
    this.initialAccountId,
    this.initialPersonName = '',
    this.onSaved,
  });

  @override
  State<HeldLentForm> createState() => _HeldLentFormState();
}

class _HeldLentFormState extends State<HeldLentForm> {
  final _amountCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  late String _action;
  String? _fundId;
  List<PersonFund> _funds = [];
  DateTime _date = DateTime.now();
  String? _accountId;
  bool _submitting = false;
  String? _error;
  // Lend / hold: when the money should come back or be given back (optional)
  DateTime? _expectedDate;

  HeldLentAction get _current => heldLentActions.firstWhere((a) => a.key == _action, orElse: () => heldLentActions.first);

  @override
  void initState() {
    super.initState();
    _action = widget.initialAction ?? 'hold';
    if (widget.initialAction == null) {
      EntryMemory.load().then((m) {
        final fav = m.favouriteChoice('person', [for (final a in heldLentActions) a.key], _action);
        if (!mounted || fav == _action) return;
        setState(() {
          _action = fav;
          _syncFund();
          _applySettleAccount();
        });
      });
    }
    _fundId = widget.initialFundId;
    _nameCtrl.text = widget.initialPersonName;
    _amountCtrl.text = widget.initialAmount;
    _noteCtrl.text = widget.initialNote;
    if (widget.initialDate != null) _date = widget.initialDate!;
    final budget = Provider.of<BudgetProvider>(context, listen: false);
    // Held and lent money moves through a bank account or wallet, never a card
    final banks = budget.bankAccountModels;
    final wallets = budget.walletModels;
    final carried = widget.initialAccountId;
    if (carried != null && banks.any((b) => b.id == carried)) {
      _accountId = carried;
    } else if (carried != null && wallets.any((w) => w.id == carried)) {
      _accountId = carried;
    } else if (banks.isNotEmpty) {
      _accountId = banks.firstWhere((b) => b.isPrimary, orElse: () => banks.first).id;
    } else if (wallets.isNotEmpty) {
      _accountId = wallets.first.id;
    }
    budget.getPersonFundsTyped().then((res) {
      if (!mounted) return;
      setState(() {
        _funds = res.funds;
        _syncFund();
        _applySettleAccount();
      });
    }).catchError((Object _) {
      // Without the list, a Return or Got back would wrongly say no one owes you.
      if (mounted) setState(() => _error = 'Could not load people. Check your connection and try again.');
    });
  }

  @override
  void dispose() {
    _amountCtrl.dispose();
    _nameCtrl.dispose();
    _noteCtrl.dispose();
    super.dispose();
  }

  List<PersonFund> get _matching => _funds.where((f) {
        if (f.direction != _current.fundDirection) return false;
        return _current.startsNew || f.outstanding > 0 || f.id == _fundId;
      }).toList();

  void _syncFund() {
    final ids = _matching.map((f) => f.id).toList();
    if (_fundId == _newPerson && _current.startsNew) return;
    if (_fundId != null && ids.contains(_fundId)) return;
    _fundId = ids.isNotEmpty ? ids.first : (_current.startsNew ? _newPerson : null);
  }

  PersonFund? get _selected {
    for (final f in _funds) {
      if (f.id == _fundId) return f;
    }
    return null;
  }

  String _ymd(DateTime d) {
    String pad(int n) => n.toString().padLeft(2, '0');
    return '${d.year}-${pad(d.month)}-${pad(d.day)}';
  }

  Future<void> _submit() async {
    // A second tap before the button redraws must not save it twice
    if (_submitting) return;
    final budget = Provider.of<BudgetProvider>(context, listen: false);
    final amt = toMinorUnits(num.tryParse(_amountCtrl.text) ?? 0);
    setState(() => _error = null);
    if (amt <= 0) {
      setState(() => _error = 'Enter an amount above zero.');
      return;
    }
    final selected = _selected;
    if (!_current.startsNew && selected == null) {
      setState(() => _error = _current.direction == 'held' ? 'No one has money held with you yet.' : 'No one owes you money yet.');
      return;
    }
    if (!_current.startsNew && selected != null && amt > selected.outstanding) {
      setState(() => _error = 'That is more than the ${formatCurrency(selected.outstanding)} outstanding with ${selected.personName}.');
      return;
    }
    if (_fundId == _newPerson && _nameCtrl.text.trim().isEmpty) {
      setState(() => _error = "Enter the person's name.");
      return;
    }
    _submitting = true;
    setState(() {});
    // Filed under the month being viewed, like other entries
    final monthRef = {'year': budget.currentYear, 'month': budget.currentMonth};
    try {
      if (_fundId == _newPerson) {
        await budget.createPersonFund({
          'personName': _nameCtrl.text.trim(),
          'direction': _current.direction,
          'amount': amt,
          'date': _ymd(_date),
          'accountId': _accountId,
          'entryNote': _noteCtrl.text.trim(),
          if (_expectedDate != null) 'expectedSettleDate': _ymd(_expectedDate!),
          ...monthRef,
        });
      } else {
        await budget.addPersonFundEntry(_fundId!, {
          'flow': _current.flow,
          'amount': amt,
          'date': _ymd(_date),
          'accountId': _accountId,
          'note': _noteCtrl.text.trim(),
          ...monthRef,
        });
      }
      final memory = await EntryMemory.load();
      await memory.rememberChoice('person', _action);
      widget.onSaved?.call();
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      _submitting = false;
      if (mounted) setState(() {});
    }
  }

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final p = context.palette;
    final selected = _selected;

    // A return or repayment goes back through the account the money sits in (web's settleAccount)
    final settleId = !_current.startsNew && selected != null ? selected.raw['settleAccountId']?.toString() : null;
    String? nameOf(String? id) {
      for (final a in [...budget.bankAccountModels, ...budget.walletModels]) {
        if (a.id == id) return a.name;
      }
      return null;
    }
    final heldIn = nameOf(settleId);
    final picked = nameOf(_accountId) ?? 'this account';
    final mismatch = heldIn != null && settleId != _accountId;
    final noAccounts = budget.bankAccountModels.isEmpty && budget.walletModels.isEmpty;

    final today = DateTime.now();
    final day0 = DateTime(today.year, today.month, today.day);
    final day1 = DateTime(today.year, today.month, today.day - 1);
    final picked0 = DateTime(_date.year, _date.month, _date.day);
    final otherDay = picked0 != day0 && picked0 != day1;
    final accounts = [...budget.bankAccountModels, ...budget.walletModels];

    // Same order and look as the other entry forms: amount, one group of
    // rows, one-tap rails for who / account / when, then the optional bits.
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Hero amount (matches UnifiedEntryModal)
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: p.surfaceSubtle.withAlpha(120),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: p.border),
          ),
          child: Row(
            children: [
              Text(
                moneySymbol,
                style: AppTypography.inter(
                  fontSize: 28,
                  fontWeight: FontWeight.w500,
                  color: _current.flow == 'in' ? p.goodInk : p.accent,
                ),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: TextField(
                  key: const ValueKey('hl-amount'),
                  controller: _amountCtrl,
                  autofillHints: const <String>[],
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  style: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, color: p.text)
                      .copyWith(fontFeatures: const [FontFeature.tabularFigures()]),
                  decoration: InputDecoration.collapsed(
                    hintText: '0.00',
                    hintStyle: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, color: p.textMuted),
                  ).copyWith(filled: false, focusedBorder: InputBorder.none, enabledBorder: InputBorder.none),
                ),
              ),
              if (!_current.startsNew && selected != null)
                TextButton(
                  onPressed: () => setState(() => _amountCtrl.text = (selected.outstanding / 100).toString()),
                  child: Text('All ${formatCurrency(selected.outstanding)}'),
                ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        SetupGroup(children: [
          SetupRow(
            label: 'What happened',
            labelWidth: 132,
            child: Align(
              alignment: Alignment.centerRight,
              child: CycleButton<String>(
                key: const ValueKey('hl-action'),
                label: 'What happened',
                value: _action,
                options: [for (final a in heldLentActions) (a.key, a.cycleLabel)],
                onChanged: (v) => setState(() {
                  _action = v;
                  _syncFund();
                  _applySettleAccount();
                }),
              ),
            ),
          ),
        ]),
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 6, 4, 0),
          child: Text("${_current.hint} It won't count as income or spending.",
              key: const ValueKey('hl-hint'), style: TextStyle(fontSize: 12, color: p.textMuted, height: 1.45)),
        ),
        const SizedBox(height: 14),
        if (_matching.isEmpty && !_current.startsNew)
          Padding(
            padding: const EdgeInsets.only(left: 4),
            child: Text(_current.direction == 'held' ? 'No one has money held with you yet.' : 'No one owes you money yet.',
                style: TextStyle(fontSize: 12, color: p.textMuted)),
          )
        else
          ChoiceRail<String>(
            key: const ValueKey('hl-person'),
            label: _current.direction == 'held' ? 'Whose money' : 'Who',
            value: _fundId,
            options: [
              for (final f in _matching) RailOption(f.id, f.personName, key: ValueKey('hl-person-${f.id}')),
              if (_current.startsNew)
                const RailOption(_newPerson, 'New person', icon: Icons.add, key: ValueKey('hl-person-new')),
            ],
            onSelected: (v) => setState(() {
              _fundId = v;
              _applySettleAccount();
            }),
          ),
        if (selected != null && selected.outstanding > 0)
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 4, 4, 0),
            child: Text(
              '${formatCurrency(selected.outstanding)} ${selected.direction == FundDirection.held ? 'held for them' : 'they owe you'}',
              style: TextStyle(fontSize: 12, color: p.textSecondary),
            ),
          ),
        if (_fundId == _newPerson) ...[
          const SizedBox(height: 8),
          SetupGroup(children: [
            SetupRow(
              label: 'Name',
              child: Semantics(
                label: 'Person name',
                child: _rowInput(context, _nameCtrl, 'Who is it?',
                    key: const ValueKey('hl-person-name'), maxLength: 80, autofocus: true, words: true),
              ),
            ),
          ]),
        ],
        const SizedBox(height: 14),
        if (noAccounts)
          Text('Add a bank account or wallet first.', style: TextStyle(fontSize: 12, color: p.textMuted))
        else
          ChoiceRail<String>(
            key: const ValueKey('hl-account'),
            label: _current.flow == 'in' ? 'Into account' : 'From account',
            value: _accountId,
            options: [
              for (final a in accounts)
                RailOption(a.id, a.name.isEmpty ? 'Account' : a.name,
                    key: ValueKey('hl-account-${a.id}'),
                    icon: budget.walletModels.contains(a) ? Icons.account_balance_wallet_outlined : Icons.account_balance_outlined),
            ],
            onSelected: (id) => setState(() {
              _accountId = id;
            }),
          ),
        if (mismatch && selected != null)
          Padding(
            padding: const EdgeInsets.fromLTRB(4, 6, 4, 0),
            child: Text(
              _current.key == 'return'
                  ? "${selected.personName}'s money went into $heldIn. Returning it from $picked lowers $picked."
                  : 'The money lent to ${selected.personName} left $heldIn. This puts it into $picked.',
              key: const ValueKey('hl-account-mismatch'),
              style: TextStyle(fontSize: 12, color: p.warnInk, height: 1.45),
            ),
          ),
        const SizedBox(height: 14),
        ChoiceRail<DateTime>(
          key: const ValueKey('hl-date'),
          label: 'When',
          value: otherDay ? null : picked0,
          options: [
            RailOption(day0, 'Today', key: const ValueKey('hl-date-0')),
            RailOption(day1, 'Yesterday', key: const ValueKey('hl-date-1')),
          ],
          onSelected: (d) => setState(() => _date = d),
          trailing: [
            RailChip(
              key: const ValueKey('hl-date-chip'),
              icon: Icons.event_outlined,
              label: otherDay ? formatDisplayDate(_ymd(_date), includeWeekday: false) : 'Other…',
              semanticsLabel: 'When: ${otherDay ? formatDisplayDate(_ymd(_date), includeWeekday: false) : 'pick another date'}',
              selected: otherDay,
              onTap: () async {
                final d = await showAppDatePicker(context, _date);
                if (d != null && mounted) setState(() => _date = d);
              },
            ),
          ],
        ),
        const SizedBox(height: 14),
        SetupGroup(children: [
          if (_current.startsNew)
            SetupRow(
              label: _current.key == 'lend' ? 'Pay back by' : 'Give back by',
              child: _DateBox(
                key: const ValueKey('expected-date'),
                label: '',
                value: _expectedDate,
                empty: 'No date',
                notBefore: DateTime.now(),
                onChanged: (d) => setState(() => _expectedDate = d),
              ),
            ),
          SetupRow(
            label: 'Note',
            child: _rowInput(context, _noteCtrl, 'Optional', key: const ValueKey('hl-note'), maxLength: 200),
          ),
        ]),
        // Lending spends your own money; returning held money doesn't (it was never yours)
        if (_current.key == 'lend') ...[
          const SizedBox(height: 8),
          FloorBreachNotice(amountController: _amountCtrl, accountId: _accountId),
        ],
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(_error!, style: TextStyle(color: p.badInk, fontSize: 13)),
        ],
        const SizedBox(height: 18),
        ElevatedButton(
          style: ElevatedButton.styleFrom(
            backgroundColor: Theme.of(context).colorScheme.primary,
            foregroundColor: Theme.of(context).colorScheme.onPrimary,
            padding: const EdgeInsets.symmetric(vertical: 14),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          ),
          onPressed: _submitting || _accountId == null || noAccounts ? null : _submit,
          child: Text(_submitting ? 'Saving…' : _current.label),
        ),
      ],
    );
  }

  /// A borderless input that fills the row, like the entry sheet's rows (no
  /// boxed field, no character counter).
  Widget _rowInput(BuildContext context, TextEditingController ctrl, String hint,
      {Key? key, int? maxLength, bool autofocus = false, bool words = false}) {
    final p = context.palette;
    return TextField(
      key: key,
      controller: ctrl,
      autofocus: autofocus,
      autofillHints: const <String>[],
      textAlign: TextAlign.end,
      textCapitalization: words ? TextCapitalization.words : TextCapitalization.sentences,
      inputFormatters: [if (maxLength != null) LengthLimitingTextInputFormatter(maxLength)],
      style: AppTypography.inter(fontSize: 16, color: p.text),
      decoration: InputDecoration.collapsed(
        hintText: hint,
        hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
      ).copyWith(
        constraints: const BoxConstraints(minHeight: 44),
        contentPadding: const EdgeInsets.symmetric(vertical: 12),
        filled: false,
        focusedBorder: InputBorder.none,
        enabledBorder: InputBorder.none,
      ),
    );
  }

  /// Return / Got back: move to the account the person's money sits in.
  void _applySettleAccount() {
    if (_current.startsNew) return;
    final id = _selected?.raw['settleAccountId']?.toString();
    if (id == null) return;
    final budget = Provider.of<BudgetProvider>(context, listen: false);
    if (budget.bankAccountModels.any((b) => b.id == id)) {
      _accountId = id;
    } else if (budget.walletModels.any((w) => w.id == id)) {
      _accountId = id;
    }
  }
}

/// A compact date field (web's DatePicker compact): label, the date or [empty],
/// a clear button when [empty] is set, and the app's calendar on tap.
class _DateBox extends StatelessWidget {
  const _DateBox({super.key, required this.label, required this.value, required this.onChanged, this.empty, this.notBefore});
  final String label;
  final DateTime? value;
  final ValueChanged<DateTime?> onChanged;
  final String? empty;
  final DateTime? notBefore;

  String _ymd(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final v = value;
    final p = context.palette;
    final text = v == null ? empty ?? '' : formatDisplayDate(_ymd(v), includeWeekday: false);
    return InkWell(
      borderRadius: BorderRadius.circular(8),
      onTap: () async {
        final floor = notBefore;
        final start = v ?? (floor == null ? DateTime.now() : floor.add(const Duration(days: 7)));
        final picked = await showAppDatePicker(context, start);
        if (picked == null) return;
        if (floor != null && picked.isBefore(DateTime(floor.year, floor.month, floor.day))) return;
        onChanged(picked);
      },
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 44),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Flexible(
            child: Text(text,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 16, color: v == null ? p.textMuted : p.text)),
          ),
          const SizedBox(width: 8),
          if (v != null && empty != null)
            Semantics(
              button: true,
              label: 'Remove date',
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => onChanged(null),
                child: Padding(padding: const EdgeInsets.all(4), child: Icon(Icons.close, size: 16, color: p.textSecondary)),
              ),
            )
          else
            Icon(Icons.calendar_today_outlined, size: 16, color: p.textSecondary),
        ]),
      ),
    );
  }
}

/// Held & Lent in its own bottom sheet (People section, card actions).
class HeldLentModal extends StatelessWidget {
  final String initialAction;
  final String? initialFundId;
  final String initialAmount;
  final String initialNote;
  final DateTime? initialDate;
  final String? initialAccountId;

  const HeldLentModal({
    super.key,
    this.initialAction = 'hold',
    this.initialFundId,
    this.initialAmount = '',
    this.initialNote = '',
    this.initialDate,
    this.initialAccountId,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final text = isDark ? AppColors.darkText : AppColors.lightText;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: Container(
        padding: AppForm.sheetPadding,
        decoration: BoxDecoration(
          color: isDark ? AppColors.darkSurface : AppColors.lightSurface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(16)),
          border: Border.all(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
        ),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text('Held & Lent money', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: text)),
                  IconButton(icon: const Icon(Icons.close, size: 20), onPressed: () => Navigator.pop(context)),
                ],
              ),
              HeldLentForm(
                initialAction: initialAction,
                initialFundId: initialFundId,
                initialAmount: initialAmount,
                initialNote: initialNote,
                initialDate: initialDate,
                initialAccountId: initialAccountId,
                onSaved: () => Navigator.pop(context, true),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
