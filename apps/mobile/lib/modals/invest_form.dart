import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../engine/holdings.dart';
import '../models/account.dart';
import '../models/transaction.dart';
import '../models/wealth.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../services/api_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/app_date_picker.dart';
import '../widgets/choice_rail.dart';
import '../widgets/entry_amount.dart';
import '../widgets/form_switch.dart';
import '../widgets/floor_breach_notice.dart';
import '../widgets/form_rows.dart';
import '../widgets/haptics.dart';
import 'held_lent_modal.dart' show HeldLentSave;

/// Where the form starts: what happened, to which holding, or to a new one of [kind].
class InvestPreset {
  const InvestPreset({this.action = 'buy', this.holdingId, this.kind});
  final String action;
  final String? holdingId;
  final HoldingKind? kind;
}

/// What happened, and what its account is called. 'own' adds something bought before, with no entry.
const _actions = [('buy', 'Bought', 'Paid from'), ('sell', 'Sold', 'Into'), ('payout', 'Paid me', 'Into'), ('own', 'Already own', '')];

const _new = '__new__';

/// What can be bought; the type says which kind it is.
final _types = [
  for (final kind in const [HoldingKind.investment, HoldingKind.asset])
    for (final type in kind.types) (kind: kind, type: type, label: type == 'other' ? 'Other ${kind.name}' : holdingTypeLabel(type)),
];

/// Investments and assets in the entry sheet (web's InvestForm, ADR 0101).
class InvestForm extends StatefulWidget {
  const InvestForm({
    super.key,
    required this.sheet,
    required this.note,
    this.preset,
    this.entry,
    this.initialDate,
    this.initialAccountId,
    this.onPicked,
    this.onLoaded,
    required this.onSaved,
    required this.footer,
  });

  /// The entry sheet's own amount and note, so switching the kind keeps what was typed.
  final EntrySheetParts sheet;
  final TextEditingController note;
  final InvestPreset? preset;

  /// Editing: one of a holding's entries, or a plain spend to put into one.
  final Transaction? entry;
  final DateTime? initialDate;
  final String? initialAccountId;
  final void Function(DateTime date, String? accountId)? onPicked;

  /// The entry being edited is filled in.
  final VoidCallback? onLoaded;
  final VoidCallback onSaved;

  /// Where the sheet shows the save button.
  final ValueNotifier<HeldLentSave?> footer;

  @override
  State<InvestForm> createState() => _InvestFormState();
}

class _InvestFormState extends State<InvestForm> {
  late final _name = TextEditingController(text: _isLinking ? widget.entry!.name : '');
  final _paid = TextEditingController();
  late String _action = widget.preset?.action ?? 'buy';
  late String? _holdingId = widget.preset?.holdingId;
  late int _type = widget.preset?.kind == HoldingKind.asset ? HoldingKind.investment.types.length : 0;
  late DateTime _date = widget.initialDate ?? DateTime.now();
  late String? _accountId = widget.initialAccountId;
  Wealth? _page;
  bool _isAll = false;

  /// Null until switched: on when no investment includes what is logged.
  bool? _includes;
  bool _saving = false;
  String? _error;

  Transaction? get _entry => widget.entry;

  /// An ordinary spend that becomes money put into a holding.
  bool get _isLinking => _entry != null && _entry!.holdingId == null;

  @override
  void initState() {
    super.initState();
    widget.sheet.amount.addListener(_redraw);
    _load();
  }

  @override
  void dispose() {
    widget.sheet.amount.removeListener(_redraw);
    _name.dispose();
    _paid.dispose();
    super.dispose();
  }

  void _redraw() {
    if (mounted) setState(() {});
  }

  bool _hasEntry(HoldingMove m) => m.ids.contains(_entry?.id);

