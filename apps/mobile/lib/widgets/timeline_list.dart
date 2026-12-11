// The Plan page's day-by-day list, drawn like web's TimelineList
// (apps/web/src/components/TimelineList.jsx; sizes measured at 393 px).
import 'package:flutter/material.dart';

import '../engine/engine.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'min_tap.dart';
import 'web_icons.dart';
import 'motion.dart';
import 'glass.dart';

class TimelineListWidget extends StatefulWidget {
  final SimulationResult simulation;
  final int safetyFloor;
  final int? selectedDay;
  final int? currentDay;
  final ValueChanged<int?>? onSelectDay;

  /// Sits at the right of the "Timeline" heading (the Plan tab's Details button).
  final Widget? headerTrailing;

  /// The month's first and last dates (yyyy-mm-dd). While today falls between
  /// them the timeline lists only today's entries; other months list every day.
  final String? periodStart, periodEnd;

  /// The events to list, when not the simulation's own (an account's view).
  final List<TimelineEvent>? events;
  final String currencySymbol;

  /// Account id → name, for the account line under each entry.
  final Map<String, String> accountNames;

  /// The account the page is filtered to, if any (shown next to the title).
  final String? accountName;
  final bool accountIsWallet;
  final void Function(TimelineEvent event)? onPay;
  final void Function(TimelineEvent event)? onEdit;

  const TimelineListWidget({
    super.key,
    required this.simulation,
    required this.safetyFloor,
    this.selectedDay,
    this.currentDay,
    this.onSelectDay,
    this.headerTrailing,
    this.periodStart,
    this.periodEnd,
    this.events,
    this.currencySymbol = kDefaultCurrencySymbol,
    this.accountNames = const {},
    this.accountName,
    this.accountIsWallet = false,
    this.onPay,
    this.onEdit,
  });

  @override
  State<TimelineListWidget> createState() => _TimelineListWidgetState();
}

/// One timeline entry with web's derived flags.
class _Row {
  _Row(this.e, String today, int? currentDay, int floor) {
    final r = e.raw;
    itemType = r['itemType']?.toString() ?? '';
    isTransfer = itemType == 'transfer' || e.type == 'transfer';
    isSalary = r['isSalary'] == true || itemType == 'salary';
    isActual = r['isActual'] == true;
    isPaid = r['isPaid'] == true;
    isPending = r['isPending'] == true;
    isGoal = r['origin'] == 'goal' || e.origin == 'goal';
    isPlanned = !isTransfer &&
        !isActual &&
        !isPaid &&
        (itemType == 'planned-item' ||
            itemType == 'planned-transaction' ||
            r['isPlanned'] == true ||
            isPending ||
            r['status'] == 'planned' ||
            e.amount < 0);
    isOverdue = isPlanned && (isPending || (e.date.isNotEmpty ? e.date.compareTo(today) < 0 : e.day < (currentDay ?? 30)));
    isDue = isPlanned && !isOverdue && (e.date.isNotEmpty ? e.date == today : e.day == currentDay);
    isCredit = e.amount > 0 || isSalary;
    isWallet = r['walletId'] != null || e.accountType == 'wallet' || r['sourceType'] == 'wallet';
    isBreach = e.runningBalance < floor;
    isNearFloor = !isBreach && floor > 0 && e.runningBalance <= floor * 1.15;
  }

  final TimelineEvent e;
  late final String itemType;
  late final bool isTransfer, isSalary, isActual, isPaid, isPending, isGoal, isPlanned, isOverdue, isDue;
  late final bool isCredit, isWallet, isBreach, isNearFloor;

  String get label => (e.raw['label'] ?? e.name).toString();
}

class _TimelineListWidgetState extends State<TimelineListWidget> {
  String _filter = 'all';

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final now = DateTime.now();
    String two(int n) => n.toString().padLeft(2, '0');
    final today = '${now.year}-${two(now.month)}-${two(now.day)}';
    // The month holding today lists only today's entries; past and future months list every day.
    // The simulation's days are sparse (only days with entries), so use the month's own dates.
    final start = widget.periodStart, end = widget.periodEnd;
    final todayOnly = start != null && end != null && start.compareTo(today) <= 0 && today.compareTo(end) <= 0;
    final rows = [
      for (final e in widget.events ?? widget.simulation.allEvents)
        if (!todayOnly || e.date == today) _Row(e, today, widget.currentDay, widget.safetyFloor),
    ];

