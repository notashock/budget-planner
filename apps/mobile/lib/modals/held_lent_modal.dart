import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../models/person_fund.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../screens/onboarding_screen.dart' show SetupGroup, SetupRow;
import '../widgets/floor_breach_notice.dart';
import '../widgets/app_date_picker.dart';
import '../services/entry_memory.dart';
import '../widgets/choice_rail.dart';
import '../widgets/entry_amount.dart';
import '../widgets/form_switch.dart';
import '../widgets/cycle_button.dart';
import 'card_modals.dart';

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

/// The form's save button: what it says, what stops it, and what it does (null: not now).
typedef HeldLentSave = ({String label, String? error, VoidCallback? onPressed});

class HeldLentFooter extends StatelessWidget {
  const HeldLentFooter(this.save, {super.key});
  final HeldLentSave save;

  @override
  Widget build(BuildContext context) => Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (save.error != null) EntryError(save.error!),
          Align(
            alignment: Alignment.centerRight,
            child: EntrySubmit(key: const ValueKey('hl-submit'), label: save.label, onPressed: save.onPressed),
          ),
        ],
      );
}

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

  /// Where to show the save button when the sheet has a footer of its own (the
  /// entry sheet); null: at the end of the form.
  final ValueNotifier<HeldLentSave?>? footer;

  /// The entry sheet's amount and motion; null in a sheet of its own.
  final EntrySheetParts? sheet;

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
    this.footer,
    this.sheet,
  });

  @override
  State<HeldLentForm> createState() => _HeldLentFormState();
}

