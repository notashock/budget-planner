import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../engine/currency.dart';
import '../engine/places.dart';
import '../modals/cancel_with_undo.dart';
import '../modals/mark_paid_modal.dart';
import '../modals/reclassify_held_lent_sheet.dart';
import '../modals/unified_entry_modal.dart';
import '../models/account.dart';
import '../models/simulation.dart';
import '../models/transaction.dart';
import '../providers/budget_provider.dart';
import '../services/link_service.dart';
import '../services/place_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'confirm_dialog.dart';
import 'haptics.dart';
import 'min_tap.dart';
import 'springs.dart';
import 'web_icons.dart';

/// What a transaction's card opens to: the details its row has no room for,
/// and what can be done to it.
///
/// Given a [transaction] (Transactions tab), a [timelineEvent] (Plan
/// timeline) or both. A timeline event is resolved to its transaction through
/// `transactionId`, so it gets the same labels and actions; only events with no
/// transaction behind them (the planned salary) are shown from the event
/// alone, read-only.
class TransactionDetails extends StatelessWidget {
  final Transaction? transaction;
  final TimelineEvent? timelineEvent;
  final String currencySymbol;

  /// Only to look at: no actions (today's entries on Plan).
  final bool viewOnly;

  /// Cancels a plan in place of the plain cancel, for a list that hides the row at once.
  final VoidCallback? onCancelPlan;

  /// Moves an entry (this one or one of its refunds) to Held & Lent, if it can be.
  final void Function(Transaction)? onMove;

  /// What the balance after a [timelineEvent] is of, and whether it is too low.
  final String balanceLabel;
  final bool belowMinimum;

  /// Space at its sides.
  final double inset;

  const TransactionDetails({
    super.key,
    this.transaction,
    this.timelineEvent,
    this.currencySymbol = kDefaultCurrencySymbol,
    this.viewOnly = false,
    this.onCancelPlan,
    this.onMove,
    this.balanceLabel = 'Balance after',
    this.belowMinimum = false,
    this.inset = 14,
  });

  static String _accountLabel(Account? a) {
    if (a == null) return 'No account';
    final kind = switch (a.kind) {
      AccountKind.bank => 'Bank',
      AccountKind.wallet => 'Wallet',
      AccountKind.cash => 'Cash',
      AccountKind.creditCard => 'Card',
    };
    return '${a.name} ($kind)';
  }

  static String _dateLabel(String iso) {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    final parts = iso.split('-');
    if (parts.length != 3) return iso;
    final m = int.tryParse(parts[1]) ?? 0;
    return '${int.tryParse(parts[2]) ?? parts[2]} ${m >= 1 && m <= 12 ? months[m - 1] : m} ${parts[0]}';
  }

  @override
  Widget build(BuildContext context) {
    final budget = context.read<BudgetProvider>();
    context.select<BudgetProvider, Object>((b) => (b.viewState, b.isSaving));
    final event = timelineEvent;
    Transaction? tx = transaction;
    if (tx == null && event?.transactionId != null) {
      for (final t in budget.transactionModels) {
        if (t.id == event!.transactionId) {
          tx = t;
          break;
        }
      }
    }
    final view = tx != null
        ? _DetailView.ofTransaction(tx, budget)
        : _DetailView.ofEvent(event!);
    return _build(context, budget, view, tx, runningBalance: event?.runningBalance);
  }

