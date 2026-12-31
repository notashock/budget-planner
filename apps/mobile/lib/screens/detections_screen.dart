import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show LengthLimitingTextInputFormatter;
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../engine/places.dart';
import '../engine/category_book.dart';
import '../models/account.dart';
import '../modals/unified_entry_modal.dart';
import '../providers/auth_provider.dart';
import '../providers/budget_provider.dart';
import '../services/api_service.dart';
import '../services/capture_hooks.dart';
import '../services/capture_service.dart';
import '../services/gmail_link.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/choice_rail.dart';
import '../widgets/glass.dart';
import '../widgets/place_picker_sheet.dart';
import '../widgets/screen_header.dart';
import '../widgets/haptics.dart';
import '../widgets/motion.dart';
import '../widgets/springs.dart';
import '../widgets/tab_states.dart';

/// Detected Transactions (plan section 1.3): bank alerts not answered from the
/// notification. Each one is logged with a category, as a transfer between
/// your own accounts, edited in full, or ignored. Nothing reaches the ledger
/// until the user picks one. Spends and income always carry a place: the spot
/// the phone was at when the SMS came in, or one the user picks.
class DetectionsScreen extends StatefulWidget {
  const DetectionsScreen({super.key, this.embedded = false});

  /// A tab of the app shell (its header is the shell's), not a pushed page.
  final bool embedded;

  /// Bumped when the tab is opened again (the shell keeps its tabs alive).
  static final reopened = ValueNotifier<int>(0);

  @override
  State<DetectionsScreen> createState() => _DetectionsScreenState();
}

/// Kinds that put a place on the entry.
const _placeKinds = {'spend', 'income', 'refund'};

class _DetectionsScreenState extends State<DetectionsScreen> {
  final _api = ApiService();
  List<Map<String, dynamic>> _pending = const [];

  /// Captured on this phone but not on the server yet (offline, or just arrived).
  List<Map<String, dynamic>> _waiting = const [];

  /// Server id -> "possible repeat" note the phone attached when it captured it.
  Map<String, String> _repeatNotes = const {};
  List<String> _categories = const ['Food', 'Travel', 'Shopping', 'Utilities'];

  /// Places picked on a card before choosing a category.
  final Map<String, EntryPlace> _places = {};

  /// Accounts picked on a card (detection id -> account id).
  final Map<String, String> _accountPicks = {};

  /// Notes typed on a card (detection id -> text).
  final Map<String, String> _notes = {};
  final Set<String> _busy = {};
  bool _loading = true;

  /// Google stopped accepting the permission, so bank emails are not read.
  bool _gmailLost = false;