  Future<void> _load() async {
    try {
      final page = await context.read<BudgetProvider>().api.getWealth();
      if (!mounted) return;
      setState(() {
        _page = page;
        for (final h in [...page.holdings, ...page.pastHoldings]) {
          final move = h.moves.where(_hasEntry).firstOrNull;
          if (move == null) continue;
          // A sale is shown whole, whichever of its two entries was opened
          _action = move.action;
          _holdingId = h.id;
          _isAll = move.closes;
          _date = DateTime.tryParse(move.date) ?? _date;
          _accountId = move.accountId ?? _accountId;
          widget.sheet.amount.text = _typed(move.amount);
          widget.note.text = move.note;
        }
      });
      if (_entry != null) widget.onLoaded?.call();
    } catch (_) {
      if (mounted) setState(() => _error = 'Could not load your investments. Close and try again.');
    }
  }

  static String _typed(int minor) => (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2);
  int _minorOf(TextEditingController c) => toMinorUnits(num.tryParse(c.text.replaceAll(',', '').trim()) ?? 0);

  List<Holding> get _owned {
    final page = _page;
    if (page == null) return const [];
    return [
      for (final h in page.holdings) if (h.kind != HoldingKind.loan) h,
      // The sale being edited may be what closed it
      if (_entry != null) for (final h in page.pastHoldings) if (h.moves.any(_hasEntry)) h,
    ];
  }

  bool get _isNew => _action == 'own' || (_action == 'buy' && !_owned.any((h) => h.id == _holdingId));
  Holding? get _holding => _isNew ? null : _owned.where((h) => h.id == _holdingId).firstOrNull ?? _owned.firstOrNull;

  /// The holding as it was before the sale being edited.
  ({int value, int? inIt})? get _before {
    final h = _holding;
    if (h == null) return null;
    final sale = h.moves.where((m) => m.action == 'sell' && _hasEntry(m)).firstOrNull;
    if (sale == null) return (value: h.value, inIt: h.inIt);
    return (value: h.value + sale.amount, inIt: h.inIt == null ? null : h.inIt! + sale.amount - sale.gain);
  }

  int get _gain {
    final before = _before, amount = _minorOf(widget.sheet.amount);
    if (_action != 'sell' || before?.inIt == null || amount <= 0) return 0;
    return _isAll ? amount - before!.inIt! : splitSale(value: before!.value, inIt: before.inIt, amount: amount).gain;
  }

  int get _logged => _action == 'own' && _types[_type].kind == HoldingKind.investment ? _page?.sheet.loggedInvestments ?? 0 : 0;
  bool get _takesLogged => _logged > 0 && (_includes ?? !_page!.holdings.any((h) => h.includesLogged));

  static String _ymd(DateTime d) => '${d.year}-${'${d.month}'.padLeft(2, '0')}-${'${d.day}'.padLeft(2, '0')}';

  void _set(VoidCallback change) => setState(() {
        change();
        _error = null;
        widget.onPicked?.call(_date, _accountId);
      });

  Future<void> _submit() async {
    if (_saving) return;
    final budget = context.read<BudgetProvider>();
    final amount = _minorOf(widget.sheet.amount);
    final holding = _holding, type = _types[_type], name = _name.text.trim();
    final problem = _action == 'own'
        ? (widget.sheet.amount.text.trim().isEmpty ? 'Enter what it is worth.' : null)
        : (amount <= 0 ? 'Enter an amount above zero.' : null);
    final error = problem ?? (_isNew && name.isEmpty ? 'Give it a name.' : (!_isNew && holding == null ? 'Add what you own first.' : null));
    if (error != null) {
      Haptics.reject();
      setState(() => _error = error);
      return;
    }
    final described = {'kind': type.kind.name, 'type': type.type, 'name': name};
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      if (_action == 'own') {
        await budget.addHolding({
          ...described,
          'value': amount,
          if (_paid.text.trim().isNotEmpty) 'putIn': _minorOf(_paid),
          if (_takesLogged) 'includesLogged': true,
        });
      } else {
        final body = {
          'action': _action,
          'amount': amount,
          'date': _ymd(_date),
          'accountId': _account(_accounts(budget))?.id,
          'note': widget.note.text.trim(),
          if (_isNew) 'holding': described else 'holdingId': holding!.id,
          if (_action == 'sell') 'closes': _isAll,
        };
        // Filed under the month being viewed, like other entries
        await (_entry == null
            ? budget.addHoldingMove({...body, 'year': budget.currentYear, 'month': budget.currentMonth})
            : budget.updateHoldingMove(_entry!.id, body));
      }
      Haptics.confirm();
      widget.onSaved();
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e is ApiException ? e.message : 'Could not save. Please try again.');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  /// Money can't come into a card.
  List<Account> _accounts(BudgetProvider budget) =>
      [...budget.bankAccountModels, ...budget.walletModels, if (_action == 'buy') ...budget.cardAccountModels];
  Account? _account(List<Account> accounts) =>
      accounts.where((a) => a.id == _accountId).firstOrNull ?? accounts.where((a) => a.isPrimary).firstOrNull ?? accounts.firstOrNull;

