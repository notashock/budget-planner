// The Plan page's day-by-day list, drawn like web's TimelineList
// (apps/web/src/components/TimelineList.jsx; sizes measured at 393 px).
import 'package:flutter/material.dart';

import '../engine/plan_insights.dart';
import '../engine/engine.dart';
import '../models/refund_links.dart';
import '../models/transaction.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'cancel_plan_button.dart';
import 'min_tap.dart';
import 'web_icons.dart';
import 'expanding_card.dart';
import 'motion.dart';
import 'springs.dart';
import 'transaction_details.dart';

class TimelineListWidget extends StatefulWidget {
  final SimulationResult simulation;
  final int safetyFloor;
  final int? currentDay;

  /// The month's first and last dates (yyyy-mm-dd). While today falls between
  /// them the timeline lists only today's entries; other months list every day
  /// (web's todayOnly).
  final String? periodStart, periodEnd;

  /// The events to list, when not the simulation's own (an account's view).
  final List<TimelineEvent>? events;
  final String currencySymbol;

  /// Which refund belongs to which spend: a spend shows its net amount, with its
  /// refunds under it.
  final RefundLinks? refunds;

  /// Account id → name, for the account line under each entry.
  final Map<String, String> accountNames;

  /// Credit card id → what is owed on it but not billed yet.
  final Map<String, int> cardUnbilled;

  /// The account the page is filtered to, if any (shown above the list).
  final String? accountName;
  final bool accountIsWallet;

  /// Set on a card's page, where the day totals are its spending: paying its
  /// bill is not spending.
  final String? cardId;
  final void Function(TimelineEvent event)? onPay;
  final void Function(TimelineEvent event)? onEdit;

  /// The action of a planned row's ✕, or null when that event can't be
  /// cancelled in one tap. Such a row has ✕ in place of the pencil; its open
  /// card has Edit.
  final VoidCallback? Function(TimelineEvent event)? cancelFor;

  const TimelineListWidget({
    super.key,
    required this.simulation,
    required this.safetyFloor,
    this.currentDay,
    this.periodStart,
    this.periodEnd,
    this.events,
    this.currencySymbol = kDefaultCurrencySymbol,
    this.refunds,
    this.accountNames = const {},
    this.cardUnbilled = const {},
    this.accountName,
    this.accountIsWallet = false,
    this.cardId,
    this.onPay,
    this.onEdit,
    this.cancelFor,
  });

  @override
  State<TimelineListWidget> createState() => _TimelineListWidgetState();
}

/// One timeline entry with web's derived flags.
class _Row {
  _Row(this.e, String today, int? currentDay, int floor, {this.refund, int? net}) : amount = refund?.amount.abs() ?? (net == null ? e.amount : 0 - net) {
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
    isCredit = amount > 0 || isSalary;
    isWallet = r['walletId'] != null || e.accountType == 'wallet' || r['sourceType'] == 'wallet';
    isBreach = refund == null && e.runningBalance < floor;
    isNearFloor = refund == null && !isBreach && floor > 0 && e.runningBalance <= floor * 1.15;
  }

  final TimelineEvent e;

  /// Set on a refund listed under its spend, on the spend's day.
  final Transaction? refund;

  /// What the row shows: net of refunds on a spend.
  final int amount;
  late final String itemType;
  late final bool isTransfer, isSalary, isActual, isPaid, isPending, isGoal, isPlanned, isOverdue, isDue;
  late final bool isCredit, isWallet, isBreach, isNearFloor;

  /// The same entry across reloads: events have no id of their own.
  String get id => '${e.transactionId ?? '${e.type}-$label'}@${e.date}';

  String get label => refund?.name ?? (e.raw['label'] ?? e.name).toString();
}