  Widget _build(BuildContext context, BudgetProvider budget, _DetailView v, Transaction? tx, {int? runningBalance}) {
    final p = context.palette;
    final moved = v.flow == MoneyFlow.moved;
    final actions = [
      if (v.editable != null)
        _action(
          key: const ValueKey('edit-transaction'),
          label: 'Edit',
          icon: WebIcons.edit,
          ink: p.text,
          fill: p.surfaceSubtle,
          onPressed: () => openEditTransaction(context, v.editable!),
        ),
      if (v.payable != null)
        _action(
          key: const ValueKey('detail-mark-paid'),
          label: 'Mark as paid',
          icon: WebIcons.check,
          ink: p.goodInk,
          fill: p.goodSubtle,
          onPressed: () => showModalBottomSheet<void>(
            context: context,
            isScrollControlled: true,
            backgroundColor: Colors.transparent,
            builder: (_) => MarkPaidModal(transaction: v.payable!),
          ),
        ),
      if (onMove != null && tx != null && canMoveToHeldLent(tx))
        _action(
          key: const ValueKey('detail-move'),
          label: 'Move to Held & Lent',
          icon: WebIcons.arrowRightLeft,
          ink: p.text,
          fill: p.surfaceSubtle,
          onPressed: () => onMove!(tx),
        ),
      if (v.remove != null)
        _action(
          key: const ValueKey('detail-remove'),
          label: v.isPlanned ? 'Cancel payment' : 'Delete',
          icon: v.isPlanned ? WebIcons.x : WebIcons.trash,
          ink: p.badInk,
          fill: p.badSubtle,
          onPressed: budget.isSaving ? null : () => _remove(context, budget, v),
        ),
    ];

    return Padding(
      // The buttons' tap areas reach past their circles, into the padding
      padding: EdgeInsets.fromLTRB(inset, 0, inset, actions.isNotEmpty && !viewOnly ? 6 : 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const SizedBox(height: 12),
        _row(p, 'Type', v.kindLabel, key: const ValueKey('detail-kind')),
        _row(p, 'Date', v.dateLabel),
        if (moved) ...[
          _row(p, 'From', v.sourceLabel),
          _row(p, 'To', v.destinationLabel),
        ] else ...[
          _row(p, 'Category', v.category),
          _row(p, 'Account', v.accountLabel),
        ],
        if (v.place case final place?)
          place.hasCoordinates ? _rowOf(p, 'Place', _PlaceLink(place)) : _row(p, 'Place', place.name),
        if (v.note != null) _row(p, 'Note', v.note!),
        _row(p, 'Status', v.statusLabel, ink: v.isPlanned ? p.warnInk : p.goodInk),
        if (runningBalance != null && runningBalance != 0)
          _row(p, balanceLabel, '${formatCurrency(runningBalance, symbol: currencySymbol)}${belowMinimum ? ' · below minimum' : ''}',
              ink: belowMinimum ? p.badInk : null),
        if (v.refunds.isNotEmpty) ...[
          _row(p, 'Amount paid', formatCurrency(tx!.amount, symbol: currencySymbol)),
          _RefundRows(v.refunds, currencySymbol: currencySymbol, viewOnly: viewOnly, onMove: onMove),
        ],
        if (actions.isNotEmpty && !viewOnly) ...[
          Transform.translate(
            offset: const Offset((MinTap.size - 36) / 2, 0),
            child: Row(mainAxisAlignment: MainAxisAlignment.end, children: actions),
          ),
        ],
      ]),
    );
  }

  Future<void> _remove(BuildContext context, BudgetProvider budget, _DetailView v) async {
    final messenger = ScaffoldMessenger.of(context);
    if (v.payable != null) {
      // A plan is cancelled at once, with Undo in the message
      onCancelPlan != null ? onCancelPlan!() : await cancelWithUndo(context, v.payable!);
      return;
    }
    final confirmed = await confirmDestructive(
      context,
      title: v.flow == MoneyFlow.moved ? 'Delete this transfer?' : 'Delete this transaction?',
      message: 'Account balances will be recalculated. This can\'t be undone.',
    );
    if (!confirmed) return;
    try {
      await v.remove!(budget);
      Haptics.confirm();
    } catch (e) {
      Haptics.reject();
      messenger.showSnackBar(SnackBar(content: Text('Failed: $e')));
    }
  }

  /// Only the icon is drawn, small to look at and full size to tap; [label] is
  /// its name for screen readers and on a long press.
  Widget _action({
    required Key key,
    required String label,
    required WebIconData icon,
    required Color ink,
    required Color fill,
    required VoidCallback? onPressed,
  }) =>
      Tooltip(
        message: label,
        child: Semantics(
          button: true,
          enabled: onPressed != null,
          child: InkWell(
            key: key,
            customBorder: const CircleBorder(),
            onTap: onPressed,
            child: MinTap(
              child: Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(shape: BoxShape.circle, color: fill),
                child: WebIcon(icon, size: 17, color: ink),
              ),
            ),
          ),
        ),
      );

  Widget _row(AppPalette p, String label, String value, {Color? ink, Key? key}) => _rowOf(
        p,
        label,
        Text(value,
            key: key,
            textAlign: TextAlign.right,
            style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w500, color: ink ?? p.text)),
      );

  Widget _rowOf(AppPalette p, String label, Widget value) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
          const SizedBox(width: 16),
          Expanded(child: value),
        ]),
      );
}