  /// The first load finished: later ones refresh the list in place, without a spinner.
  bool _loaded = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    DetectionsScreen.reopened.addListener(_refresh);
    gmailChanged.addListener(_refresh);
    CaptureService.instance.changed.addListener(_reload);
    _load();
    _checkMail();
  }

  @override
  void dispose() {
    DetectionsScreen.reopened.removeListener(_refresh);
    gmailChanged.removeListener(_refresh);
    CaptureService.instance.changed.removeListener(_reload);
    super.dispose();
  }

  void _reload() {
    if (mounted && !_loading) _load();
  }

  Future<void> _refresh() async {
    _reload();
    await _checkMail();
  }

  /// Reads new bank emails when Gmail is connected; what they add joins the list.
  Future<void> _checkMail() async {
    try {
      final r = await _api.syncGmail();
      if (!mounted) return;
      final lost = r['needsReconnect'] == true;
      if (lost != _gmailLost) setState(() => _gmailLost = lost);
      if (((r['added'] as num?) ?? 0) > 0) await _load();
    } on ApiException {
      // Offline, or Gmail is: the list itself still works, and the next opening tries again
    }
  }

  Future<void> _reconnectGmail() async {
    final messenger = ScaffoldMessenger.of(context);
    try {
      await connectGmail(_api);
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final capture = CaptureService.instance;
    final budget = context.read<BudgetProvider>();
    final userId = context.read<AuthProvider>().user?['id']?.toString();
    await capture.flush();
    try {
      final cats = await captureCategories(budget);
      final results = await Future.wait([_api.getDetections(), capture.localQueue(userId)]);
      if (!mounted) return;
      final local = results[1];
      setState(() {
        _categories = cats.known.take(6).toList();
        _pending = results[0];
        _waiting = [
          for (final i in local)
            if (i['state'] == 'queued') i,
        ];
        _repeatNotes = {
          for (final i in local)
            if (i['serverId'] != null && (i['detection'] as Map?)?['possibleRepeat'] is Map)
              '${i['serverId']}': _repeatNote(
                Map<String, dynamic>.from((i['detection'] as Map)['possibleRepeat'] as Map),
              ),
        };
        _loading = false;
        _loaded = true;
      });
    } on ApiException catch (e) {
      final local = await capture.localQueue(userId);
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _waiting = [
          for (final i in local)
            if (i['state'] == 'queued') i,
        ];
        _loading = false;
        _loaded = true;
      });
    }
  }

  /// Card charged in another currency: the server needs the rupee amount the bank took.
  Future<int?> _askRupees(Map<String, dynamic> d) async {
    final ctrl = TextEditingController();
    final typed = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('Charged in ${d['currency']}'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          decoration: const InputDecoration(hintText: 'Amount in ₹ from your statement', prefixText: '₹ '),
          onSubmitted: (v) => Navigator.of(c).pop(v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(c).pop(), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(c).pop(ctrl.text), child: const Text('Log')),
        ],
      ),
    );
    final value = double.tryParse((typed ?? '').replaceAll(',', '').trim());
    return value == null || value <= 0 ? null : (value * 100).round();
  }

  /// The place a quick answer logs with: the one picked on the card, else the
  /// SMS-time spot (the server names it), else ask now. Null = the user backed out.
  Future<Map<String, dynamic>?> _placeFor(Map<String, dynamic> d) async {
    final picked = _places['${d['id']}'];
    if (picked != null && !picked.isEmpty) return picked.toPayload();
    if (_hasSmsLocation(d)) return const {};
    final place = await PlacePickerSheet.show(context, hint: 'Every spend and income is logged with a place.');
    if (place == null || place.isEmpty || !mounted) return null;
    setState(() => _places['${d['id']}'] = place);
    return place.toPayload();
  }

  /// Logs a detection with [body] (the confirm request), or ignores it.
  Future<void> _submit(Map<String, dynamic> d, Map<String, dynamic>? body, {required String done}) async {
    final id = '${d['id']}';
    final ignore = body == null;
    var send = body;
    if (!ignore && '${d['currency'] ?? 'INR'}' != 'INR' && send!['amount'] == null) {
      final rupees = await _askRupees(d);
      if (rupees == null || !mounted) return;
      send = {...send, 'amount': rupees};
    }
    setState(() => _busy.add(id));
    final messenger = ScaffoldMessenger.of(context);
    final budget = context.read<BudgetProvider>();
    try {
      if (ignore) {
        await _api.ignoreDetection(id);
      } else {
        await _api.confirmDetection(id, send!);
      }
      await CaptureService.instance.markAnswered(id);
      if (!mounted) return;
      Haptics.confirm();
      _drop(id);
      if (!ignore) {
        messenger.showSnackBar(SnackBar(content: Text(done)));
        budget.refresh();
        // A transfer's other leg may have been folded in, or released when this wasn't one
        if (d['isTransfer'] == true || send?['as'] == 'transfer') _load();
      }
    } on ApiException catch (e) {
      // Answered somewhere else already (the notification, the web): just drop it here.
      if (e.statusCode == 409 && !e.isInProgress) {
        if (mounted) _drop(id);
      } else {
        Haptics.reject();
        messenger.showSnackBar(SnackBar(content: Text('Couldn\u2019t save: ${e.message}')));
      }
    } finally {
      if (mounted) setState(() => _busy.remove(id));
    }
  }

  void _drop(String id) => setState(() {
    _pending = [
      for (final p in _pending)
        if ('${p['id']}' != id) p,
    ];
    _places.remove(id);
    _accountPicks.remove(id);
    _notes.remove(id);
  });

  /// The note as it stands on the card: typed there, else the suggested one.
  String _noteFor(Map<String, dynamic> d) => (_notes['${d['id']}'] ?? _suggestedNote(d)).trim();

  /// What the note adds to a confirm: nothing when left alone, since the
  /// server already names the entry after the SMS.
  Map<String, dynamic> _noteBody(Map<String, dynamic> d, String field) {
    final note = _noteFor(d);
    return note.isEmpty || note == '${d['counterparty'] ?? ''}'.trim() ? const {} : {field: note};
  }

  /// The account to log to: the one on the card, else asked for now ('' with no
  /// accounts at all). Null = backed out.
  Future<String?> _ensureAccount(Map<String, dynamic> d) async {
    final picked = _accountFor(d);
    if (picked != null) return picked;
    final accounts = _accounts(context.read<BudgetProvider>());
    if (accounts.isEmpty) return '';
    final id = await _pickAccount(context, accounts, title: d['direction'] == 'debit' ? 'Paid from' : 'Into');
    if (id == null || !mounted) return null;
    setState(() => _accountPicks['${d['id']}'] = id);
    return id;
  }

  Future<void> _category(Map<String, dynamic> d, String category, String as) async {
    final account = await _ensureAccount(d);
    if (account == null) return;
    final place = _placeKinds.contains(as) ? await _placeFor(d) : const <String, dynamic>{};
    if (place == null) return;
    await _submit(d, {
      'as': as,
      'category': category,
      ..._noteBody(d, 'name'),
      if (account.isNotEmpty) 'accountId': account,
      ...place,
    }, done: 'Logged as $category');
  }

  Future<void> _other(Map<String, dynamic> d, String as) async {
    final ctrl = TextEditingController();
    final typed = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Category'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(hintText: 'e.g. Groceries'),
          onSubmitted: (v) => Navigator.of(c).pop(v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(c).pop(), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(c).pop(ctrl.text), child: const Text('Log')),
        ],
      ),
    );
    final category = typed?.trim() ?? '';
    if (category.isNotEmpty) await _category(d, category, as);
  }

  Future<void> _transfer(Map<String, dynamic> d, {String? otherAccountId}) async {
    final account = await _ensureAccount(d);
    if (account == null || !mounted) return;
    final accounts = _accounts(context.read<BudgetProvider>());
    var other = otherAccountId;
    if (other == null) {
      final own = account;
      other = await _pickAccount(context, [
        for (final a in accounts)
          if (a.id != own) a,
      ], title: d['direction'] == 'debit' ? 'Moved to which account?' : 'Moved from which account?');
      if (other == null) return;
    }
    await _submit(d, {
      'as': 'transfer',
      'otherAccountId': other,
      ..._noteBody(d, 'note'),
      if (account.isNotEmpty) 'accountId': account,
    }, done: 'Logged as a transfer');
  }

  Future<void> _pickPlace(Map<String, dynamic> d) async {
    final id = '${d['id']}';
    final place = await PlacePickerSheet.show(context, initial: _places[id] ?? EntryPlace.none);
    if (place != null && mounted) setState(() => _places[id] = place);
  }

  /// The account a detection logs to: picked on the card, else the server's match or guess.
  String? _accountFor(Map<String, dynamic> d) {
    final picked = _accountPicks['${d['id']}'];
    if (picked != null) return picked;
    final matched = d['accountId'] ?? d['suggestedAccountId'];
    final accounts = _accounts(context.read<BudgetProvider>());
    return matched != null && accounts.any((a) => a.id == '$matched') ? '$matched' : null;
  }

  /// The pencil: the full entry sheet, filled from the SMS. Its Log confirms the detection.
  Future<void> _editAll(Map<String, dynamic> d) async {
    final budget = context.read<BudgetProvider>();
    final debit = d['direction'] == 'debit';
    final otherId = _otherIdOf(d);
    final transfer = otherId != null;
    final account = _accountFor(d);
    final refund = !debit && (d['isReversal'] == true || _learnedKind(d) == 'refund');
    final type = transfer
        ? EntryType.transfer
        : (debit || refund ? EntryType.transaction : EntryType.income);
    Account? acc;
    for (final a in _accounts(budget)) {
      if (a.id == account) acc = a;
    }
    final foreign = '${d['currency'] ?? 'INR'}' != 'INR';
    final minor = (d['amount'] as num?)?.toInt() ?? 0;
    final suggested = '${d['suggestedCategory'] ?? ''}'.trim();
    final carry = EntryCarry(
      amountText: foreign ? '' : (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2),
      date: DateTime.tryParse('${d['txnDate'] ?? ''}') ?? DateTime.now(),
      note: _noteFor(d),
      accountType: acc == null
          ? 'bank'
          : (acc.isCard ? 'credit_card' : (acc.kind == AccountKind.wallet ? 'wallet' : 'bank')),
      accountId: account,
      category: debit ? suggested : (type == EntryType.income ? 'Other' : 'Refund'),
      place: _places['${d['id']}'] ?? EntryPlace.none,
      otherAccountId: otherId,
    );
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => ChangeNotifierProvider.value(
        value: budget,
        child: UnifiedEntryModal(
          initialType: type,
          carry: carry,
          placeOptional: _hasSmsLocation(d),
          onSubmit: (entry) => _confirmEntry(d, entry),
        ),
      ),
    );
  }

  /// Confirms [d] with what the entry sheet saved. Throws so the sheet shows a refusal.
  Future<void> _confirmEntry(Map<String, dynamic> d, Map<String, dynamic> entry) async {
    final body = confirmBodyFromEntry(d, entry);
    final id = '${d['id']}';
    final budget = context.read<BudgetProvider>();
    final messenger = ScaffoldMessenger.of(context);
    try {
      await _api.confirmDetection(id, body);
    } on ApiException catch (e) {
      if (e.statusCode == 409 && !e.isInProgress) {
        if (mounted) _drop(id);
        return;
      }
      throw e.message;
    }
    await CaptureService.instance.markAnswered(id);
    if (!mounted) return;
    _drop(id);
    messenger.showSnackBar(SnackBar(content: Text(body['as'] == 'transfer' ? 'Logged as a transfer' : 'Logged')));
    budget.refresh();
    if (d['isTransfer'] == true || body['as'] == 'transfer') _load();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final empty = _loaded && _pending.isEmpty && _waiting.isEmpty;
    final accounts = _accounts(context.watch<BudgetProvider>());
    final list = RefreshIndicator(
      onRefresh: () => Future.wait([_load(), _checkMail()]),
      child: ListView(
        padding: EdgeInsets.fromLTRB(16, 8, 16, 32 + (widget.embedded ? MediaQuery.paddingOf(context).bottom : 0)),
        children: [
          if (!_loaded)
            Semantics(
              label: 'Loading',
              liveRegion: true,
              child: const SkeletonPulse(
                child: Column(children: [SkeletonBlock(height: 170, radius: 16), SkeletonBlock(height: 170, radius: 16)]),
              ),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk)),
            ),
          if (_gmailLost)
            ListTile(
              key: const ValueKey('gmail-reconnect'),
              contentPadding: EdgeInsets.zero,
              leading: Icon(Icons.sync_problem, color: p.warnInk),
              title: const Text('Reconnect Gmail'),
              trailing: const Icon(Icons.chevron_right),
              onTap: _reconnectGmail,
            ),
          if (empty) FadeSlideIn(child: _Empty()),
          if (_pending.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 10, left: 2),
              child: Text(
                '${_pending.length} to review',
                style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.textMuted),
              ),
            ),
          MotionList(children: [
          for (final (i, d) in _pending.indexed)
            FadeSlideIn(key: ValueKey('card-${d['id']}'), index: i, child: _DetectionCard(
              key: ValueKey('detection-${d['id']}'),
              detection: d,
              repeatNote: _repeatNotes['${d['id']}'],
              categories: _categories,
              accounts: accounts,
              accountId: _accountFor(d),
              onAccount: (id) => setState(() => _accountPicks['${d['id']}'] = id),
              busy: _busy.contains('${d['id']}'),
              place: _places['${d['id']}'],
              note: _notes['${d['id']}'] ?? _suggestedNote(d),
              onNote: (text) => _notes['${d['id']}'] = text,
              accountName: (id) => _accountLabel(accounts, id),
              onCategory: (c, as) => _category(d, c, as),
              onOther: (as) => _other(d, as),
              onTransfer: (other) => _transfer(d, otherAccountId: other),
              onPlace: () => _pickPlace(d),
              onEdit: () => _editAll(d),
              onIgnore: () => _submit(d, null, done: 'Ignored'),
            )),
          ]),
          if (_waiting.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text(
              'Waiting to send',
              style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.textMuted),
            ),
            const SizedBox(height: 6),
            for (final w in _waiting)
              ListTile(
                key: ValueKey('waiting-${w['localId']}'),
                contentPadding: EdgeInsets.zero,
                leading: Icon(Icons.schedule, color: p.textMuted),
                title: Text(_title(Map<String, dynamic>.from(w['detection'] as Map))),
                subtitle: Text(
                  w['answer'] == null ? 'Sends when you\u2019re online' : 'Answered, sends when you\u2019re online',
                ),
              ),
          ],
        ],
      ),
    );
    if (widget.embedded) return list;
    return SubPage(title: 'Detected transactions', child: list);
  }
}

