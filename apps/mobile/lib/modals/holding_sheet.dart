import 'package:flutter/material.dart';

import '../engine/currency.dart';
import '../models/wealth.dart';
import '../services/api_service.dart';
import '../theme/app_menu.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/confirm_dialog.dart';
import '../widgets/form_rows.dart';
import '../widgets/haptics.dart';
import 'card_modals.dart' show AppSheet;

/// Opens the form for [holding], or for a new one of [kind]. True once something changed.
Future<bool> showHoldingSheet(BuildContext context, HoldingKind kind, {Holding? holding}) async =>
    await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => HoldingSheet(kind: kind, holding: holding),
    ) ??
    false;

/// Add or edit an investment, asset or loan (web's HoldingForm).
class HoldingSheet extends StatefulWidget {
  const HoldingSheet({super.key, required this.kind, this.holding});
  final HoldingKind kind;
  final Holding? holding;

  @override
  State<HoldingSheet> createState() => _HoldingSheetState();
}

String _typed(num minor) => minor == 0 ? '' : (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2);
String _rate(double? rate) => rate == null ? '' : rate.toStringAsFixed(rate == rate.roundToDouble() ? 0 : 2);

class _HoldingSheetState extends State<HoldingSheet> {
  final _api = ApiService();
  late final Holding? _old = widget.holding;
  late final _value = TextEditingController(text: _old == null ? '' : (_old.value == 0 ? '0' : _typed(_old.value)));
  late final _name = TextEditingController(text: _old?.name);
  late final _income = TextEditingController(text: _typed(_old?.monthlyIncome ?? 0));
  late final _paid = TextEditingController(text: _old?.putIn == null ? '' : (_old!.putIn == 0 ? '0' : _typed(_old.putIn!)));
  late final _interest = TextEditingController(text: _rate(_old?.rate));
  late String _type = _old?.type ?? widget.kind.types.first;

  /// Logged as invested, and in no investment yet.
  int _logged = 0;
  bool _includes = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    if (widget.kind == HoldingKind.investment) _loadLogged();
  }

  @override
  void dispose() {
    for (final c in [_value, _name, _income, _paid, _interest]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _loadLogged() async {
    try {
      final wealth = await _api.getWealth();
      if (!mounted) return;
      setState(() {
        _logged = wealth.sheet.loggedInvestments;
        // Usually one investment holds what is logged
        _includes = _old?.includesLogged ?? !wealth.holdings.any((h) => h.includesLogged);
      });
    } catch (_) {
      // The switch is left out; saving says what is wrong
    }
  }

  num? _number(TextEditingController c) => num.tryParse(c.text.replaceAll(',', '').trim());

  bool get _ready => _name.text.trim().isNotEmpty && (_number(_value) ?? -1) >= 0;

  Future<void> _run(Future<void> Function() action) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await action();
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e is ApiException ? e.message : 'Could not save. Please try again.';
      });
    }
  }

  Future<void> _save() => _run(() {
        final body = {
          'name': _name.text.trim(),
          'type': _type,
          'value': toMinorUnits(_number(_value)!),
          if (widget.kind == HoldingKind.loan) 'rate': _number(_interest) else 'monthlyIncome': toMinorUnits(_number(_income) ?? 0),
          if (_old != null && widget.kind != HoldingKind.loan) 'putIn': _number(_paid) == null ? null : toMinorUnits(_number(_paid)!),
          if (_logged > 0 && _includes) 'includesLogged': true,
        };
        return _old == null ? _api.addHolding({'kind': widget.kind.name, ...body}) : _api.updateHolding(_old.id, body);
      });

  Future<void> _delete() async {
    final sure = await confirmDestructive(context, title: 'Delete ${_old!.name}?', message: "This can't be undone.");
    if (sure && mounted) await _run(() => _api.deleteHolding(_old.id));
  }

  @override
  Widget build(BuildContext context) {
    final isLoan = widget.kind == HoldingKind.loan;
    const decimal = TextInputType.numberWithOptions(decimal: true);
    return AppSheet(title: '${_old == null ? 'Add' : 'Edit'} ${widget.kind.name}', children: [
      FormGroup(children: [
        FormRow(
          label: '${isLoan ? 'Still owed' : 'Worth now'} ($moneySymbol)',
          labelWidth: 140,
          child: RowInput(key: const ValueKey('holding-value'), controller: _value, hint: '0', keyboardType: decimal, onChanged: (_) => setState(() {})),
        ),
        FormRow(
          label: 'Name',
          child: RowInput(
            key: const ValueKey('holding-name'),
            controller: _name,
            hint: 'Required',
            maxLength: 60,
            words: true,
            onChanged: (_) => setState(() {}),
          ),
        ),
        FormRow(
          label: 'Type',
          child: AppSelectField<String>(
            key: const ValueKey('holding-type'),
            value: _type,
            options: [for (final t in widget.kind.types) AppSelectOption(t, holdingTypeLabel(t))],
            onChanged: (t) => setState(() => _type = t),
            decoration: const InputDecoration(
              filled: false,
              border: InputBorder.none,
              enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              contentPadding: EdgeInsets.symmetric(vertical: 12),
            ),
          ),
        ),
        if (isLoan)
          FormRow(
            label: 'Interest (% a year)',
            labelWidth: 150,
            child: RowInput(key: const ValueKey('holding-rate'), controller: _interest, hint: 'Optional', keyboardType: decimal),
          )
        else ...[
          if (_old != null)
            FormRow(
              label: 'You paid ($moneySymbol)',
              labelWidth: 150,
              child: RowInput(key: const ValueKey('holding-paid'), controller: _paid, hint: 'Optional', keyboardType: decimal),
            ),
          FormRow(
            label: 'Pays a month ($moneySymbol)',
            labelWidth: 150,
            child: RowInput(key: const ValueKey('holding-income'), controller: _income, hint: 'Optional', keyboardType: decimal),
          ),
        ],
        if (_logged > 0)
          MergeSemantics(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(16, 2, 10, 2),
              child: Row(children: [
                Expanded(
                  child: Text('Includes ${formatCurrencyWhole(_logged)} logged', style: AppTypography.inter(fontSize: 16, color: context.palette.text)),
                ),
                Switch(key: const ValueKey('holding-logged'), value: _includes, onChanged: (on) => setState(() => _includes = on)),
              ]),
            ),
          ),
      ]),
      _error == null
          ? const SizedBox(height: 16)
          : Padding(
              padding: const EdgeInsets.symmetric(vertical: 10),
              child: Semantics(liveRegion: true, child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: context.palette.badInk))),
            ),
      ElevatedButton(
        key: const ValueKey('holding-save'),
        onPressed: _busy || !_ready ? null : _save,
        child: Text(_busy ? 'Saving…' : (_old == null ? 'Add' : 'Save changes')),
      ),
      if (_old != null)
        TextButton(
          key: const ValueKey('holding-delete'),
          style: TextButton.styleFrom(foregroundColor: context.palette.badInk),
          onPressed: _busy ? null : _delete,
          child: const Text('Delete'),
        ),
    ]);
  }
}