/// A spend's refunds, under the amount paid in its open card. Each opens to its
/// own details, one at a time (web components/RefundRows.jsx).
class _RefundRows extends StatefulWidget {
  const _RefundRows(this.refunds, {required this.currencySymbol, required this.viewOnly, this.onMove});
  final List<Transaction> refunds;
  final String currencySymbol;
  final bool viewOnly;
  final void Function(Transaction)? onMove;

  @override
  State<_RefundRows> createState() => _RefundRowsState();
}

class _RefundRowsState extends State<_RefundRows> {
  String? _open;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final budget = context.read<BudgetProvider>();
    return Padding(
      padding: const EdgeInsets.only(left: 16, bottom: 4),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        for (final r in widget.refunds) ...[
          Divider(height: 1, thickness: 1, color: p.border),
          Semantics(
            expanded: _open == r.id,
            child: InkWell(
              key: ValueKey('refund-${r.id}'),
              onTap: () => setState(() => _open = _open == r.id ? null : r.id),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(r.name.isEmpty ? 'Refund' : r.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w500, color: p.textSecondary)),
                      const SizedBox(height: 2),
                      Text([formatDisplayDate(r.date), ?budget.accountForEntry(r.accountId)?.name].join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
                    ]),
                  ),
                  const SizedBox(width: 12),
                  Text('+${formatCurrency(r.amount.abs(), symbol: widget.currencySymbol)}',
                      style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.goodInk)),
                ]),
              ),
            ),
          ),
          FoldOpen(
            reveal: true,
            child: _open == r.id
                ? TransactionDetails(
                    transaction: r, currencySymbol: widget.currencySymbol, viewOnly: widget.viewOnly, onMove: widget.onMove, inset: 0)
                : null,
          ),
        ],
      ]),
    );
  }
}

/// A place whose coordinates were saved, linked to Google Maps. An entry saved
/// with bare coordinates for a name has the name looked up here.
class _PlaceLink extends StatefulWidget {
  const _PlaceLink(this.place);
  final EntryPlace place;

  @override
  State<_PlaceLink> createState() => _PlaceLinkState();
}

class _PlaceLinkState extends State<_PlaceLink> {
  late String _text;

  @override
  void initState() {
    super.initState();
    _name();
  }

  @override
  void didUpdateWidget(_PlaceLink old) {
    super.didUpdateWidget(old);
    final a = old.place, b = widget.place;
    if (a.name != b.name || a.lat != b.lat || a.lng != b.lng) _name();
  }

  void _name() {
    final place = widget.place;
    _text = place.name;
    if (!isCoordsLabel(place.name)) return;
    _text = 'Finding place…';
    const PlaceService().nameOf(place.lat!, place.lng!).then((name) {
      if (mounted && place.lat == widget.place.lat && place.lng == widget.place.lng) setState(() => _text = name ?? 'View on map');
    });
  }