class _Empty extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 56, horizontal: 24),
      child: Column(
        children: [
          Icon(Icons.mark_email_read_outlined, size: 40, color: p.textMuted),
          const SizedBox(height: 12),
          Text(
            'All caught up',
            style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: p.text),
          ),
          const SizedBox(height: 4),
          Text(
            'Bank SMS you don\u2019t answer from the notification wait here.',
            textAlign: TextAlign.center,
            style: AppTypography.inter(fontSize: 13, color: p.textMuted),
          ),
        ],
      ),
    );
  }
}

bool _hasSmsLocation(Map<String, dynamic> d) => d['locationLat'] is num && d['locationLng'] is num;

/// What to call it: the name the user gave this payee before, or the bank's wording made readable.
String _suggestedNote(Map<String, dynamic> d) => '${d['suggestedNote'] ?? d['counterparty'] ?? ''}'.trim();

/// How the user's own answers say to log it (ADR 0103): spend, income, refund or transfer.
String? _learnedKind(Map<String, dynamic> d) => d['suggestedKind'] == null ? null : '${d['suggestedKind']}';

/// The other account of a transfer: named in the SMS, else the one the user's answers point to.
String? _otherIdOf(Map<String, dynamic> d) {
  final named = d['otherAccountId'] ?? (_learnedKind(d) == 'transfer' ? d['suggestedOtherAccountId'] : null);
  return named == null ? null : '$named';
}