class _HeldLentFormState extends State<HeldLentForm> {
  late final _amountCtrl = widget.sheet?.amount ?? TextEditingController(text: widget.initialAmount);
  final _nameFocus = FocusNode();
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
          _applyExpectedDate();
        });
      });
    }
    _fundId = widget.initialFundId;
    _nameCtrl.text = widget.initialPersonName;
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
        _applyExpectedDate();
      });
    }).catchError((Object _) {
      // Without the list, a Return or Got back would wrongly say no one owes you.
      if (mounted) setState(() => _error = 'Could not load people. Check your connection and try again.');
    });
  }

  @override
  void dispose() {
    if (widget.sheet == null) _amountCtrl.dispose();
    _nameFocus.dispose();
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
          if (_current.startsNew) 'expectedSettleDate': _expectedDate == null ? null : _ymd(_expectedDate!),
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

    final HeldLentSave save = (
      label: _submitting ? 'Saving…' : _current.label,
      error: _error,
      onPressed: _submitting || _accountId == null || noAccounts ? null : _submit,
    );
    final footer = widget.footer;
    if (footer != null && footer.value != save) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) footer.value = save;
      });
    }

    // Same order and look as the other entry forms: amount, one group of
    // rows, one-tap rails for who / account / when, then the optional bits.
    final sheet = widget.sheet;
    final fields = FormRows(children: [
      const SizedBox(height: 14),
      SetupGroup(children: [
        SetupRow(
          label: 'What happened',
          labelWidth: 132,
          child: CycleButton<String>(
            key: const ValueKey('hl-action'),
            label: 'What happened',
            value: _action,
            options: [for (final a in heldLentActions) (a.key, a.cycleLabel)],
            onChanged: (v) => setState(() {
              _action = v;
              _syncFund();
              _applySettleAccount();
              _applyExpectedDate();
            }),
          ),
        ),
        SetupRow(
          label: 'Note',
          child: _rowInput(context, _noteCtrl, 'Optional', key: const ValueKey('hl-note'), maxLength: 200),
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
            _applyExpectedDate();
            if (v == _newPerson) _nameFocus.requestFocus();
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
                  key: const ValueKey('hl-person-name'), maxLength: 80, focusNode: _nameFocus, autofocus: true, words: true),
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
      if (_current.startsNew) ...[
        const SizedBox(height: 14),
        _expectedRail(day0),
      ],
      // Lending spends your own money; returning held money doesn't (it was never yours)
      if (_current.key == 'lend') ...[
        const SizedBox(height: 8),
        FloorBreachNotice(amountController: _amountCtrl, accountId: _accountId),
      ],
      if (widget.footer == null) ...[
        const SizedBox(height: 18),
        HeldLentFooter(save),
      ],
    ]);
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (sheet == null)
          Text('Amount ($moneySymbol)', style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.textSecondary))
        else
          EntryAmountLabel('Amount ($moneySymbol)'),
        const SizedBox(height: 6),
        EntryAmount(
          fieldKey: const ValueKey('hl-amount'),
          inputKey: sheet?.amountKey,
          focusNode: sheet?.amountFocus,
          autofocus: sheet != null,
          controller: _amountCtrl,
          symbolColor: _current.flow == 'in' ? p.goodInk : p.accent,
          trailing: !_current.startsNew && selected != null
              ? TextButton(
                  onPressed: () => setState(() => _amountCtrl.text = (selected.outstanding / 100).toString()),
                  child: Text('All ${formatCurrency(selected.outstanding)}'),
                )
              : null,
        ),
        sheet == null ? fields : sheet.fields(fields),
      ],
    );
  }

  /// When the money should come back (or be given back): a rail like When.
  Widget _expectedRail(DateTime today) {
    final label = _current.key == 'lend' ? 'Pay back by' : 'Give back by';
    final week = DateTime(today.year, today.month, today.day + 7), month = DateTime(today.year, today.month + 1, today.day);
    final picked = _expectedDate;
    final other = picked != null && picked != week && picked != month;
    final shown = other ? formatDisplayDate(_ymd(picked), includeWeekday: false) : 'Other…';
    return ChoiceRail<DateTime?>(
      key: const ValueKey('expected-date'),
      label: label,
      value: other ? today : picked, // today is never an option here
      options: [
        const RailOption(null, 'No date', key: ValueKey('expected-none')),
        RailOption(week, 'In a week', key: const ValueKey('expected-week')),
        RailOption(month, 'In a month', key: const ValueKey('expected-month')),
      ],
      onSelected: (d) => setState(() => _expectedDate = d),
      trailing: [
        RailChip(
          key: const ValueKey('expected-other'),
          icon: Icons.event_outlined,
          label: shown,
          semanticsLabel: '$label: ${other ? shown : 'pick another date'}',
          selected: other,
          onTap: () async {
            final d = await showAppDatePicker(context, picked ?? week, firstDate: today);
            if (d == null || !mounted) return;
            setState(() => _expectedDate = DateTime(d.year, d.month, d.day));
          },
        ),
      ],
    );
  }

  /// A borderless input that fills the row, like the entry sheet's rows (no
  /// boxed field, no character counter).
  Widget _rowInput(BuildContext context, TextEditingController ctrl, String hint,
      {Key? key, int? maxLength, FocusNode? focusNode, bool autofocus = false, bool words = false}) {
    final p = context.palette;
    return TextField(
      key: key,
      controller: ctrl,
      focusNode: focusNode,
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

  /// More money for someone keeps the date already agreed. One that has passed,
  /// or was for money already settled, is not reused.
  void _applyExpectedDate() {
    final fund = _current.startsNew ? _selected : null;
    final by = fund != null && fund.outstanding > 0 ? DateTime.tryParse(fund.expectedSettleDate ?? '') : null;
    final now = DateTime.now();
    _expectedDate = by == null || by.isBefore(DateTime(now.year, now.month, now.day)) ? null : by;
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
    return AppSheet(title: 'Held & Lent money', children: [
      HeldLentForm(
        initialAction: initialAction,
        initialFundId: initialFundId,
        initialAmount: initialAmount,
        initialNote: initialNote,
        initialDate: initialDate,
        initialAccountId: initialAccountId,
        onSaved: () => Navigator.pop(context, true),
      ),
    ]);
  }
}
