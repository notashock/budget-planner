import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../engine/engine.dart';
import '../theme/app_menu.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../theme/app_tokens.dart';
import '../modals/cancel_with_undo.dart';
import '../modals/mark_paid_modal.dart';
import '../modals/pay_with_undo.dart';
import '../modals/reclassify_held_lent_sheet.dart';
import '../models/refund_links.dart';
import '../models/transaction.dart';
import '../models/transaction_lists.dart';
import '../widgets/add_button_scroll.dart';
import '../widgets/cancel_plan_button.dart';
import '../widgets/expanding_card.dart';
import '../widgets/min_tap.dart';
import '../widgets/segmented_pill.dart';
import '../widgets/springs.dart';
import '../widgets/transaction_details.dart';
import '../widgets/web_icons.dart';
import '../widgets/swipe_row.dart';
import '../widgets/motion.dart';
import '../widgets/glass.dart';

/// Web's sort options (TransactionsScreen.jsx SORT_OPTIONS).
enum TxSort { recent, oldest, amountDesc, amountAsc }

const _sortLabels = {
  TxSort.recent: 'Most recent',
  TxSort.oldest: 'Oldest first',
  TxSort.amountDesc: 'Amount: high to low',
  TxSort.amountAsc: 'Amount: low to high',
};

/// Planned "Status" filter: null is "All statuses", TxSchedule.planned is "Planned".
const _statusLabels = {null: 'All statuses', TxSchedule.due: 'Due', TxSchedule.overdue: 'Overdue', TxSchedule.planned: 'Planned'};

/// How the Transactions list is sorted and filtered, shared by the header's menu and the screen.
class TxFilters extends ChangeNotifier {
  bool planned = false;
  String? accountId;
  TxSchedule? status;
  TxSort sort = TxSort.recent;

  /// Something other than the plain list is showing. Status only counts on Planned.
  bool get active => sort != TxSort.recent || accountId != null || (planned && status != null);

  void update({bool? planned, String? accountId, bool clearAccount = false, TxSchedule? status, bool clearStatus = false, TxSort? sort}) {
    if (planned != null) this.planned = planned;
    if (accountId != null || clearAccount) this.accountId = accountId;
    if (status != null || clearStatus) this.status = status;
    if (sort != null) this.sort = sort;
    notifyListeners();
  }
}

/// The header's round button: sort order and filters in one menu (web's
/// SortFilterMenu). It is tinted while anything is set.
class TxFilterMenu extends StatelessWidget {
  const TxFilterMenu({super.key, required this.filters});

  final TxFilters filters;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return ListenableBuilder(
      listenable: filters,
      builder: (context, _) => AppMenuButton(
        key: const ValueKey('tx-filter-menu'),
        tooltip: 'Sort and filter',
        entries: () => [
          AppMenuGroup('Sort', [
            for (final e in _sortLabels.entries)
              AppMenuItem(e.value, checked: filters.sort == e.key, onTap: () => filters.update(sort: e.key)),
          ]),
          AppMenuGroup('Account', [
            AppMenuItem('All accounts', checked: filters.accountId == null, onTap: () => filters.update(clearAccount: true)),
            for (final e in context.read<BudgetProvider>().accountNamesById.entries)
              AppMenuItem(e.value, checked: filters.accountId == e.key, onTap: () => filters.update(accountId: e.key)),
          ]),
          if (filters.planned)
            AppMenuGroup('Status', [
              for (final e in _statusLabels.entries)
                AppMenuItem(e.value,
                    checked: filters.status == e.key,
                    onTap: () => filters.update(status: e.key, clearStatus: e.key == null)),
            ]),
        ],
        child: MinTap(
          child: Container(
            width: 34,
            height: 34,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: filters.active ? p.accent.withValues(alpha: 0.1) : const Color(0x1A7F7F7F),
              shape: BoxShape.circle,
            ),
            child: WebIcon(WebIcons.sortFilter, size: 16, color: filters.active ? p.accent : p.textMuted),
          ),
        ),
      ),
    );
  }
}

class TransactionsScreen extends StatefulWidget {
  const TransactionsScreen({super.key, this.filters});

  /// Shared with the header's [TxFilterMenu]; the screen keeps its own when null.
  final TxFilters? filters;

  @override
  State<TransactionsScreen> createState() => _TransactionsScreenState();
}

class _TransactionsScreenState extends State<TransactionsScreen> {
  late final TxFilters _filters = widget.filters ?? TxFilters();