/// Every account a detection can land on or move money to.
List<Account> _accounts(BudgetProvider b) {
  final seen = <String>{};
  return [
    for (final a in [...b.bankAccountModels, ...b.walletModels, ...b.cardAccountModels])
      if (!a.isArchived && seen.add(a.id)) a,
  ];
}

String _digits(Account a) {
  final d = (a.accountNumberMasked ?? '').replaceAll(RegExp(r'\D'), '');
  return d.length > 4 ? d.substring(d.length - 4) : d;
}

String _labelOf(Account a) => _digits(a).isEmpty ? a.name : '${a.name} ··${_digits(a)}';

String? _accountLabel(List<Account> accounts, Object? id) {
  if (id == null) return null;
  for (final a in accounts) {
    if (a.id == '$id') return _labelOf(a);
  }
  return null;
}

Future<String?> _pickAccount(BuildContext context, List<Account> accounts, {required String title}) =>
    showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
              child: Text(
                title,
                style: AppTypography.inter(fontSize: 17, fontWeight: FontWeight.w700, color: c.palette.text),
              ),
            ),
            if (accounts.isEmpty) const ListTile(title: Text('Add another account first')),
            for (final a in accounts)
              ListTile(
                key: ValueKey('pick-account-${a.id}'),
                leading: Icon(
                  a.kind == AccountKind.wallet ? Icons.account_balance_wallet_outlined : Icons.account_balance_outlined,
                ),
                title: Text(_labelOf(a)),
                subtitle: a.institution == null || a.institution!.isEmpty ? null : Text(a.institution!),
                onTap: () => Navigator.of(c).pop(a.id),
              ),
          ],
        ),
      ),
    );

