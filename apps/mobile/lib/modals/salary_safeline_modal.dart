import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../models/salary_window.dart';
import '../widgets/choice_rail.dart';
import '../widgets/form_rows.dart';
import '../widgets/web_icons.dart';
import 'card_modals.dart';

/// web's SalarySafelineModal ("Salary schedule"): the salary account, amount,
/// safety floor and credit date. Outside the salary window only the safety
/// floor can change.
class SalarySafelineModal extends StatefulWidget {
  const SalarySafelineModal({super.key, this.currentDate});

  /// Today, for the salary window (tests pass a fixed date).
  final DateTime? currentDate;

  @override
  State<SalarySafelineModal> createState() => _SalarySafelineModalState();
}

class _SalarySafelineModalState extends State<SalarySafelineModal> {
  late final TextEditingController _incomeCtrl;
  late final TextEditingController _floorCtrl;
  String? _bankId;
  late String _creditedDate;
  bool _isSalaryCredited = false;
  bool _dateDirty = false;
  bool _creditedDirty = false;
  bool _loading = false;
  String? _error;

  static String _major(int minor) {
    final v = toMajorUnits(minor);
    return v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toString();
  }

  static String _pad(int n) => n.toString().padLeft(2, '0');

  @override
  void initState() {
    super.initState();
    final budget = context.read<BudgetProvider>();
    final m = budget.monthInfo;
    final banks = budget.bankAccountModels;
    _incomeCtrl = TextEditingController(text: _major(m?.incomeAmount ?? 0));
    _floorCtrl = TextEditingController(text: _major(m?.safetyFloor ?? 0));
    final saved = m?.salaryAccountId;
    final primary = banks.where((b) => b.isPrimary).firstOrNull ?? banks.firstOrNull;
    _bankId = banks.any((b) => b.id == saved) ? saved : primary?.id;
    final now = DateTime.now();
    _creditedDate = m?.salaryCreditedDate ??
        m?.incomeCreditDate ??
        '${m?.year ?? now.year}-${_pad(m?.month ?? now.month)}-${_pad((m?.incomeCreditDay ?? 1).clamp(1, 31))}';
    _isSalaryCredited = m?.isSalaryCredited ?? false;
    // The payday window (last salary + about a month, ± 5 days) decides the lock;
    // the old calendar rule only applies before the first salary is credited.
    budget.getSalaryWindow().then((w) {
      if (mounted && w != null) setState(() => _window = w);
    }).catchError((Object _) {});
  }

  SalaryWindow? _window;