  // Just marked paid and being sent: already hidden from Planned.
  final Set<String> _leaving = {};

  final _search = TextEditingController();
  final _searchFocus = FocusNode();
  bool _showBreakdown = false;

  /// From the tap on the search box until it is empty and left. The card stays
  /// at the top and gives up its spending line, so the results have the room.
  bool _searching = false;
  String _words = '';
  final _panelKey = GlobalKey();
  final _resultsScroll = ScrollController();
  AddButtonScrollState? _add;

  /// The card that is open, one at a time.
  String? _open;

  @override
  void initState() {
    super.initState();
    _filters.addListener(_changed);
    _search.addListener(_searchChanged);
    _searchFocus.addListener(_searchChanged);
  }

  void _searchChanged() {
    final searching = _searchFocus.hasFocus || _search.text.isNotEmpty;
    if (searching != _searching) searching ? _startSearch() : _endSearch();
    // Other words, other results: from the first one
    if (_search.text != _words && _resultsScroll.hasClients) _resultsScroll.jumpTo(0);
    _words = _search.text;
    setState(() => _searching = searching);
  }

  void _startSearch() {
    _add = AddButtonScroll.of(context)?..hold(this, firm: true);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_searching) return;
      // The page itself, whose header the card must not slide under
      final page = context.findAncestorStateOfType<NestedScrollViewState>()?.outerController;
      for (final c in [if (page != null) page, _resultsScroll]) {
        if (c.hasClients && c.offset > 0) _toTop(c);
      }
    });
  }

  void _toTop(ScrollController c) {
    final duration = AppMotion.of(context, AppTokens.durSlow);
    duration == Duration.zero ? c.jumpTo(0) : c.animateTo(0, duration: duration, curve: Curves.easeOutCubic);
  }

  void _endSearch() {
    if (_resultsScroll.hasClients) _resultsScroll.jumpTo(0);
    _add?.release(this);
    _add = null;
  }

  void _changed() => setState(() {});

  void _toggle(String id) => setState(() => _open = _open == id ? null : id);

  @override
  void dispose() {
    _filters.removeListener(_changed);
    if (widget.filters == null) _filters.dispose();
    _search.dispose();
    _searchFocus.dispose();
    _resultsScroll.dispose();
    _add?.release(this);
    super.dispose();
  }

  /// The ✕ of a planned row: gone from the list at once, back if it couldn't be cancelled.
  Future<void> _cancelPlanned(BuildContext context, Transaction tx) async {
    // A goal's plan stays until its question is answered
    if (!tx.isFromGoal) setState(() => _leaving.add(tx.id));
    try {
      await cancelWithUndo(context, tx);
    } finally {
      if (mounted) setState(() => _leaving.remove(tx.id));
    }
  }

  /// Swipe right on a planned row, or its tick: paid in full from its usual account today.
  Future<void> _quickPay(BuildContext context, Transaction tx) async {
    setState(() => _leaving.add(tx.id));
    try {
      await payWithUndo(
        context,
        id: tx.id,
        name: tx.name.isEmpty ? 'Payment' : tx.name,
        amount: tx.displayAmount,
        date: _today(),
        accountId: defaultPayFrom(context.read<BudgetProvider>(), tx)?.id,
      );
    } finally {
      if (mounted) setState(() => _leaving.remove(tx.id));
    }
  }

  static String _today() {
    final now = DateTime.now();
    return '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
  }

  /// A search word that looks like money, without currency sign or commas: '₹6,102' gives '6102'.
  static final _amountWord = RegExp(r'^[^\p{L}\d]*\d[\d,]*(\.\d{0,2})?$', unicode: true);

  /// Account filter, then every search word in name, note, place, category or
  /// account names, or as the start of the amount.
  ///
  /// A refund comes with its spend, and finds it.
  List<Transaction> _filter(List<Transaction> list, Map<String, String> names, RefundLinks links) {
    final tokens = _search.text.trim().toLowerCase().split(RegExp(r'\s+')).where((t) => t.isNotEmpty).toList();
    final account = _filters.accountId;
    bool inAccount(Transaction t) =>
        account == null || t.accountId == account || (t.kind == TxKind.transfer && t.destinationAccountId == account);
    bool found(Transaction t) {
      final hay = '${t.name} ${t.note} ${t.location ?? ''} ${t.category} ${names[t.accountId] ?? ''} ${names[t.destinationAccountId] ?? ''}'
          .toLowerCase();
      bool matches(int minor) {
        final amount = (minor.abs() / 100).toStringAsFixed(2);
        return tokens.every((w) =>
            hay.contains(w) || (_amountWord.hasMatch(w) && amount.startsWith(w.replaceAll(RegExp(r'[^\d.]'), ''))));
      }

      return matches(t.displayAmount) || (!t.isPlanned && matches(links.netAmount(t)));
    }

    return list.where((t) {
      if (!inAccount(t)) return false;
      final spend = links.spendOf(t);
      if (spend != null && inAccount(spend)) return false;
      return tokens.isEmpty || found(t) || links.refundsOf(t).any(found);
    }).toList();
  }

  void _sortList(List<Transaction> list, RefundLinks links, {required bool planned}) {
    int rank(Transaction t) => switch (t.schedule) { TxSchedule.overdue => 0, TxSchedule.due => 1, _ => 2 };
    String date(Transaction t) => planned ? t.dueDate : t.date;
    int size(Transaction t) => planned ? t.displayAmount : links.netAmount(t).abs();
    list.sort((a, b) => switch (_filters.sort) {
          TxSort.amountDesc => size(b) - size(a),
          TxSort.amountAsc => size(a) - size(b),
          TxSort.oldest => date(a) != date(b) ? date(a).compareTo(date(b)) : compareLoggedAt(a, b),
          TxSort.recent when planned => rank(a) != rank(b) ? rank(a) - rank(b) : date(a).compareTo(date(b)),
          TxSort.recent => date(a) != date(b) ? date(b).compareTo(date(a)) : compareLoggedAt(b, a),
        });
  }

  @override
  Widget build(BuildContext context) {
    // Only the lists, currency, month and accounts: other provider changes do not rebuild this screen.
    final lists = context.select<BudgetProvider, TransactionLists>((b) => b.transactionLists);
    final currency = context.select<BudgetProvider, String>((b) => b.monthInfo?.currencySymbol ?? kDefaultCurrencySymbol);
    final month = context.select<BudgetProvider, int?>((b) => b.monthInfo?.month);
    final year = context.select<BudgetProvider, int?>((b) => b.monthInfo?.year);
    context.select<BudgetProvider, Object>((b) => Object.hash(b.bankAccounts, b.wallets, b.creditCards));
    final names = context.read<BudgetProvider>().accountNamesById;
    final p = context.palette;
    final planned = _filters.planned;

    // A spend shows what it came to after its refunds, which sit under it
    final links = lists.refunds;
    final paid = _filter(lists.recorded, names, links);
    _sortList(paid, links, planned: false);
    // A payment waiting on this phone for a connection is no longer "to pay"
    final waiting = context.select<BudgetProvider, String>(
        (b) => [for (final t in lists.planned) if (b.isPaymentPending(t.id)) t.id].join(','));
    final plannedAll = lists.planned.where((t) => !_leaving.contains(t.id) && !waiting.contains(t.id)).toList();
    final status = _filters.status;
    final shownPlanned = _filter(plannedAll, names, links).where((t) => status == null || t.schedule == status).toList();
    _sortList(shownPlanned, links, planned: true);
    final overdue = plannedAll.where((t) => t.schedule == TxSchedule.overdue).length;
    final due = plannedAll.where((t) => t.schedule == TxSchedule.due).length;

    final chips = [
      if (_filters.sort != TxSort.recent)
        ('sort', _sortLabels[_filters.sort]!, () => _filters.update(sort: TxSort.recent)),
      if (_filters.accountId != null)
        ('filter', names[_filters.accountId] ?? 'Account', () => _filters.update(clearAccount: true)),
      if (planned && status != null) ('filter', _statusLabels[status]!, () => _filters.update(clearStatus: true)),
    ];

    final grouped = _filters.sort == TxSort.recent || _filters.sort == TxSort.oldest;
    final list = planned ? shownPlanned : paid;
    final bottom = MediaQuery.paddingOf(context).bottom + 16; // clears the dock

    final panel = KeyedSubtree(
      key: _panelKey, // the search box keeps its focus as the card is pinned
      child: ColoredBox(
        color: _searching ? Theme.of(context).scaffoldBackgroundColor : Colors.transparent,
        child: Padding(
          padding: EdgeInsets.fromLTRB(10, 0, 10, _searching ? 6 : 0),
          child: _panel(p, [
            _searchRow(p),
            _tabs(p, paid.length, shownPlanned.length, overdue, due),
          ], _spending(lists, month, currency, shown: !planned && !_searching)),
        ),
      ),
    );

    return Scaffold(
      body: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        // While searching the results scroll on their own, under a card that stays
        primary: !_searching,
        controller: _searching ? _resultsScroll : null,
        slivers: [
          if (_searching) PinnedHeaderSliver(child: panel) else SliverToBoxAdapter(child: panel),
          SliverPadding(
            padding: const EdgeInsets.symmetric(horizontal: 10),
            sliver: SliverList.list(children: [
              FoldOpen(
                child: chips.isEmpty
                    ? null
                    : Wrap(spacing: 8, children: [
                        for (final (kind, label, clear) in chips)
                          SpringBuilder(
                            key: ValueKey(label),
                            value: 1,
                            from: 0.92,
                            spring: AppSprings.spatialFast,
                            builder: (context, s, child) => Transform.scale(scale: s, child: child),
                            child: _filterChip(p, kind, label, clear),
                          ),
                      ]),
              ),
              SizedBox(height: _searching ? 8 : 14),
            ]),
          ),
          if (list.isEmpty)
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: EdgeInsets.fromLTRB(20, 60, 20, bottom),
                child: Column(children: [
                  Text(planned ? 'All settled' : 'Nothing here yet',
                      style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.textSecondary)),
                  const SizedBox(height: 4),
                  Text(planned ? 'No planned payments match this filter.' : 'No paid transactions match this filter.',
                      style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                ]),
              ),
            )
          else
            SliverPadding(
              padding: EdgeInsets.fromLTRB(10, 0, 10, bottom),
              // Keyed by what the list is of, so another tab, order, month or
              // account settles in anew; within one, rows unfold and fold away.
              sliver: MotionList.sliver(
                key: ValueKey((planned, _filters.sort, _filters.accountId, status, year, month)),
                still: _search.text, // typing finds rows, it doesn't add or remove them
                children: [
                  for (final (i, g) in _groups(list, links, planned: planned, grouped: grouped).indexed) ...[
                    if (g.label != null)
                      Padding(
                        key: ValueKey('day-${g.label}'),
                        padding: EdgeInsets.only(top: i > 0 ? 6 : 0),
                        child: _dayHeader(p, g.label!, g.overdue),
                      ),
                    for (final (j, (:tx, of: spend)) in g.rows.indexed)
                      FadeSlideIn(
                        // With its day: an entry moved to another date folds out here and in there
                        key: ValueKey('${tx.id}@${g.label}'),
                        child: ExpandingCard(
                          first: j == 0,
                          last: j == g.rows.length - 1,
                          joined: j + 1 < g.rows.length && g.rows[j + 1].of != null,
                          glow: Object.hash(tx.name, tx.note, tx.category, planned ? tx.displayAmount : links.netAmount(tx), tx.accountId, tx.location, tx.loggedAt),
                          details: tx.id == _open
                              ? TransactionDetails(
                                  transaction: tx,
                                  currencySymbol: currency,
                                  onCancelPlan: () => _cancelPlanned(context, tx),
                                  onMove: !planned && canMoveToHeldLent(tx) ? () => showReclassifyHeldLent(context, tx) : null,
                                )
                              : null,
                          child: planned
                              ? _plannedRow(context, p, tx, currency, names, grouped)
                              : _paidRow(context, p, tx, currency, names, links, grouped, underSpend: spend != null),
                        ),
                      ),
                  ],
                ],
              ),
            ),
        ],
      ),
    );
  }

  /// The card on top (web .tx-panel): search, Paid / Planned and the month's
  /// spending, a line between them. [last] brings its own line, so both fold.
  Widget _panel(AppPalette p, List<Widget> rows, Widget last) => Material(
        key: const ValueKey('tx-panel'),
        color: p.glassFill,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: BorderSide(color: p.glassEdge)),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final (i, row) in rows.indexed) ...[if (i > 0) Divider(height: 1, thickness: 1, color: p.border), row],
          last,
        ]),
      );

  // ---- Search (web .tx-panel-search) ---------------------------------------
  Widget _searchRow(AppPalette p) {
    final focused = _searchFocus.hasFocus;
    return SizedBox(
      height: MinTap.size,
      child: Row(children: [
          Padding(
            padding: const EdgeInsets.only(left: 14, right: 10),
            child: SpringBuilder(
              value: focused ? 1.1 : 1,
              spring: AppSprings.spatialFast,
              builder: (context, s, child) => Transform.scale(scale: s, child: child),
              child: WebIcon(WebIcons.search, size: 14, color: focused ? p.accent : p.textMuted),
            ),
          ),
          Expanded(
            child: TextField(
              key: const ValueKey('tx-search'),
              controller: _search,
              focusNode: _searchFocus,
              textInputAction: TextInputAction.search,
              onTapOutside: (_) => _searchFocus.unfocus(),
              style: AppTypography.inter(fontSize: 16, color: p.text),
              decoration: InputDecoration(
                // Neither collapsed nor dense: it takes the whole row and centres the text
                // in it, level with the icon at any text size
                isDense: false,
                contentPadding: EdgeInsets.zero,
                filled: false,
                border: InputBorder.none,
                enabledBorder: InputBorder.none,
                focusedBorder: InputBorder.none,
                hintText: 'Search',
                hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
              ),
            ),
          ),
          if (_search.text.isNotEmpty)
            SpringBuilder(
              value: 1,
              from: 0.92,
              spring: AppSprings.spatialFast,
              builder: (context, s, child) => Transform.scale(scale: s, child: child),
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: _search.clear,
                child: MinTap(child: WebIcon(WebIcons.x, size: 12, color: p.textMuted, semanticLabel: 'Clear search')),
              ),
            ),
      ]),
    );
  }

  // ---- Paid / Planned segmented control (web .tx-panel-tabs) ---------------
  Widget _tabs(AppPalette p, int paidCount, int plannedCount, int overdue, int due) {
    Widget pill(String text, {required bool active, bool urgent = false}) => Container(
          padding: const EdgeInsets.symmetric(horizontal: 6.5, vertical: 1.5),
          decoration: BoxDecoration(
            color: urgent ? p.badSubtle : (active ? p.accent : p.surfaceSubtle),
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(text,
              style: AppTypography.inter(
                fontSize: 11,
                fontWeight: FontWeight.w600,
                color: urgent ? p.bad : (active ? Theme.of(context).colorScheme.onPrimary : p.textMuted),
              )),
        );
    final planned = _filters.planned;
    final urgent = overdue > 0 ? '$overdue Overdue' : (due > 0 ? '$due Due' : null);
    return SegmentedPill<bool>(
      flush: true,
      height: MinTap.size,
      semanticsLabel: 'Paid or planned',
      value: planned,
      onChanged: (v) => _filters.update(planned: v),
      segments: [
        PillSegment(
          value: false,
          key: const ValueKey('tab-paid'),
          label: 'Paid',
          semanticsLabel: 'Paid, $paidCount',
          trailing: (active) => pill('$paidCount', active: active),
        ),
        PillSegment(
          value: true,
          key: const ValueKey('tab-planned'),
          label: 'Planned',
          semanticsLabel: 'Planned, ${urgent ?? plannedCount}',
          trailing: (active) =>
              urgent != null ? pill(urgent, active: active, urgent: true) : pill('$plannedCount', active: active),
        ),
      ],
    );
  }

  Widget _filterChip(AppPalette p, String kind, String label, VoidCallback clear) => Semantics(
        container: true,
        button: true,
        label: 'Remove $kind $label',
        excludeSemantics: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: clear,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: MinTap.size),
            child: Align(
              widthFactor: 1,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(color: p.accent.withValues(alpha: 0.1), borderRadius: BorderRadius.circular(999)),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(label, style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.accent)),
                  const SizedBox(width: 6),
                  WebIcon(WebIcons.x, size: 11, color: p.accent),
                ]),
              ),
            ),
          ),
        ),
      );

  // ---- "Spending in November ▇▅▃ ₹X" (web SpendingCard) ---------------------
  Widget _spending(TransactionLists lists, int? month, String currency, {required bool shown}) {
    final spend = spendByCategory(lists);
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    final monthName = month != null && month >= 1 && month <= 12 ? monthNames[month - 1] : 'this month';
    return FoldOpen(
      child: !shown || spend.total <= 0
          ? null
          : _Spending(
              title: 'Spending in $monthName',
              spend: spend,
              currency: currency,
              open: _showBreakdown,
              onToggle: () => setState(() => _showBreakdown = !_showBreakdown),
            ),
    );
  }

  // ---- Day-grouped list ---------------------------------------------------
  List<_DayGroup> _groups(List<Transaction> list, RefundLinks links, {required bool planned, required bool grouped}) {
    if (!grouped) return [_DayGroup(null, false, links.nest(list))];
    final today = _today();
    final groups = <_DayGroup>[];
    final byKey = <String, _DayGroup>{};
    for (final row in links.nest(list)) {
      final tx = row.of ?? row.tx; // a refund is listed on its spend's day
      final overdue = planned && tx.schedule == TxSchedule.overdue;
      final raw = planned ? tx.dueDate : tx.date;
      final day = raw.length >= 10 ? raw.substring(0, 10) : raw;
      final key = overdue ? 'overdue' : (day.isEmpty ? 'none' : day);
      var g = byKey[key];
      if (g == null) {
        g = _DayGroup(overdue ? 'Overdue' : (day.isEmpty ? 'No date' : dayLabel(day, today)), overdue, []);
        byKey[key] = g;
        overdue ? groups.insert(0, g) : groups.add(g);
      }
      g.rows.add(row);
    }
    return groups;
  }

  Widget _dayHeader(AppPalette p, String label, bool overdue) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 8, 4, 6),
        child: Semantics(
          header: true,
          child: Text(label.toUpperCase(),
              style: AppTypography.inter(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                letterSpacing: 0.6,
                color: overdue ? p.bad : p.textMuted,
              )),
        ),
      );

  Widget _tag(String text, Color fg, Color bg) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(4)),
        child: Text(text,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w600, height: 1.3, color: fg)),
      );

  Widget _rowBody(AppPalette p, {Widget? leading, required String title, required List<Widget> tags, required String caption,
      required Widget amount, Widget? trailing, Color? titleColor, required bool open, bool nested = false}) {
    return Semantics(
      expanded: open,
      child: ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 58),
      child: Row(children: [
        // The 48 dp tap areas of the leading and trailing buttons sit where web's padding is.
        leading ?? SizedBox(width: nested ? 30 : 14),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(
                  // A long name shows in full once its card is open
                  child: Text(title,
                      maxLines: open ? 4 : 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.inter(
                          fontSize: nested ? 14 : 15,
                          fontWeight: FontWeight.w500,
                          color: titleColor ?? (nested ? p.textSecondary : p.text))),
                ),
                for (final t in tags) ...[const SizedBox(width: 6), Flexible(child: t)],
              ]),
              const SizedBox(height: 2),
              Text(caption,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
            ]),
          ),
        ),
        const SizedBox(width: 10),
        amount,
        trailing ?? const SizedBox(width: 14),
      ]),
      ),
    );
  }

  Widget _paidRow(BuildContext context, AppPalette p, Transaction tx, String currency, Map<String, String> names,
      RefundLinks links, bool grouped, {required bool underSpend}) {
    final kind = tx.kind;
    final isTransfer = kind == TxKind.transfer;
    final isCredit = tx.flow == MoneyFlow.moneyIn;
    final passTag = switch (tx.origin) {
      TxOrigin.heldIn => 'Held',
      TxOrigin.heldReturn => 'Returned',
      TxOrigin.lentOut => 'Lent',
      TxOrigin.lentRepaid => 'Repaid',
      _ => null,
    };
    final amount = formatCurrency(links.netAmount(tx).abs(), symbol: currency);
    // A transfer nobody named goes by its note, such as 'Visa bill'
    const unnamed = 'Inter-Account Transfer';
    final title = isTransfer
        ? [if (tx.name != unnamed) tx.name, tx.note].firstWhere((s) => s.isNotEmpty, orElse: () => unnamed)
        : [tx.name, tx.note, tx.category].firstWhere((s) => s.isNotEmpty, orElse: () => 'Transaction');
    final accountText = isTransfer
        ? '${names[tx.accountId] ?? 'Source'} → ${names[tx.destinationAccountId] ?? 'Destination'}'
        : (names[tx.accountId] ?? 'Default Account');
    // Time, category and place are inside the card
    final caption = [
      if (!grouped || underSpend) formatDisplayDate(tx.date),
      accountText,
      if (tx.note.isNotEmpty && tx.note != title) tx.note,
    ].join(' · ');
    final canEdit = canEditTransaction(tx);

    return SwipeRow(
      id: tx.id,
      onEdit: canEdit ? () => openEditTransaction(context, tx) : null,
      child: InkWell(
        onTap: () => _toggle(tx.id),
        child: _rowBody(
          p,
          open: tx.id == _open,
          nested: underSpend,
          title: title,
          tags: [
            if (tx.origin == TxOrigin.goal) _tag('Goal', const Color(0xFF8B5CF6), const Color(0x1A8B5CF6)),
            if (passTag != null) _tag(passTag, p.indigo, p.indigo.withValues(alpha: 0.1)),
            if (RefundLinks.isLinked(tx) && !underSpend)
              _tag('Refund for ${links.spendOf(tx)?.name ?? 'an earlier spend'}', p.textMuted, p.surfaceSubtle),
          ],
          caption: caption,
          amount: Text(isTransfer ? amount : '${isCredit ? '+' : '−'}$amount',
              style: AppTypography.inter(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: isTransfer ? p.accent : (isCredit ? p.goodInk : p.text),
              )),
        ),
      ),
    );
  }

  Widget _plannedRow(BuildContext context, AppPalette p, Transaction tx, String currency, Map<String, String> names, bool grouped) {
    final isOverdue = tx.schedule == TxSchedule.overdue;
    final isDue = tx.schedule == TxSchedule.due;
    final title = tx.name.isEmpty ? tx.category : tx.name;
    final caption = [
      names[tx.accountId] ?? 'Default Account',
      if (!grouped || isOverdue) formatDisplayDate(tx.dueDate),
    ].join(' · ');
    final amount = tx.origin == TxOrigin.salary && tx.displayAmount == 0 ? '—' : formatCurrency(tx.displayAmount, symbol: currency);

    return SwipeRow(
      id: tx.id,
      onMarkPaid: () => _quickPay(context, tx),
      onEdit: canEditTransaction(tx) ? () => openEditTransaction(context, tx) : null,
      child: InkWell(
        onTap: () => _toggle(tx.id),
        child: _rowBody(
        p,
        open: tx.id == _open,
        leading: InkWell(
          key: ValueKey('mark-paid-${tx.id}'),
          customBorder: const CircleBorder(),
          onTap: () => _quickPay(context, tx),
          child: MinTap(
            child: Semantics(
              label: 'Mark Paid',
              button: true,
              child: Container(
                // Web shows the check only on hover; phones have none, so the ring is empty.
                width: 22,
                height: 22,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(color: isOverdue ? p.bad : p.textMuted, width: 1.5),
                ),
              ),
            ),
          ),
        ),
        title: title,
        titleColor: isOverdue ? p.bad : null,
        tags: [
          if (isDue) _tag('Due', const Color(0xFFD97706), const Color(0x1FF59E0B)),
          if (tx.origin == TxOrigin.goal) _tag('Goal', const Color(0xFF8B5CF6), const Color(0x1A8B5CF6)),
        ],
        caption: caption,
        amount: Text(amount,
            style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: isOverdue ? p.bad : p.text)),
        // The planned salary is only called off from its open card
        trailing: canCancelInOneTap(tx)
            ? Padding(
                padding: const EdgeInsets.only(left: 2),
                child: CancelPlanButton(name: title, onPressed: () => _cancelPlanned(context, tx)),
              )
            : const SizedBox(width: 2 + MinTap.size),
      ),
      ),
    );
  }
}