  Widget _switchRow(String key, String label, bool value, ValueChanged<bool> onChanged) => MergeSemantics(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 2, 10, 2),
          child: Row(children: [
            Expanded(child: Text(label, style: AppTypography.inter(fontSize: 16, color: context.palette.text))),
            Switch(key: ValueKey(key), value: value, onChanged: onChanged),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final p = context.palette;
    final accounts = _accounts(budget), account = _account(accounts);
    final owned = _owned, holding = _holding, before = _before;
    final isIn = _action == 'sell' || _action == 'payout';
    const decimal = TextInputType.numberWithOptions(decimal: true);
    final blocked = _saving || (_page == null && (_entry != null || !_isNew)) || (_action != 'own' && account == null);

    final HeldLentSave save = (label: _saving ? 'Saving…' : (_entry == null ? 'Add' : 'Save'), error: _error, onPressed: blocked ? null : _submit);
    if (widget.footer.value != save) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) widget.footer.value = save;
      });
    }

    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day), yesterday = DateTime(now.year, now.month, now.day - 1);
    final day = DateTime(_date.year, _date.month, _date.day);
    final isOther = day != today && day != yesterday;
    final gain = _gain;

    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      EntryAmountLabel('${_action == 'own' ? 'Worth now' : 'Amount'} ($moneySymbol)'),
      const SizedBox(height: 6),
      EntryAmount(
        fieldKey: const ValueKey('invest-amount'),
        inputKey: widget.sheet.amountKey,
        focusNode: widget.sheet.amountFocus,
        autofocus: true,
        controller: widget.sheet.amount,
        symbolColor: isIn ? p.goodInk : p.accent,
        trailing: _action == 'sell' && (before?.value ?? 0) > 0
            ? TextButton(
                key: const ValueKey('invest-fill'),
                onPressed: () {
                  Haptics.select();
                  widget.sheet.amount.text = _typed(before.value);
                  setState(() => _isAll = true);
                },
                child: Text('All ${formatCurrencyWhole(before!.value)}'),
              )
            : null,
      ),
      widget.sheet.fields(FormRows(children: [
        const SizedBox(height: 14),
        ChoiceRail<String>(
          key: const ValueKey('invest-action'),
          label: 'What happened',
          value: _action,
          // What happened to a saved entry can't change
          options: [for (final (key, label, _) in _actions) if (_entry == null || key == _action) RailOption(key, label, key: ValueKey('invest-$key'))],
          onSelected: (v) => _set(() {
            _action = v;
            _isAll = false;
          }),
        ),
        if (_action != 'own' && (owned.isNotEmpty || _action != 'buy')) ...[
          const SizedBox(height: 14),
          if (owned.isEmpty)
            Padding(
              padding: const EdgeInsets.only(left: 4),
              child: Text(_page == null ? 'Loading…' : 'Nothing added yet', style: TextStyle(fontSize: 12, color: p.textMuted)),
            )
          else
            ChoiceRail<String>(
              key: const ValueKey('invest-holding'),
              label: 'Which',
              value: _isNew ? _new : holding?.id,
              options: [
                for (final h in owned) RailOption(h.id, h.name, key: ValueKey('invest-holding-${h.id}')),
                if (_action == 'buy') const RailOption(_new, 'New', icon: Icons.add, key: ValueKey('invest-holding-new')),
              ],
              onSelected: (v) => _set(() {
                _holdingId = v;
                _isAll = false;
              }),
            ),
        ],
        if (_isNew) ...[
          const SizedBox(height: 14),
          ChoiceRail<int>(
            key: const ValueKey('invest-type'),
            label: 'Type',
            value: _type,
            options: [for (final (i, t) in _types.indexed) RailOption(i, t.label, key: ValueKey('invest-type-${t.kind.name}-${t.type}'))],
            onSelected: (v) => _set(() => _type = v),
          ),
        ],
        const SizedBox(height: 14),
        FormGroup(children: [
          if (_isNew)
            FormRow(
              label: 'Name',
              child: RowInput(
                key: const ValueKey('invest-name'),
                controller: _name,
                hint: _types[_type].kind == HoldingKind.asset ? 'e.g. Flat, car' : 'e.g. Index fund',
                maxLength: 60,
                words: true,
              ),
            ),
          if (_action == 'own')
            FormRow(
              label: 'You paid ($moneySymbol)',
              labelWidth: 150,
              child: RowInput(key: const ValueKey('invest-paid'), controller: _paid, hint: 'Optional', keyboardType: decimal),
            ),
          if (_logged > 0)
            _switchRow('invest-logged', 'Includes ${formatCurrencyWhole(_logged)} logged', _takesLogged, (on) => setState(() => _includes = on)),
          if (_action == 'sell' && holding != null) _switchRow('invest-all', 'Sold all of it', _isAll, (on) => setState(() => _isAll = on)),
          if (gain != 0)
            FormRow(
              label: gain > 0 ? 'Gain' : 'Loss',
              child: Text(formatCurrencyWhole(gain.abs()),
                  key: const ValueKey('invest-gain'), style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: p.text)),
            ),
          if (_action != 'own')
            FormRow(label: 'Note', child: RowInput(key: const ValueKey('invest-note'), controller: widget.note, hint: 'Optional', maxLength: 200)),
        ]),
        if (_action != 'own') ...[
          const SizedBox(height: 14),
          if (accounts.isEmpty)
            Text('Add a bank account or wallet first.', style: TextStyle(fontSize: 12, color: p.textMuted))
          else
            ChoiceRail<String>(
              key: const ValueKey('invest-account'),
              label: _actions.firstWhere((a) => a.$1 == _action).$3,
              value: account?.id,
              options: [
                for (final a in accounts)
                  RailOption(a.id, a.name.isEmpty ? 'Account' : a.name,
                      key: ValueKey('invest-account-${a.id}'),
                      icon: switch (a.kind) {
                        AccountKind.wallet => Icons.account_balance_wallet_outlined,
                        AccountKind.creditCard => Icons.credit_card,
                        _ => Icons.account_balance_outlined,
                      }),
              ],
              onSelected: (id) => _set(() => _accountId = id),
            ),
          const SizedBox(height: 14),
          ChoiceRail<DateTime>(
            key: const ValueKey('invest-date'),
            label: 'When',
            value: isOther ? null : day,
            options: [RailOption(today, 'Today'), RailOption(yesterday, 'Yesterday')],
            onSelected: (d) => _set(() => _date = d),
            trailing: [
              RailChip(
                key: const ValueKey('invest-date-chip'),
                icon: Icons.event_outlined,
                label: isOther ? formatDisplayDate(_ymd(day), includeWeekday: false) : 'Other…',
                semanticsLabel: 'When: ${isOther ? formatDisplayDate(_ymd(day), includeWeekday: false) : 'pick another date'}',
                selected: isOther,
                onTap: () async {
                  final d = await showAppDatePicker(context, _date);
                  if (d != null && mounted) _set(() => _date = d);
                },
              ),
            ],
          ),
        ],
        if (_action == 'buy' && _entry == null) ...[
          const SizedBox(height: 8),
          FloorBreachNotice(amountController: widget.sheet.amount, accountId: account?.id),
        ],
      ])),
    ]);
  }
}