class _TimelineListWidgetState extends State<TimelineListWidget> {
  /// The card that is open, one at a time.
  String? _open;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final now = DateTime.now();
    String two(int n) => n.toString().padLeft(2, '0');
    final today = '${now.year}-${two(now.month)}-${two(now.day)}';
    // The simulation's days are sparse (only days with entries), so use the month's own dates.
    final start = widget.periodStart, end = widget.periodEnd;
    final todayOnly = start != null && end != null && start.compareTo(today) <= 0 && today.compareTo(end) <= 0;
    final events = widget.events ?? widget.simulation.allEvents;
    final rows = _nest([
      for (final e in events)
        if (!todayOnly || e.date == today) e,
    ], events, today);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (widget.accountName != null) ...[
          _header(p),
          const SizedBox(height: 10),
        ],
        if (rows.isNotEmpty)
          _list(p, rows, today, canEdit: !todayOnly) // today's entries are for viewing
        else if (todayOnly)
          _empty(p, 'Nothing today')
        else
          _empty(p, 'No Timeline Events',
              widget.accountName != null
                  ? 'No timeline events recorded for ${widget.accountName} this month.'
                  : 'No timeline events generated for this month.'),
      ],
    );
  }

  /// The rows of [shown], each refund under its spend whichever day or month it
  /// came on. One whose spend is not shown keeps its own place.
  List<_Row> _nest(List<TimelineEvent> shown, List<TimelineEvent> all, String today) {
    _Row row(TimelineEvent e, {Transaction? refund, int? net}) =>
        _Row(e, today, widget.currentDay, widget.safetyFloor, refund: refund, net: net);
    final links = widget.refunds;
    if (links == null) return [for (final e in shown) row(e)];
    final byId = {for (final e in all) if (e.transactionId != null) e.transactionId!: e};
    final listed = {for (final e in shown) e.transactionId};
    final rows = <_Row>[];
    for (final e in shown) {
      final tx = links.find(e.transactionId);
      if (tx != null && RefundLinks.isLinked(tx) && listed.contains(tx.refundTargetTransactionId)) continue;
      final refunds = tx == null ? const <Transaction>[] : links.refundsOf(tx);
      rows.add(row(e, net: refunds.isEmpty ? null : links.netAmount(tx!)));
      for (final r in refunds) {
        rows.add(row(_onDayOf(e, byId[r.id], r), refund: r));
      }
    }
    return rows;
  }

  /// A refund's own event moved to its spend's day. One from another month has
  /// none here: the account it was paid to is all its row needs.
  TimelineEvent _onDayOf(TimelineEvent spend, TimelineEvent? own, Transaction refund) => TimelineEvent(
        id: refund.id,
        transactionId: refund.id,
        date: spend.date,
        day: spend.day,
        type: own?.type ?? 'transaction',
        name: refund.name,
        amount: refund.amount.abs(),
        runningBalance: own?.runningBalance ?? 0,
        accountId: refund.accountId,
        category: refund.category,
        isPaid: true,
        raw: own?.raw ?? {'isActual': true, 'bankAccountId': refund.accountId},
      );

  Widget _header(AppPalette p) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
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
            Text(' • Minimum ${formatCurrency(widget.safetyFloor, symbol: widget.currencySymbol)}',
                style: AppTypography.inter(fontSize: 11, color: p.textMuted)),
        ]),
      ),
    );
  }

  Widget _empty(AppPalette p, String title, [String? body]) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
        child: Column(children: [
          WebIcon(WebIcons.calendar, size: 24, color: p.textMuted),
          const SizedBox(height: 8),
          Text(title, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text)),
          if (body != null) ...[
            const SizedBox(height: 4),
            Text(body, textAlign: TextAlign.center, style: AppTypography.inter(fontSize: 13, color: p.textSecondary)),
          ],
        ]),
      );

  /// Drawn like the Transactions list: a small caps day header over each
  /// day's own rounded group, rows with a hairline between them.
  Widget _list(AppPalette p, List<_Row> rows, String today, {required bool canEdit}) {
    final days = <String, List<_Row>>{};
    for (final r in rows) {
      (days[r.e.date] ??= []).add(r);
    }
    final children = <Widget>[];
    final seen = <String>{};
    var n = 0;
    for (final MapEntry(key: date, value: items) in days.entries) {
      final cardId = widget.cardId;
      final net = items.fold<int>(0, (a, r) => cardId == null || isCardSpending(r.e, cardId) ? a + (r.refund == null ? r.amount : 0) : a); // the spend's net already has its refunds
      children.add(KeyedSubtree(key: ValueKey('day-$date'), child: _dayHeader(p, date, (net: net, count: items.where((r) => r.refund == null).length), today)));
      for (final (j, r) in items.indexed) {
        var key = r.id;
        while (!seen.add(key)) {
          key = '$key+'; // two alike on one day
        }
        final e = r.e;
        children.add(FadeSlideIn(
          key: ValueKey(key),
          index: n++,
          child: ExpandingCard(
            first: j == 0,
            last: j == items.length - 1,
            joined: j + 1 < items.length && items[j + 1].refund != null,
            glow: Object.hash(r.label, r.amount, e.category, e.accountId),
            details: r.id == _open
                ? TransactionDetails(
                    transaction: r.refund,
                    timelineEvent: e,
                    currencySymbol: widget.currencySymbol,
                    balanceLabel: widget.accountName == null ? 'Total after' : 'Balance after',
                    belowMinimum: r.isBreach,
                    // Today's list is for viewing; its planned rows can still be paid or cancelled
                    viewOnly: !canEdit && !r.isPlanned,
                  )
                : null,
            child: _row(p, r, canEdit: canEdit),
          ),
        ));
      }
      children.add(SizedBox(key: ValueKey('gap-$date'), height: 10));
    }
    // Another month or account is another list, not an edit of this one
    return MotionList(key: ValueKey((widget.periodStart, widget.accountName)), children: children);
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
        (raw['isCardSpend'] == true ? widget.accountNames['${raw['cardAccountId']}'] ?? 'Credit card' : null) ??
        widget.accountNames[(raw['bankAccountId'] ?? raw['walletId'] ?? r.e.accountId ?? '').toString()] ??
        (r.isWallet ? 'Wallet' : 'Bank Account');
    if (r.refund case final refund?) {
      return '${widget.accountNames[refund.accountId] ?? name} · ${formatDisplayDate(refund.date)}';
    }
    if (r.isTransfer) {
      String n(Object? id) => widget.accountNames['${id ?? ''}'] ?? 'Account';
      return '${n(raw['sourceBankAccountId'] ?? raw['sourceWalletId'])} → '
          '${n(raw['destinationBankAccountId'] ?? raw['destinationWalletId'])}';
    }
    return name;
  }

  /// What the entry's own account holds after it. On credit card spending, what
  /// is unbilled on the card now. A transfer names both accounts, so no single
  /// balance fits it.
  String? _balance(_Row r) {
    if (r.refund != null) return null; // its line names the account and the day it came
    final raw = r.e.raw;
    String money(num v) => formatCurrency(v.round(), symbol: widget.currencySymbol);
    if (raw['isCardSpend'] == true) {
      final owed = widget.cardUnbilled['${raw['cardAccountId']}'];
      return owed == null ? null : '${money(owed)} unbilled';
    }
    if (widget.accountName != null) return money(r.e.runningBalance);
    if (r.isTransfer) return null;
    return money(raw['accountBalanceAfter'] as num? ?? r.e.runningBalance);
  }

  /// A row laid out like the Transactions list: title, one muted caption
  /// line (account · balance), amount on the right. Status, dates and the rest
  /// are inside the card.
  Widget _row(AppPalette p, _Row r, {required bool canEdit}) {
    final open = r.id == _open;
    final cancel = r.isPlanned ? widget.cancelFor?.call(r.e) : null;
    final transferAmount = (num.tryParse('${r.e.raw['transferAmount']}') ?? 0).round();
    final (amount, amountColour) = r.isTransfer && widget.accountName == null
        ? (formatCurrency(transferAmount, symbol: widget.currencySymbol), p.textSecondary)
        : r.amount > 0
            ? ('+${formatCurrency(r.amount, symbol: widget.currencySymbol)}', p.goodInk)
            : (formatCurrency(r.amount, symbol: widget.currencySymbol), p.text);
    final balance = _balance(r);
    final own = widget.accountName != null || r.e.raw['accountBalanceAfter'] == null; // the balance the minimum is about
    final balanceColour = own && r.isBreach ? p.bad : (own && r.isNearFloor ? p.warn : p.textMuted);
    final caption = AppTypography.inter(fontSize: 12, color: p.textMuted);

    return Material(
      color: r.isBreach ? p.badSubtle : Colors.transparent,
      child: InkWell(
        onTap: () => setState(() => _open = open ? null : r.id),
        child: Semantics(
          expanded: open,
          child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 58),
          child: Row(children: [
            if (r.isPlanned && widget.onPay != null)
              MinTap(
                child: Semantics(
                  button: true,
                  label: 'Mark paid',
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
              SizedBox(width: r.refund == null ? 14 : 30),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(r.label,
                      maxLines: open ? 4 : 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.inter(
                          fontSize: r.refund == null ? 15 : 14,
                          fontWeight: FontWeight.w500,
                          color: r.refund == null ? p.text : p.textSecondary)),
                  const SizedBox(height: 2),
                  Row(children: [
                    Flexible(
                      child: ConstrainedBox(
                        constraints: BoxConstraints(maxWidth: balance == null ? double.infinity : 110),
                        child: Text(_accountLine(r), maxLines: 1, overflow: TextOverflow.ellipsis, style: caption),
                      ),
                    ),
                    if (balance != null)
                      Text(' · $balance',
                          maxLines: 1, style: caption.copyWith(color: balanceColour, fontWeight: own && r.isBreach ? FontWeight.w600 : null)),
                  ]),
                ]),
              ),
            ),
            const SizedBox(width: 10),
            Text(amount, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: amountColour)),
            if (cancel != null)
              CancelPlanButton(name: r.label, onPressed: cancel)
            else if (canEdit && widget.onEdit != null && r.e.transactionId != null)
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
