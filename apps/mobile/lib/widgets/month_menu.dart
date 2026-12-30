import 'package:flutter/material.dart';

import '../engine/calendar.dart' show formatPeriodLabel;
import '../modals/month_modals.dart';
import '../modals/salary_safeline_modal.dart';
import '../models/month_detail.dart';
import '../providers/budget_provider.dart' show isFuturePeriod;
import '../providers/budget_view.dart';
import '../theme/app_menu.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart' show AcctTag;
import 'min_tap.dart';
import 'web_icons.dart';

const _monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

String _name(int y, int m) => '${_monthNames[(m - 1).clamp(0, 11)]} $y';

/// Where a month sits against today, by web's MonthMenu rules.
enum MonthPlace { past, active, future }

MonthPlace monthPlace(Map m, DateTime now) {
  final today = '${now.year}-${'${now.month}'.padLeft(2, '0')}-${'${now.day}'.padLeft(2, '0')}';
  final y = (num.tryParse('${m['year']}') ?? 0).toInt();
  final mo = (num.tryParse('${m['month']}') ?? 0).toInt();
  final end = m['endDate'] as String?;
  final before = y < now.year || (y == now.year && mo < now.month);
  if (end != null ? end.compareTo(today) < 0 : before) return MonthPlace.past;
  if (m['isClosed'] == true) return MonthPlace.future;
  // Next month whose salary already landed (e.g. 30 Nov pays December) is listed too
  if (isFuturePeriod(m, now) && m['isSalaryCredited'] != true) return MonthPlace.future;
  return MonthPlace.active;
}

/// Tests set the day the app takes for today.
@visibleForTesting
DateTime Function() previewClock = DateTime.now;

/// A month shown as "Preview": it is over, whether or not it was closed (ADR 0099).
bool isPreviewMonth(MonthInfo? m) => m != null && (m.isClosed || monthPlace(m.raw, previewClock()) == MonthPlace.past);

/// Web's MonthMenu in the Plan and Transactions headers: the active planning
/// cycle (or "Start {next month}" when there is none), then past months as
/// read-only previews. Months are never created by hand.
class MonthMenu extends StatelessWidget {
  const MonthMenu({super.key});

  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final p = context.palette;
    final year = budget.currentYear;
    final month = budget.currentMonth;
    final now = DateTime.now();
    final months = budget.months.whereType<Map>().toList();
    final active = months.where((m) => monthPlace(m, now) == MonthPlace.active).toList();
    final past = months.where((m) => monthPlace(m, now) == MonthPlace.past).toList();
    final next = month == 12 ? _name(year + 1, 1) : _name(year, month + 1);
    final selectedIsPast = past.any((m) => '${m['year']}' == '$year' && '${m['month']}' == '$month');

    AppMenuItem monthItem(Map m, String tag) {
      final y = (num.tryParse('${m['year']}') ?? year).toInt();
      final mo = (num.tryParse('${m['month']}') ?? month).toInt();
      final label = formatPeriodLabel(m);
      return AppMenuItem(
        label.isNotEmpty ? label : _name(y, mo),
        key: ValueKey('month-$y-$mo'),
        tag: tag,
        checked: y == year && mo == month,
        onTap: () => budget.switchMonth(y, mo),
      );
    }

    return AppMenuButton(
      key: const ValueKey('header-month'),
      tooltip: 'Select month',
      entries: () => [
        const AppMenuHeading('Active planning cycle'),
        for (final m in active) monthItem(m, 'Current'),
        if (active.isEmpty)
          AppMenuItem(
            months.isEmpty ? 'Set up a monthly salary' : 'Start $next',
            key: const ValueKey('header-start-month'),
            icon: WebIcons.plus,
            onTap: () => showModalBottomSheet(
              context: context,
              isScrollControlled: true,
              backgroundColor: Colors.transparent,
              // No month to go on from: a salary opens the first one
              builder: (_) => months.isEmpty ? const SalarySafelineModal() : const RolloverModal(),
            ),
          ),
        if (past.isNotEmpty) ...[
          const AppMenuDivider(),
          const AppMenuHeading('Previous'),
          for (final m in past) monthItem(m, 'Preview'),
        ],
      ],
      child: MinTap(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Text(
              () {
                final cur = months.cast<Map?>().firstWhere(
                      (m) => m != null && '${m['year']}' == '$year' && '${m['month']}' == '$month',
                      orElse: () => null,
                    );
                final label = formatPeriodLabel(cur);
                return label.isNotEmpty ? label : _name(year, month);
              }(),
              style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text),
            ),
            if (selectedIsPast) ...[const SizedBox(width: 6), const AcctTag('Preview')],
            const SizedBox(width: 6),
            const AppMenuChevron(),
          ]),
        ),
      ),
    );
  }
}