    final counts = {
      'all': rows.length,
      'incomes': rows.where((r) => r.e.amount > 0).length,
      'planned': rows.where((r) => !r.isActual && r.e.amount < 0).length,
      'pending': rows.where((r) => r.isPending).length,
      'actuals': rows.where((r) => r.isActual).length,
      'breaches': rows.where((r) => r.isBreach).length,
    };
    bool keep(_Row r) {
      if (widget.selectedDay != null && r.e.day != widget.selectedDay) return false;
      return switch (_filter) {
        'incomes' => r.e.amount > 0,
        'planned' => !r.isActual && r.e.amount < 0,
        'pending' => r.isPending,
        'actuals' => r.isActual,
        'breaches' => r.isBreach,
        _ => true,
      };
    }

    final shown = rows.where(keep).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _header(p),
        const SizedBox(height: 10),
        if (rows.isEmpty)
          _empty(p, WebIcons.calendar, todayOnly ? 'Nothing today' : 'No Timeline Events',
              todayOnly
                  ? (widget.accountName != null
                      ? 'No entries for ${widget.accountName} today.'
                      : 'No entries today. Details has the whole month.')
                  : widget.accountName != null
                      ? 'No timeline events recorded for ${widget.accountName} this month.'
                      : 'No timeline events generated for this month.',
              dayReset: widget.accountName != null && widget.selectedDay != null)
        else ...[
          _filters(p, counts),
          const SizedBox(height: 10),
          if (shown.isEmpty)
            _empty(p, WebIcons.checkCircle, null, 'No events match the selected filter.', reset: true)
          else
            _list(p, shown, today, todayOnly: todayOnly),
        ],
      ],
    );
  }

  Widget _header(AppPalette p) {
    final trailing = widget.headerTrailing;
    final heading = Wrap(
      spacing: 12,
      runSpacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        Semantics(
          header: true,
          child: Text('Timeline',
              style: AppTypography.inter(fontSize: 18, fontWeight: FontWeight.w700, color: p.text, letterSpacing: -0.36)),
        ),
        if (widget.accountName != null)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: p.surfaceSubtle,
              border: Border.all(color: p.border),
              borderRadius: BorderRadius.circular(999),
            ),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              WebIcon(widget.accountIsWallet ? WebIcons.wallet : WebIcons.buildingLibrary, size: 11, color: p.textSecondary),
              const SizedBox(width: 4),
              Text(widget.accountName!, style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w600, color: p.text)),
              if (widget.safetyFloor > 0)
                Text(' • Min Floor ${formatCurrency(widget.safetyFloor, symbol: widget.currencySymbol)}',
                    style: AppTypography.inter(fontSize: 11, color: p.textMuted)),
            ]),
          ),
        if (widget.selectedDay != null)
          Row(mainAxisSize: MainAxisSize.min, children: [
            Text('Day ${widget.selectedDay} filtered',
                style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.textSecondary)),
            const SizedBox(width: 6),
            TextButton(onPressed: () => widget.onSelectDay?.call(null), child: const Text('Show all days')),
          ]),
      ],
    );
    if (trailing == null) return heading;
    return Row(children: [Expanded(child: heading), trailing]);
  }

  /// web's segmented bar: a 36 px track, 28 px tabs; each tab takes taps over 48 dp.
  Widget _filters(AppPalette p, Map<String, int> counts) => Semantics(
        container: true,
        label: 'Timeline Filters',
        child: _filterTabs(p, counts),
      );

  Widget _filterTabs(AppPalette p, Map<String, int> counts) {
    final tabs = [
      ('all', 'All'),
      ('incomes', 'Income'),
      ('planned', 'Planned'),
      if (counts['pending']! > 0) ('pending', 'Pending'),
      ('actuals', 'Paid'),
      ('breaches', 'Below minimum'),
    ];
    return SizedBox(
      height: 48,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Stack(children: [
          Positioned.fill(
            top: 6,
            bottom: 6,
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: p.surfaceSubtle,
                border: Border.all(color: p.border),
                borderRadius: BorderRadius.circular(10),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 3),
            child: Row(children: [
              for (final (i, (id, label)) in tabs.indexed) ...[
                if (i > 0) const SizedBox(width: 2),
                _tab(p, id, label, counts[id]!),
              ],
            ]),
          ),
        ]),
      ),
    );
  }

  Widget _tab(AppPalette p, String id, String label, int count) {
    final active = _filter == id;
    return Semantics(
      selected: active,
      button: true,
      label: '$label, $count',
      excludeSemantics: true,
      onTap: () => setState(() => _filter = id),
      child: InkWell(
        key: Key('timeline-filter-$id'),
        onTap: () => setState(() => _filter = id),
        child: SizedBox(
          height: 48,
          child: Center(
            child: Container(
              height: 28,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: active
                  ? BoxDecoration(
                      color: p.surface,
                      borderRadius: BorderRadius.circular(7),
                      boxShadow: const [
                        BoxShadow(color: Color(0x14000000), blurRadius: 3, offset: Offset(0, 1)),
                        BoxShadow(color: Color(0x0A000000), blurRadius: 1, offset: Offset(0, 0.5)),
                      ],
                    )
                  : null,
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(label,
                    style: AppTypography.inter(
                        fontSize: 12,
                        fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                        color: active ? p.text : p.textSecondary)),
                const SizedBox(width: 6),
                Text('$count', style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w600, color: p.textMuted)),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  Widget _empty(AppPalette p, WebIconData icon, String? title, String body, {bool reset = false, bool dayReset = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
      child: Column(children: [
        WebIcon(icon, size: 24, color: p.textMuted),
        if (title != null) ...[
          const SizedBox(height: 8),
          Text(title, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text)),
        ],
        const SizedBox(height: 4),
        Text(body, textAlign: TextAlign.center, style: AppTypography.inter(fontSize: 13, color: p.textSecondary)),
        if (reset)
          TextButton(
            onPressed: () {
              setState(() => _filter = 'all');
              widget.onSelectDay?.call(null);
            },
            child: const Text('Reset all filters'),
          ),
        if (dayReset)
          TextButton(onPressed: () => widget.onSelectDay?.call(null), child: const Text('Reset day filter')),
      ]),
    );
  }

  /// Drawn like the Transactions list: a small caps day header over each
  /// day's own rounded group, rows with a hairline between them.
  Widget _list(AppPalette p, List<_Row> rows, String today, {bool todayOnly = false}) {
    final days = <String, List<_Row>>{};
    for (final r in rows) {
      (days[r.e.date] ??= []).add(r);
    }
    final children = <Widget>[];
    var n = 0;
    for (final MapEntry(key: date, value: items) in days.entries) {
      final net = items.fold<int>(0, (a, r) => a + r.e.amount);
      children.add(_dayHeader(p, date, (net: net, count: items.length), today));
      for (final (j, r) in items.indexed) {
        children.add(FadeSlideIn(index: n++, child: _rowShell(p, first: j == 0, last: j == items.length - 1, child: _row(p, r))));
      }
      children.add(const SizedBox(height: 10));
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
  }

  /// One row of a day's group: rounded at the group's ends, hairline between (Transactions' _rowShell).
  Widget _rowShell(AppPalette p, {required bool first, required bool last, required Widget child}) {
    const r = Radius.circular(14);
    final radius = BorderRadius.vertical(top: first ? r : Radius.zero, bottom: last ? r : Radius.zero);
    return Material(
      color: p.glassFill,
      borderRadius: radius,
      clipBehavior: Clip.antiAlias,
      child: DecoratedBox(
        decoration: BoxDecoration(border: last ? null : Border(bottom: BorderSide(color: p.border))),
        child: child,
      ),
    );
  }

  Widget _dayHeader(AppPalette p, String date, ({int net, int count}) g, String today) {
    final netColour = g.net > 0 ? p.goodInk : (g.net < 0 ? p.textSecondary : p.textMuted);
    final badge = relativeDateBadge(date, today);
    final label = [if (badge != null) badge, formatDisplayDate(date)].join(' · ').toUpperCase();
    return Semantics(
      header: true,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(4, 8, 4, 6),
        child: Row(children: [
          Expanded(
            child: Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0.6,
                    color: date == today ? p.accent : p.textMuted)),
          ),
          const SizedBox(width: 10),
          Text('${g.count} ${g.count == 1 ? 'entry' : 'entries'}',
              style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
          const SizedBox(width: 10),
          Text('${g.net > 0 ? '+' : ''}${formatCurrency(g.net, symbol: widget.currencySymbol)}',
              style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: netColour)),
        ]),
      ),
    );
  }

  String _accountLine(_Row r) {
    final raw = r.e.raw;
    final name = widget.accountName ??
        widget.accountNames[(raw['bankAccountId'] ?? raw['walletId'] ?? r.e.accountId ?? '').toString()] ??
        (r.isWallet ? 'Wallet' : 'Bank Account');
    if (r.isTransfer) {
      String n(Object? id) => widget.accountNames['${id ?? ''}'] ?? 'Account';
      return 'transfer • ${n(raw['sourceBankAccountId'] ?? raw['sourceWalletId'])} → '
          '${n(raw['destinationBankAccountId'] ?? raw['destinationWalletId'])}';
    }
    final income = r.isSalary || r.itemType == 'actual-income' || r.e.type == 'income' || r.itemType == 'income';
    if (!income) return name;
    final base = r.itemType == 'actual-income'
        ? 'income • actual credited'
        : r.isSalary
            ? (r.isActual ? 'salary • credited' : 'salary • planned')
            : '${(r.itemType.isEmpty ? 'planned' : r.itemType).replaceFirst('-', ' ')} ${r.isActual ? '• actual' : '• planned'}';
    return '$base • $name';
  }

  Widget _tag(String text, Color fg, Color bg, Color border, {WebIconData? icon, FontWeight weight = FontWeight.w600}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(4)),
      child: Text(text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.inter(fontSize: 11, fontWeight: weight, height: 1.3, color: fg)),
    );
  }

  List<Widget> _tags(AppPalette p, _Row r) {
    const red = Color(0xFFEF4444), amber = Color(0xFFD97706);
    final originalDay = r.e.raw['originalDay'];
    return [
      if (r.isTransfer)
        _tag('Transfer', p.accent, const Color(0x1F6366F1), const Color(0x406366F1), icon: WebIcons.arrowRightLeft),
      if (r.isGoal) _tag('Goal', const Color(0xFF8B5CF6), const Color(0x1A8B5CF6), const Color(0x408B5CF6), icon: WebIcons.target),
      if (r.isPending) _tag('Pending', red, const Color(0x1FEF4444), const Color(0x47EF4444), weight: FontWeight.w700),
      if (r.isSalary && r.isActual)
        _tag('Credited', p.good, p.good.withValues(alpha: 0.12), p.good.withValues(alpha: 0.25), icon: WebIcons.check),
      if (r.isPaid && originalDay != null && originalDay != r.e.day && !r.isPending)
        _tag('Orig Day $originalDay', p.textMuted, p.surfaceSubtle, p.border),
      if (r.isPlanned && r.isOverdue)
        _tag('Overdue', red, const Color(0x1FEF4444), const Color(0x47EF4444), icon: WebIcons.alertTriangle, weight: FontWeight.w700),
      if (r.isPlanned && r.isDue) _tag('Due', amber, const Color(0x1FF59E0B), const Color(0x47F59E0B), icon: WebIcons.calendar),
      if (r.isPlanned && !r.isOverdue && !r.isDue) _tag('Upcoming', p.textMuted, p.surfaceSubtle, p.border, weight: FontWeight.w500),
      if (!r.isPlanned && !r.isTransfer && !r.isSalary && (r.isActual || r.isPaid || r.e.status == 'successful'))
        _tag('Settled', p.textMuted, p.surfaceSubtle, p.border),
    ].map((t) => Padding(padding: const EdgeInsets.only(left: 6), child: t)).toList();
  }

  /// A row laid out like the Transactions list: title and tags, one muted
  /// caption line (account · balance), amount on the right.
  Widget _row(AppPalette p, _Row r) {
    final selected = widget.selectedDay == r.e.day;
    final transferAmount = (num.tryParse('${r.e.raw['transferAmount']}') ?? 0).round();
    final (amount, amountColour) = r.isTransfer && widget.accountName == null
        ? (formatCurrency(transferAmount, symbol: widget.currencySymbol), p.accent)
        : r.e.amount > 0
            ? ('+${formatCurrency(r.e.amount, symbol: widget.currencySymbol)}', p.goodInk)
            : (formatCurrency(r.e.amount, symbol: widget.currencySymbol), p.text);
    final balance = '${r.isBreach ? 'below floor · ' : ''}bal ${formatCurrency(r.e.runningBalance, symbol: widget.currencySymbol)}';
    final balanceColour = r.isBreach ? p.bad : (r.isNearFloor ? p.warn : p.textMuted);
    final rowBg = selected ? p.surfaceHover : (r.isBreach ? p.badSubtle : null);

    return Material(
      color: rowBg ?? Colors.transparent,
      child: InkWell(
        onTap: () => widget.onSelectDay?.call(selected ? null : r.e.day),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 58),
          child: Row(children: [
            if (r.isPlanned && widget.onPay != null)
              MinTap(
                child: Semantics(
                  button: true,
                  label: 'Mark as Paid (Settle)',
                  excludeSemantics: true,
                  onTap: () => widget.onPay!(r.e),
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: () => widget.onPay!(r.e),
                    child: Container(
                      width: 22,
                      height: 22,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(color: r.isOverdue ? p.bad : (r.isDue ? p.warn : p.borderStrong), width: 1.5),
                      ),
                    ),
                  ),
                ),
              )
            else
              const SizedBox(width: 14),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Flexible(
                      child: Text(r.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
                    ),
                    for (final t in _tags(p, r)) Flexible(child: t),
                  ]),
                  const SizedBox(height: 2),
                  Text.rich(
                    TextSpan(children: [
                      TextSpan(text: '${_accountLine(r)} · '),
                      TextSpan(text: balance, style: TextStyle(color: balanceColour, fontWeight: r.isBreach ? FontWeight.w600 : null)),
                    ]),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 12, color: p.textMuted),
                  ),
                ]),
              ),
            ),
            const SizedBox(width: 10),
            Text(amount, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: amountColour)),
            if (widget.onEdit != null && r.e.transactionId != null)
              IconButton(
                tooltip: 'Edit entry',
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                onPressed: () => widget.onEdit!(r.e),
                icon: WebIcon(WebIcons.edit, size: 13, color: p.textMuted),
              )
            else
              const SizedBox(width: 14),
          ]),
        ),
      ),
    );
  }
}

/// Web's getRelativeDateBadge: Today, Tomorrow, Yesterday, "In 3 days", "In 2w", "4d ago", "2w ago" (up to four weeks).
String? relativeDateBadge(String date, String today) {
  final a = DateTime.tryParse(date), b = DateTime.tryParse(today);
  if (a == null || b == null) return null;
  final diff = DateTime.utc(a.year, a.month, a.day).difference(DateTime.utc(b.year, b.month, b.day)).inDays;
  if (diff == 0) return 'Today';
  if (diff == 1) return 'Tomorrow';
  if (diff == -1) return 'Yesterday';
  if (diff > 1 && diff <= 7) return 'In $diff days';
  if (diff > 7 && diff <= 28) return 'In ${(diff / 7).round()}w';
  if (diff < -1 && diff >= -7) return '${-diff}d ago';
  if (diff < -7 && diff >= -28) return '${(-diff / 7).round()}w ago';
  return null;
}
