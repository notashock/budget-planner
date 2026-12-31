import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../engine/engine.dart';
import '../models/person_fund.dart';
import '../theme/app_palette.dart';
import '../widgets/form_rows.dart';
import 'card_modals.dart' show AppSheet;
import '../widgets/haptics.dart';

/// Web's People-panel names for an entry's direction.
const heldLentVerb = {
  'held_in': 'Received to hold',
  'held_return': 'Returned',
  'lent_out': 'Lent',
  'lent_repaid': 'Paid back',
};

String _ymd(DateTime d) =>
    '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// The one full-width Save; Cancel is in the sheet's header.
Widget _actions({required bool saving, required VoidCallback? onSave}) => ElevatedButton(
      key: const ValueKey('hl-save'),
      onPressed: saving ? null : onSave,
      child: Text(saving ? 'Saving…' : 'Save'),
    );

Widget _errorLine(BuildContext context, String? error) => error == null
    ? const SizedBox(height: 16)
    : Padding(
        padding: const EdgeInsets.symmetric(vertical: 10),
        child: Text(error, style: TextStyle(color: context.palette.badInk, fontSize: 13)),
      );

/// Edit a person's name, note and expected settle date (web's PersonForm).
class PersonEditSheet extends StatefulWidget {
  final PersonFund fund;
  const PersonEditSheet({super.key, required this.fund});

  @override
  State<PersonEditSheet> createState() => _PersonEditSheetState();
}

class _PersonEditSheetState extends State<PersonEditSheet> {
  late final _name = TextEditingController(text: widget.fund.personName);
  late final _note = TextEditingController(text: widget.fund.note ?? '');
  late String? _expected = widget.fund.expectedSettleDate;
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    _name.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await context.read<BudgetProvider>().updatePersonFund(widget.fund.id, {
        'personName': _name.text.trim(),
        'note': _note.text.trim(),
        'expectedSettleDate': _expected,
      });
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString().isEmpty ? 'Could not save.' : e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final held = widget.fund.direction == FundDirection.held;
    return AppSheet(title: 'Edit ${widget.fund.personName}', children: [
      FormGroup(children: [
        FormRow(
          label: 'Name',
          child: RowInput(
            key: const ValueKey('hl-edit-name'),
            controller: _name,
            hint: 'Who is it?',
            maxLength: 80,
            words: true,
            onChanged: (_) => setState(() {}),
          ),
        ),
        FormRow(
          label: held ? 'Give back by' : 'Back by',
          labelWidth: 132,
          child: RowDate(
            key: const ValueKey('hl-edit-date'),
            label: held ? 'Give back by' : 'Back by',
            value: DateTime.tryParse(_expected ?? ''),
            empty: 'No date',
            notBefore: DateTime.now(),
            onChanged: (d) => setState(() => _expected = d == null ? null : _ymd(d)),
          ),
        ),
        FormRow(
          label: 'Note',
          child: RowInput(key: const ValueKey('hl-edit-note'), controller: _note, hint: 'Optional', maxLength: 200),
        ),
      ]),
      _errorLine(context, _error),
      _actions(saving: _saving, onSave: _name.text.trim().isEmpty ? null : _save),
    ]);
  }
}

/// Edit one Held & Lent entry's amount and date; its direction stays (web's EntryForm).
class HeldLentEntryEditSheet extends StatefulWidget {
  final Map<String, dynamic> entry;
  const HeldLentEntryEditSheet({super.key, required this.entry});

  @override
  State<HeldLentEntryEditSheet> createState() => _HeldLentEntryEditSheetState();
}

class _HeldLentEntryEditSheetState extends State<HeldLentEntryEditSheet> {
  late final int _signed = (widget.entry['amount'] as num? ?? 0).toInt();
  late final _amount = TextEditingController(
      text: (_signed.abs() / 100).toStringAsFixed(_signed.abs() % 100 == 0 ? 0 : 2));
  late DateTime _date = DateTime.tryParse('${widget.entry['date']}') ?? DateTime.now();
  String? _error;
  bool _saving = false;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final minor = toMinorUnits(num.tryParse(_amount.text) ?? 0);
    if (minor <= 0) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final navigator = Navigator.of(context);
    try {
      await context.read<BudgetProvider>().updateTransaction('${widget.entry['id'] ?? widget.entry['_id']}', {
        'amount': (_signed < 0 ? -1 : 1) * minor,
        'date': _ymd(_date),
      });
      Haptics.confirm();
      navigator.pop(true);
    } catch (e) {
      Haptics.reject();
      if (mounted) setState(() => _error = e.toString().isEmpty ? 'Could not save.' : e.toString());
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final verb = heldLentVerb[widget.entry['origin']] ?? '${widget.entry['name'] ?? ''}';
    return AppSheet(title: 'Edit “$verb”', children: [
      FormGroup(children: [
        FormRow(
          label: 'Amount ($moneySymbol)',
          child: RowInput(
            key: const ValueKey('hl-entry-amount'),
            controller: _amount,
            hint: '0',
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
          ),
        ),
        FormRow(
          label: 'Date',
          child: RowDate(key: const ValueKey('hl-entry-date'), label: 'Date', value: _date, onChanged: (d) => setState(() => _date = d ?? _date)),
        ),
      ]),
      _errorLine(context, _error),
      _actions(saving: _saving, onSave: _save),
    ]);
  }
}