/// A month's spending, the last part of the card on top (web's SpendingCard).
/// Closed, it is a line with the total and a small bar per category; open, it grows and
/// those bars give way to the categories, drawn out from the left.
class _Spending extends StatelessWidget {
  const _Spending({
    required this.title,
    required this.spend,
    required this.currency,
    required this.open,
    required this.onToggle,
  });

  final String title;
  final SpendByCategory spend;
  final String currency;
  final bool open;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return SpringBuilder(
      value: open ? 1 : 0,
      spring: open ? AppSprings.spatial : AppSprings.settle,
      builder: (context, grown, _) {
        final t = grown.clamp(0.0, 1.0);
        return DecoratedBox(
          key: const ValueKey('tx-spend-card'),
          decoration: BoxDecoration(border: Border(top: BorderSide(color: p.border))),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Semantics(
              button: true,
              expanded: open,
              child: InkWell(key: const ValueKey('tx-spend-shelf'), onTap: onToggle, child: _head(p, grown)),
            ),
            if (t > 0)
              ClipRect(
                child: Align(alignment: Alignment.topCenter, heightFactor: grown, child: _categories(p, t)),
              ),
          ]),
        );
      },
    );
  }

  Widget _head(AppPalette p, double grown) => Container(
        constraints: const BoxConstraints(minHeight: MinTap.size),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(children: [
          Expanded(
            child: Text(title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
          ),
          const SizedBox(width: 10),
          SizedBox(
            height: 18,
            child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              for (final (i, c) in spend.categories.indexed) ...[
                if (i > 0) const SizedBox(width: 3),
                Container(
                  width: 6,
                  height: 18 * (c.total / spend.max).clamp(0.18, 1.0) * (1 - grown).clamp(0.0, 1.0),
                  decoration: BoxDecoration(
                    color: p.indigo.withValues(alpha: 0.75 * (1 - grown).clamp(0.0, 1.0)),
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ],
            ]),
          ),
          const SizedBox(width: 10),
          Text(formatCurrencyWhole(spend.total, symbol: currency),
              style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
          const SizedBox(width: 10),
          Transform.rotate(
            angle: math.pi * grown,
            child: WebIcon(WebIcons.chevronDown, size: 12, color: p.textMuted),
          ),
        ]),
      );

  /// All bars are paid here (solid indigo). Each row starts a little after the one above.
  Widget _categories(AppPalette p, double t) => Padding(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final (i, c) in spend.categories.indexed) ...[
            if (i > 0) const SizedBox(height: 9),
            _category(p, c, Interval((i * 0.08).clamp(0.0, 0.4), 1, curve: AppTokens.easeOut).transform(t)),
          ],
        ]),
      );

  Widget _category(AppPalette p, SpendCategory c, double shown) => Opacity(
        opacity: shown.clamp(0.0, 1.0),
        child: Row(children: [
          SizedBox(
            width: 80,
            child: Text(c.name,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w500, color: p.text)),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Align(
              alignment: Alignment.centerLeft,
              child: FractionallySizedBox(
                widthFactor: (spend.max > 0 ? (c.total / spend.max).clamp(0.02, 1.0) : 0.0) * shown.clamp(0.0, 1.0),
                child: Container(
                  height: 10,
                  decoration: BoxDecoration(
                    color: p.indigo,
                    borderRadius: const BorderRadius.horizontal(right: Radius.circular(4)),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 10),
          Text(formatCurrencyWhole(c.total, symbol: currency),
              style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
        ]),
      );
}

/// Web's "⋯" trigger, drawn (the glyph is missing from some phone fonts).
class _DayGroup {
  _DayGroup(this.label, this.overdue, this.rows);
  final String? label;
  final bool overdue;
  final List<({Transaction tx, Transaction? of})> rows;
}

const _weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const _monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/// Web's dayLabel: "Today · Mon 23", "Yesterday · Sun 22", "Tomorrow · Tue 24", else "Thu, Nov 5".
String dayLabel(String date, String today) {
  final d = DateTime.tryParse(date);
  final t = DateTime.tryParse(today);
  if (d == null || t == null) return 'No date';
  final diff = DateTime.utc(d.year, d.month, d.day).difference(DateTime.utc(t.year, t.month, t.day)).inDays;
  final wd = _weekdays[d.weekday - 1];
  final short = '$wd ${d.day}';
  return switch (diff) {
    0 => 'Today · $short',
    -1 => 'Yesterday · $short',
    1 => 'Tomorrow · $short',
    _ => '$wd, ${d.day} ${_monthsShort[d.month - 1]}',
  };
}

class SpendCategory {
  const SpendCategory(this.name, this.total);
  final String name;
  final int total;
}

class SpendByCategory {
  const SpendByCategory(this.total, this.max, this.categories);
  final int total;
  final int max;
  final List<SpendCategory> categories;
}

/// Web's "Spending in {Month}": paid spends less their refunds (no income,
/// transfers or held/lent) by category, largest first, top 5 plus "Other"
/// (engine groupSpendByCategory).
SpendByCategory spendByCategory(TransactionLists lists, {int topN = 5}) {
  final byKey = <String, (String, int)>{};
  for (final t in lists.recorded) {
    final amount = lists.refunds.netAmount(t);
    if (t.kind != TxKind.expense || amount <= 0) continue;
    final name = t.category.trim().isEmpty ? 'Uncategorised' : t.category.trim();
    final key = name.toLowerCase();
    final prev = byKey[key];
    byKey[key] = (prev?.$1 ?? name, (prev?.$2 ?? 0) + amount);
  }
  var cats = byKey.values.map((e) => SpendCategory(e.$1, e.$2)).toList()
    ..sort((a, b) => b.total != a.total ? b.total - a.total : a.name.compareTo(b.name));
  final total = cats.fold(0, (s, c) => s + c.total);
  if (cats.length > topN + 1) {
    cats = [...cats.take(topN), SpendCategory('Other', cats.skip(topN).fold(0, (s, c) => s + c.total))];
  }
  return SpendByCategory(total, cats.fold(0, (m, c) => c.total > m ? c.total : m), cats);
}