  @override
  void dispose() {
    _incomeCtrl.dispose();
    _floorCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickDate(int year, int month) async {
    final last = DateTime(year, month + 1, 0);
    final first = DateTime(year - 1, 1, 1);
    var initial = DateTime.tryParse(_creditedDate) ?? DateTime(year, month, 1);
    if (initial.isAfter(last)) initial = last;
    if (initial.isBefore(first)) initial = first;
    final picked = await showDatePicker(context: context, initialDate: initial, firstDate: first, lastDate: last);
    if (picked == null) return;
    setState(() {
      _creditedDate = '${picked.year}-${_pad(picked.month)}-${_pad(picked.day)}';
      _dateDirty = true;
      _isSalaryCredited = true;
      _creditedDirty = true;
    });
  }

  Future<void> _submit(bool locked) async {
    final budget = context.read<BudgetProvider>();
    if (_loading) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    final floor = toMinorUnits(num.tryParse(_floorCtrl.text) ?? 0);
    try {
      if (locked) {
        await budget.updateSalaryFloor(floor: floor);
      } else {
        await budget.updateSalaryFloor(
          income: toMinorUnits(num.tryParse(_incomeCtrl.text) ?? 0),
          floor: floor,
          bankAccountId: _bankId,
          salaryCreditedDate: _dateDirty ? _creditedDate : null,
          isSalaryCredited: _creditedDirty ? _isSalaryCredited : null,
        );
      }
      if (mounted) Navigator.pop(context);
    } catch (e) {
      final msg = e.toString().replaceFirst('Exception: ', '');
      if (mounted) setState(() => _error = msg.isEmpty ? 'Failed to update salary details.' : msg);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// The month did not load (offline, say): there is nothing to edit yet.
  Widget _noMonth(BuildContext context) => AppSheet(title: 'Salary schedule', children: [
        const SizedBox(height: 8),
        Text('Your month has not loaded yet. Check your connection and try again.',
            style: AppTypography.inter(fontSize: 14, color: context.palette.textSecondary)),
        const SizedBox(height: 20),
        ElevatedButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
      ]);

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final p = context.palette;
    final m = budget.monthInfo;
    if (m == null) return budget.hasNoMonths ? const SalarySetupSheet() : _noMonth(context);
    final status = getSalaryWindowStatus(m.raw, widget.currentDate);
    final window = _window;
    final locked = window != null ? !(window.canLog || (m.isSalaryCredited && window.canEditLast)) : status.isLocked;
    final lockReason = window != null ? '${window.message}.' : '${status.reason}.';
    final banks = budget.bankAccountModels;
    final sym = m.currencySymbol;

    Widget notice(WebIconData icon, String title, String body, {Color? bg, Color? border, Key? key}) => Container(
          key: key,
          margin: const EdgeInsets.only(bottom: 14),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: bg ?? p.surfaceSubtle,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: border ?? p.border),
          ),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(padding: const EdgeInsets.only(top: 1), child: WebIcon(icon, size: 14, color: p.textSecondary)),
            const SizedBox(width: 8),
            Expanded(
              child: Text.rich(TextSpan(style: AppTypography.inter(fontSize: 12, color: p.textSecondary), children: [
                if (title.isNotEmpty) TextSpan(text: '$title ', style: const TextStyle(fontWeight: FontWeight.w700)),
                TextSpan(text: body),
              ])),
            ),
          ]),
        );

    return AppSheet(title: 'Salary schedule', children: [
      const SizedBox(height: 8),
      if (locked)
        notice(WebIcons.lock, 'Salary logging locked:', '$lockReason Your minimum balance can still be changed.',
            key: const ValueKey('salary-lock-banner')),
      if (status.isMidMonthSetup && !locked)
        notice(
          WebIcons.shieldAlert,
          'Notice:',
          'Because today is outside the 10-day salary window, this initial salary setup will lock immediately upon saving until next month-end.',
          bg: p.warnSubtle,
          border: p.warn.withAlpha(77),
          key: const ValueKey('mid-month-warning-banner'),
        ),
      if (_error != null) notice(WebIcons.shieldAlert, '', _error!),
      if (banks.isEmpty)
        notice(WebIcons.buildingLibrary, '', 'Add a bank account first.')
      else
        IgnorePointer(
          ignoring: locked,
          child: Opacity(
            opacity: locked ? 0.55 : 1,
            child: ChoiceRail<String>(
              key: const ValueKey('salary-credited-bank-select'),
              label: 'Paid into',
              value: _bankId,
              options: [
                for (final b in banks)
                  RailOption(b.id, b.name.isEmpty ? 'Account' : b.name,
                      key: ValueKey('salary-bank-${b.id}'), icon: Icons.account_balance_outlined),
              ],
              onSelected: (v) => setState(() => _bankId = v),
            ),
          ),
        ),
      const SizedBox(height: 14),
      FormGroup(
        footer: 'The day your salary arrives. It can be at the end of the previous month.',
        children: [
          FormRow(
            label: 'Monthly salary ($sym)',
            labelWidth: 180,
            child: RowInput(
              key: const ValueKey('salary-amount-input'),
              controller: _incomeCtrl,
              enabled: !locked,
              hint: '0',
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
            ),
          ),
          FormRow(
            label: 'Salary date',
            child: InkWell(
              key: const ValueKey('salary-credit-date-input'),
              onTap: locked ? null : () => _pickDate(m.year, m.month),
              borderRadius: BorderRadius.circular(8),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(formatDisplayDate(_creditedDate, includeWeekday: false),
                      style: AppTypography.inter(fontSize: 16, color: locked ? p.textMuted : p.text)),
                  const SizedBox(width: 8),
                  Icon(Icons.calendar_today_outlined, size: 16, color: p.textSecondary),
                ]),
              ),
            ),
          ),
          FormRow(
            label: 'Already credited this month',
            labelWidth: 220,
            child: Switch(
              key: const ValueKey('salary-credited-checkbox'),
              value: _isSalaryCredited,
              onChanged: locked
                  ? null
                  : (v) => setState(() {
                        _isSalaryCredited = v;
                        _creditedDirty = true;
                      }),
            ),
          ),
        ],
      ),
      const SizedBox(height: 16),
      FormGroup(
        footer: 'The plan warns you before your money drops below this.',
        children: [
          FormRow(
            label: 'Minimum balance ($sym)',
            labelWidth: 180,
            child: RowInput(
              key: const ValueKey('safeline-floor-input'),
              controller: _floorCtrl,
              hint: '0',
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
            ),
          ),
        ],
      ),
      const SizedBox(height: 20),
      ElevatedButton(
        key: const ValueKey('salary-save'),
        onPressed: _loading || (!locked && banks.isEmpty) ? null : () => _submit(locked),
        child: Text(_loading ? 'Saving…' : (locked ? 'Update minimum balance' : 'Save salary schedule')),
      ),
    ]);
  }
}