String _repeatNote(Map<String, dynamic> r) {
  final ago = (r['minutesAgo'] as num?)?.toInt() ?? 0;
  final who = '${r['counterparty'] ?? ''}'.trim();
  return 'Looks like a repeat of the same amount${who.isEmpty ? '' : ' at $who'} '
      '${ago < 1 ? 'under a minute' : '$ago min'} ago. Log it only if it was a separate payment.';
}

String _money(Map<String, dynamic> d) {
  final amount = (d['amount'] as num?)?.toInt() ?? 0;
  final currency = '${d['currency'] ?? 'INR'}';
  return currency == 'INR' ? formatCurrency(amount, symbol: '₹') : '$currency ${(amount / 100).toStringAsFixed(2)}';
}

String _title(Map<String, dynamic> d) {
  final who = _suggestedNote(d);
  final dir = d['direction'] == 'debit' ? 'debit' : 'credit';
  return who.isEmpty ? '${_money(d)} $dir' : '${_money(d)} $dir · $who';
}

class _DetectionCard extends StatelessWidget {
  const _DetectionCard({
    super.key,
    required this.detection,
    this.repeatNote,
    required this.categories,
    required this.accounts,
    required this.accountId,
    required this.busy,
    required this.place,
    required this.note,
    required this.onNote,
    required this.accountName,
    required this.onAccount,
    required this.onCategory,
    required this.onOther,
    required this.onTransfer,
    required this.onPlace,
    required this.onEdit,
    required this.onIgnore,
  });