  Future<void> _open() async {
    final messenger = ScaffoldMessenger.of(context);
    if (!await openLink(mapLink(widget.place.lat!, widget.place.lng!))) {
      messenger.showSnackBar(const SnackBar(content: Text('Could not open Google Maps.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Align(
      alignment: Alignment.centerRight,
      child: Tooltip(
        message: 'Open in Google Maps',
        child: Semantics(
          link: true,
          child: InkWell(
            key: const ValueKey('detail-map'),
            onTap: _open,
            // As wide as its longest line, so the pin stays beside a name on two lines
            child: Row(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(
                padding: const EdgeInsets.only(top: 2, right: 5),
                child: WebIcon(WebIcons.mapPin, size: 14, color: p.accent),
              ),
              Flexible(
                child: Text(_text,
                    textAlign: TextAlign.right,
                    textWidthBasis: TextWidthBasis.longestLine,
                    style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w500, color: p.accent)
                        .copyWith(decoration: TextDecoration.underline, decorationColor: p.accent)),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}

/// What the card shows, worked out once from whichever input it was given.
class _DetailView {
  final String kindLabel;
  final MoneyFlow flow;
  final String? note;
  final String dateLabel;
  final String category;

  /// Optional place tag, shown as its own row when set.
  final EntryPlace? place;
  final String accountLabel;
  final String sourceLabel;
  final String destinationLabel;
  final String statusLabel;

  /// What came back of a spend, listed under the amount paid.
  final List<Transaction> refunds;
  final bool isPlanned;

  /// Set when the transaction can be edited in the entry sheet.
  final Transaction? editable;

  /// Set when it is a planned bill that can be marked paid.
  final Transaction? payable;

  /// Deletes it (a planned bill is cancelled through [payable]); null when there is nothing to remove.
  final Future<void> Function(BudgetProvider budget)? remove;

  const _DetailView({
    required this.kindLabel,
    required this.flow,
    this.note,
    required this.dateLabel,
    this.category = 'General',
    this.place,
    this.accountLabel = 'No account',
    this.sourceLabel = 'Source Account',
    this.destinationLabel = 'Destination Account',
    required this.statusLabel,
    this.refunds = const [],
    this.isPlanned = false,
    this.editable,
    this.payable,
    this.remove,
  });

  factory _DetailView.ofTransaction(Transaction t, BudgetProvider budget) {
    final kindLabel = t.holdingLabel ?? switch (t.kind) {
      TxKind.expense => 'Spend',
      TxKind.refund => 'Refund',
      TxKind.income => 'Income',
      TxKind.transfer => 'Transfer',
      TxKind.passThroughIn => 'Held or lent, money in',
      TxKind.passThroughOut => 'Held or lent, money out',
    };
    final status = switch (t.status) {
      TxStatus.cancelled => 'Cancelled',
      TxStatus.successful => 'Paid',
      TxStatus.planned => switch (t.schedule) {
          TxSchedule.overdue => 'Planned · Overdue',
          TxSchedule.due => 'Planned · Due soon',
          _ => 'Planned',
        },
    };
    final cancelled = t.status == TxStatus.cancelled;
    final canEdit = canEditTransaction(t);
    return _DetailView(
      kindLabel: kindLabel,
      flow: t.flow,
      note: t.note.isEmpty || t.note == t.name ? null : t.note,
      dateLabel: [
        TransactionDetails._dateLabel(t.isPlanned ? t.dueDate : t.date),
        if (!t.isPlanned) formatEntryTime(t.date, t.loggedAt),
      ].where((s) => s.isNotEmpty).join(', '),
      category: t.category,
      place: t.location == null ? null : EntryPlace.of(t),
      accountLabel: TransactionDetails._accountLabel(budget.accountForEntry(t.accountId)),
      sourceLabel: TransactionDetails._accountLabel(budget.accountForEntry(t.accountId)),
      destinationLabel: TransactionDetails._accountLabel(budget.accountForEntry(t.destinationAccountId)),
      statusLabel: status,
      refunds: budget.transactionLists.refunds.refundsOf(t),
      isPlanned: t.isPlanned,
      editable: canEdit ? t : null,
      payable: t.isPlanned ? t : null,
      // The server removes a transfer's linked transfer record with its transaction.
      remove: cancelled ? null : (b) => b.deleteTransaction(t.id),
    );
  }

  /// An event with no transaction behind it (e.g. the planned salary): read-only.
  factory _DetailView.ofEvent(TimelineEvent e) => _DetailView(
        kindLabel: e.amount >= 0 ? 'Income' : 'Spend',
        flow: e.amount >= 0 ? MoneyFlow.moneyIn : MoneyFlow.moneyOut,
        note: e.description == null || e.description!.isEmpty || e.description == e.name ? null : e.description,
        dateLabel: e.date.isNotEmpty ? TransactionDetails._dateLabel(e.date) : 'Day ${e.day}',
        category: e.category ?? 'General',
        statusLabel: e.isPaid ? 'Paid' : 'Planned',
        isPlanned: !e.isPaid,
      );
}

/// Transfers are deleted and logged again, held/lent rows are edited from the
/// person, and a cancelled row is final: only the rest can be edited.
bool canEditTransaction(Transaction t) =>
    t.status != TxStatus.cancelled && !t.isPassThrough && t.kind != TxKind.transfer;

/// The entry sheet, filled from [t] (an open card and swipe-to-edit).
Future<void> openEditTransaction(BuildContext context, Transaction t) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => UnifiedEntryModal(
        initialType: t.isPlanned
            ? EntryType.item
            : t.isHoldingMove
            ? EntryType.invest
            : (t.kind == TxKind.income ? EntryType.income : EntryType.transaction),
        initialTransaction: t,
      ),
    );