/// "Salary schedule" for a variable-income user, who has no month yet: the
/// salary they start to receive opens their first one, from the last payday.
class SalarySetupSheet extends StatefulWidget {
  const SalarySetupSheet({super.key});

  @override
  State<SalarySetupSheet> createState() => _SalarySetupSheetState();
}

class _SalarySetupSheetState extends State<SalarySetupSheet> {
  final _amount = TextEditingController();
  late String? _accountId;
  late DateTime _paidOn;
  bool _loading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    final budget = context.read<BudgetProvider>();
    final accounts = [...budget.bankAccountModels, ...budget.walletModels];
    _accountId = (accounts.where((a) => a.isPrimary).firstOrNull ?? accounts.firstOrNull)?.id;
    final now = DateTime.now();
    _paidOn = DateTime(now.year, now.month, now.day);
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    // An older payday would only open a month that is already over
    final picked = await showDatePicker(
        context: context, initialDate: _paidOn, firstDate: DateTime(now.year, now.month - 1, now.day), lastDate: now);
    if (picked != null) setState(() => _paidOn = picked);
  }

  Future<void> _submit() async {
    final amount = toMinorUnits(num.tryParse(_amount.text.replaceAll(',', '').trim()) ?? 0);
    if (amount <= 0) {
      setState(() => _error = 'Enter your monthly salary.');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      await context.read<BudgetProvider>().setUpSalary(amount: amount, accountId: _accountId!, paidOn: _paidOn);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = '$e'.replaceFirst('Exception: ', '');
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final p = context.palette;
    final accounts = [...budget.bankAccountModels, ...budget.walletModels];
    final sym = '${budget.userSettings['currencySymbol'] ?? kDefaultCurrencySymbol}';
    final day = '${_paidOn.year}-${'${_paidOn.month}'.padLeft(2, '0')}-${'${_paidOn.day}'.padLeft(2, '0')}';
    return AppSheet(title: 'Salary schedule', children: [
      const SizedBox(height: 8),
      Text('Get a fixed monthly salary? Set it up here and your plan runs from payday to payday.',
          style: AppTypography.inter(fontSize: 14, color: p.textSecondary)),
      const SizedBox(height: 14),
      if (accounts.isEmpty)
        Text('Add an account first.', style: AppTypography.inter(fontSize: 14, color: p.text))
      else
        ChoiceRail<String>(
          label: 'Paid into',
          value: _accountId,
          options: [
            for (final a in accounts)
              RailOption(a.id, a.name.isEmpty ? 'Account' : a.name, key: ValueKey('salary-setup-account-${a.id}')),
          ],
          onSelected: (v) => setState(() => _accountId = v),
        ),
      const SizedBox(height: 14),
      FormGroup(
        footer: 'This salary is logged as income on that day, and your first month starts from it. If you already logged it, it is not added twice.',
        children: [
          FormRow(
            label: 'Monthly salary ($sym)',
            labelWidth: 180,
            child: RowInput(
              key: const ValueKey('salary-setup-amount'),
              controller: _amount,
              hint: '0',
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
            ),
          ),
          FormRow(
            label: 'Last paid on',
            child: InkWell(
              key: const ValueKey('salary-setup-date'),
              onTap: _pickDate,
              borderRadius: BorderRadius.circular(8),
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 44),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(formatDisplayDate(day, includeWeekday: false), style: AppTypography.inter(fontSize: 16, color: p.text)),
                  const SizedBox(width: 8),
                  Icon(Icons.calendar_today_outlined, size: 16, color: p.textSecondary),
                ]),
              ),
            ),
          ),
        ],
      ),
      if (_error != null) ...[
        const SizedBox(height: 12),
        Semantics(liveRegion: true, child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk))),
      ],
      const SizedBox(height: 20),
      ElevatedButton(
        key: const ValueKey('salary-setup-save'),
        onPressed: _loading || _accountId == null ? null : _submit,
        child: Text(_loading ? 'Saving…' : 'Save salary schedule'),
      ),
    ]);
  }
}