  final Map<String, dynamic> detection;
  final String? repeatNote;
  final List<String> categories;
  final List<Account> accounts;

  /// The account it logs to: picked on the card, else the one the server matched.
  final String? accountId;
  final bool busy;
  final EntryPlace? place;
  final String note;
  final ValueChanged<String> onNote;
  final String? Function(Object? id) accountName;
  final ValueChanged<String> onAccount;
  final void Function(String category, String as) onCategory;
  final void Function(String as) onOther;
  final void Function(String? otherAccountId) onTransfer;
  final VoidCallback onPlace;
  final VoidCallback onEdit;
  final VoidCallback onIgnore;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final d = detection;
    final debit = d['direction'] == 'debit';
    final last4 = '${d['last4'] ?? ''}';
    final bank = '${d['bankCode'] ?? ''}';
    final card = d['instrument'] == 'card';
    final source = [if (bank.isNotEmpty) bank, if (card) 'card', if (last4.isNotEmpty) '··$last4'].join(' ');
    final meta = [
      source,
      formatDisplayDate('${d['txnDate'] ?? ''}', includeWeekday: false),
    ].where((t) => t.trim().isNotEmpty).join(' · ');
    final snippet = '${d['snippet'] ?? ''}';
    final foreign = '${d['currency'] ?? 'INR'}' != 'INR';
    final who = '${d['counterparty'] ?? ''}'.trim();
    final otherId = _otherIdOf(d);
    final otherDigits = '${d['otherLast4'] ?? ''}';
    final other =
        accountName(otherId) ??
        (otherId == null ? null : (otherDigits.isEmpty ? 'other account' : 'account ··$otherDigits'));
    final looksTransfer = d['isTransfer'] == true || _learnedKind(d) == 'transfer' || other != null;
    final suggested = '${d['suggestedCategory'] ?? ''}'.trim();
    final cats = debit
        ? [
            if (suggested.isNotEmpty) suggested,
            for (final c in categories)
              if (c.toLowerCase() != suggested.toLowerCase()) c,
          ]
        : const ['Income', 'Refund'];
    final tint = debit ? p.badInk : p.goodInk;
    final placeSet = place != null && !place!.isEmpty;
    final placeText = placeSet
        ? place!.name
        : _hasSmsLocation(d)
        ? 'Where you were'
        : 'Add a place';

    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      // Solid, like every card: a blur per card made this list slow to open
      child: Container(
        clipBehavior: Clip.antiAlias, // the chip rails scroll out under its edge
        decoration: BoxDecoration(
          color: p.glassFill,
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: p.glassEdge, width: 0.8),
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 14, 8, 12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(color: tint.withValues(alpha: 0.12), shape: BoxShape.circle),
                    child: Icon(
                      looksTransfer
                          ? Icons.swap_horiz
                          : card
                          ? Icons.credit_card
                          : (debit ? Icons.north_east : Icons.south_west),
                      size: 20,
                      color: tint,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // One line of text: "₹450.00 debit · SWIGGY"
                        Text(
                          _title(d),
                          style: AppTypography.inter(
                            fontSize: 17,
                            fontWeight: FontWeight.w700,
                            color: debit ? p.text : p.goodInk,
                          ),
                        ),
                        const SizedBox(height: 2),
                        Text(meta, style: AppTypography.inter(fontSize: 12.5, color: p.textMuted)),
                      ],
                    ),
                  ),
                  IconButton(
                    key: const ValueKey('detection-edit'),
                    tooltip: 'Edit',
                    icon: Icon(Icons.edit_outlined, size: 20, color: p.textSecondary),
                    onPressed: busy ? null : onEdit,
                  ),
                ],
              ),
              if (snippet.isNotEmpty) ...[
                const SizedBox(height: 8),
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Text(
                    snippet,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textSecondary),
                  ),
                ),
              ],
              if (repeatNote != null) _Note(icon: Icons.content_copy, text: repeatNote!, color: p.warnInk),
              if (foreign) _Note(icon: Icons.currency_exchange, text: 'Charged in ${d['currency']}', color: p.warnInk),
              if (looksTransfer)
                _Note(
                  icon: Icons.swap_horiz,
                  color: p.indigo,
                  text: other != null
                      ? 'Looks like a transfer ${debit ? 'to' : 'from'} your $other'
                      : 'Looks like a bank transfer${who.isEmpty ? '' : ' with $who'}',
                ),
              const SizedBox(height: 10),
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: _NoteField(initial: note, enabled: !busy, onChanged: onNote),
              ),
              const SizedBox(height: 12),
              if (accounts.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(right: 8, bottom: 10),
                  child: ChoiceRail<String>(
                    key: const ValueKey('detection-account'),
                    label: debit ? 'Paid from' : 'Into',
                    value: accountId,
                    options: [
                      for (final a in accounts)
                        RailOption(
                          a.id,
                          _labelOf(a),
                          icon: a.isCard
                              ? Icons.credit_card
                              : a.kind == AccountKind.wallet
                              ? Icons.account_balance_wallet_outlined
                              : Icons.account_balance_outlined,
                          key: ValueKey('detection-account-${a.id}'),
                          enabled: !busy,
                        ),
                    ],
                    onSelected: onAccount,
                  ),
                ),
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceRail<String>(
                  key: const ValueKey('detection-category'),
                  label: debit ? 'Category' : 'Log as',
                  value: debit
                      ? (suggested.isEmpty ? null : suggested)
                      : switch (_learnedKind(d)) {
                          'income' => 'Income',
                          'refund' => 'Refund',
                          _ => null,
                        },
                  options: [
                    for (final c in cats) RailOption(c, c, key: ValueKey('detection-cat-$c'), enabled: !busy),
                    if (debit)
                      RailOption(
                        CategoryBook.other,
                        CategoryBook.other,
                        key: const ValueKey('detection-other'),
                        enabled: !busy,
                      ),
                  ],
                  onSelected: (c) {
                    if (!debit) return onCategory(c, c == 'Refund' ? 'refund' : 'income');
                    if (c == CategoryBook.other) return onOther('spend');
                    onCategory(c, 'spend');
                  },
                ),
              ),
              const SizedBox(height: 10),
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  clipBehavior: Clip.none,
                  child: Row(
                    children: [
                      if (other != null)
                        RailChip(
                          key: const ValueKey('detection-transfer-suggested'),
                          label: 'Transfer ${debit ? 'to' : 'from'} $other',
                          icon: Icons.swap_horiz,
                          selected: true,
                          onTap: busy ? null : () => onTransfer(otherId),
                        )
                      else
                        RailChip(
                          key: const ValueKey('detection-transfer'),
                          label: 'Own transfer',
                          icon: Icons.swap_horiz,
                          onTap: busy ? null : () => onTransfer(null),
                        ),
                      const SizedBox(width: 8),
                      RailChip(
                        key: const ValueKey('detection-place'),
                        label: placeText,
                        icon: placeSet || _hasSmsLocation(d) ? Icons.my_location : Icons.place_outlined,
                        onTap: busy ? null : onPlace,
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 4),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton(
                  key: const ValueKey('detection-ignore'),
                  onPressed: busy ? null : onIgnore,
                  child: const Text('Ignore'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The entry's note, edited right on the card.
class _NoteField extends StatefulWidget {
  const _NoteField({required this.initial, required this.enabled, required this.onChanged});
  final String initial;
  final bool enabled;
  final ValueChanged<String> onChanged;

  @override
  State<_NoteField> createState() => _NoteFieldState();
}

class _NoteFieldState extends State<_NoteField> {
  late final _ctrl = TextEditingController(text: widget.initial);

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final radius = BorderRadius.circular(12);
    OutlineInputBorder border(Color c) => OutlineInputBorder(borderRadius: radius, borderSide: BorderSide(color: c));
    // Its own node: without it a screen reader takes the whole card for the text field
    return Semantics(container: true, child: TextField(
      key: const ValueKey('detection-note'),
      controller: _ctrl,
      enabled: widget.enabled,
      onChanged: widget.onChanged,
      onTapOutside: (_) => FocusScope.of(context).unfocus(),
      textInputAction: TextInputAction.done,
      textCapitalization: TextCapitalization.sentences,
      autofillHints: const <String>[],
      inputFormatters: [LengthLimitingTextInputFormatter(80)], // the server's limit for a name
      style: AppTypography.inter(fontSize: 14, color: p.text),
      decoration: InputDecoration(
        isDense: true,
        hintText: 'Note',
        hintStyle: AppTypography.inter(fontSize: 14, color: p.textMuted),
        prefixIcon: Icon(Icons.notes_rounded, size: 18, color: p.textMuted),
        prefixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 48),
        contentPadding: const EdgeInsets.symmetric(vertical: 14),
        filled: true,
        fillColor: p.surfaceSubtle,
        border: border(Colors.transparent),
        enabledBorder: border(Colors.transparent),
        disabledBorder: border(Colors.transparent),
        focusedBorder: border(p.accent),
      ),
    ));
  }
}

class _Note extends StatelessWidget {
  const _Note({required this.icon, required this.text, required this.color});
  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 15, color: color),
        const SizedBox(width: 6),
        Expanded(
          child: Text(text, style: AppTypography.inter(fontSize: 12, height: 1.35, color: color)),
        ),
      ],
    ),
  );
}

