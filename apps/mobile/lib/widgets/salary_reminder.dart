import 'package:flutter/material.dart';

import '../engine/currency.dart';
import '../modals/unified_entry_modal.dart';
import '../models/month_detail.dart';
import '../models/salary_window.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'web_icons.dart';

/// Web's SalaryReminder: on Plan from three days before the predicted payday
/// until the salary is logged (ADR 0099).
class SalaryReminder extends StatelessWidget {
  const SalaryReminder({super.key, required this.month, required this.today});

  final MonthInfo month;

  /// yyyy-mm-dd
  final String today;

  @override
  Widget build(BuildContext context) {
    final expected = expectedSalaryDate(month.raw);
    final reminder = month.isClosed ? null : salaryReminder(expected, today);
    if (reminder == null) return const SizedBox.shrink();
    final p = context.palette;
    final amount = month.incomeAmount > 0 ? '${formatCurrencyWhole(month.incomeAmount, symbol: month.currencySymbol)} · ' : '';
    return Container(
      key: const ValueKey('salary-reminder'),
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.fromLTRB(14, 10, 10, 10),
      decoration: BoxDecoration(
        color: p.surface,
        border: Border.all(color: p.border),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(children: [
        WebIcon(WebIcons.banknote, size: 20, color: reminder.isLate ? p.warnInk : p.text),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(reminder.title, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text)),
            const SizedBox(height: 2),
            Text('$amount${formatDisplayDate(expected)}', style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
          ]),
        ),
        const SizedBox(width: 8),
        ElevatedButton(
          key: const ValueKey('salary-reminder-log'),
          onPressed: () => showModalBottomSheet(
            context: context,
            isScrollControlled: true,
            backgroundColor: Colors.transparent,
            // Salary is its source by itself while it can be logged
            builder: (_) => const UnifiedEntryModal(initialType: EntryType.income),
          ),
          child: const Text('Log salary'),
        ),
      ]),
    );
  }
}