/// The confirm request for what the entry sheet saved (spend, refund, income or transfer).
@visibleForTesting
Map<String, dynamic> confirmBodyFromEntry(Map<String, dynamic> d, Map<String, dynamic> e) {
  final amount = (num.tryParse('${e['amount']}') ?? 0).abs().round();
  final location = '${e['location'] ?? ''}'.trim();
  final place = location.isEmpty
      ? const <String, dynamic>{}
      : {'location': location, 'locationLat': e['locationLat'], 'locationLng': e['locationLng']};
  final common = <String, dynamic>{'amount': amount, if (e['date'] != null) 'date': e['date']};
  if (e.containsKey('sourceAccountId')) {
    final src = '${e['sourceAccountId']}';
    final dst = '${e['destinationAccountId']}';
    final debit = d['direction'] == 'debit';
    final note = '${e['note'] ?? ''}'.trim();
    return {
      ...common,
      'as': 'transfer',
      'accountId': debit ? src : dst,
      'otherAccountId': debit ? dst : src,
      if (note.isNotEmpty) 'note': note,
    };
  }
  final account = e['accountId'] ?? e['bankAccountId'] ?? e['walletId'];
  if (e['isIncome'] == true) {
    final note = '${e['note'] ?? ''}'.trim();
    return {
      ...common,
      'as': 'income',
      'category': e['category'] ?? 'Income',
      if (note.isNotEmpty) 'name': note,
      if (account != null) 'accountId': account,
      ...place,
    };
  }
  final name = '${e['description'] ?? ''}'.trim();
  return {
    ...common,
    'as': e['isRefund'] == true ? 'refund' : 'spend',
    'category': e['category'] ?? 'Other',
    if (name.isNotEmpty) 'name': name,
    if (account != null) 'accountId': account,
    ...place,
  };
}
