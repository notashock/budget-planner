import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../engine/places.dart';
import '../models/account.dart';
import '../providers/budget_provider.dart';
import '../services/api_service.dart';
import '../services/capture_hooks.dart';
import '../services/capture_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/app_date_picker.dart';
import '../widgets/place_picker_sheet.dart';
import '../widgets/screen_header.dart';

/// Detected Transactions (plan section 1.3): bank alerts not answered from the
/// notification. Each one is logged with a category, as a transfer between
/// your own accounts, edited in full, or ignored. Nothing reaches the ledger
/// until the user picks one. Spends and income always carry a place: the spot
/// the phone was at when the SMS came in, or one the user picks.
class DetectionsScreen extends StatefulWidget {
  const DetectionsScreen({super.key, this.embedded = false});

  /// A tab of the app shell (its header is the shell's), not a pushed page.
  final bool embedded;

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
  List<String> _categories = const ['Food', 'Shopping', 'Travel', 'Utilities'];

  /// Places picked on a card before choosing a category.
  final Map<String, EntryPlace> _places = {};
  final Set<String> _busy = {};
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final capture = CaptureService.instance;
    final budget = context.read<BudgetProvider>();
    await capture.flush();
    try {
      final cats = await captureCategories(budget);
      final results = await Future.wait([_api.getDetections(), capture.localQueue()]);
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
      });
    } on ApiException catch (e) {
      final local = await capture.localQueue();
      if (!mounted) return;
      setState(() {
        _error = e.message;
        _waiting = [
          for (final i in local)
            if (i['state'] == 'queued') i,
        ];
        _loading = false;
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
  });

  Future<void> _category(Map<String, dynamic> d, String category, String as) async {
    final place = _placeKinds.contains(as) ? await _placeFor(d) : const <String, dynamic>{};
    if (place == null) return;
    await _submit(d, {'as': as, 'category': category, ...place}, done: 'Logged as $category');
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
    final accounts = _accounts(context.read<BudgetProvider>());
    var other = otherAccountId;
    if (other == null) {
      final own = '${d['accountId'] ?? ''}';
      other = await _pickAccount(context, [
        for (final a in accounts)
          if (a.id != own) a,
      ], title: d['direction'] == 'debit' ? 'Moved to which account?' : 'Moved from which account?');
      if (other == null) return;
    }
    await _submit(d, {'as': 'transfer', 'otherAccountId': other}, done: 'Logged as a transfer');
  }

  Future<void> _pickPlace(Map<String, dynamic> d) async {
    final id = '${d['id']}';
    final place = await PlacePickerSheet.show(context, initial: _places[id] ?? EntryPlace.none);
    if (place != null && mounted) setState(() => _places[id] = place);
  }

  Future<void> _editAll(Map<String, dynamic> d) async {
    final budget = context.read<BudgetProvider>();
    final body = await showModalBottomSheet<Map<String, dynamic>>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => ChangeNotifierProvider.value(
        value: budget,
        child: _DetectionEditSheet(
          detection: d,
          categories: _categories,
          accounts: _accounts(budget),
          place: _places['${d['id']}'],
        ),
      ),
    );
    if (body == null || !mounted) return;
    await _submit(d, body, done: body['as'] == 'transfer' ? 'Logged as a transfer' : 'Saved');
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final empty = !_loading && _pending.isEmpty && _waiting.isEmpty;
    final accounts = _accounts(context.watch<BudgetProvider>());
    final list = RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: EdgeInsets.fromLTRB(16, 8, 16, 32 + (widget.embedded ? MediaQuery.paddingOf(context).bottom : 0)),
        children: [
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk)),
            ),
          if (empty) _Empty(),
          if (_pending.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 10, left: 2),
              child: Text(
                '${_pending.length} to review',
                style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.textMuted),
              ),
            ),
          for (final d in _pending)
            _DetectionCard(
              key: ValueKey('detection-${d['id']}'),
              detection: d,
              repeatNote: _repeatNotes['${d['id']}'],
              categories: _categories,
              busy: _busy.contains('${d['id']}'),
              place: _places['${d['id']}'],
              accountName: (id) => _accountLabel(accounts, id),
              onCategory: (c, as) => _category(d, c, as),
              onOther: (as) => _other(d, as),
              onTransfer: (other) => _transfer(d, otherAccountId: other),
              onPlace: () => _pickPlace(d),
              onEdit: () => _editAll(d),
              onIgnore: () => _submit(d, null, done: 'Ignored'),
            ),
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
  final who = '${d['counterparty'] ?? ''}'.trim();
  final dir = d['direction'] == 'debit' ? 'debit' : 'credit';
  return who.isEmpty ? '${_money(d)} $dir' : '${_money(d)} $dir · $who';
}

class _DetectionCard extends StatelessWidget {
  const _DetectionCard({
    super.key,
    required this.detection,
    this.repeatNote,
    required this.categories,
    required this.busy,
    required this.place,
    required this.accountName,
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
  final bool busy;
  final EntryPlace? place;
  final String? Function(Object? id) accountName;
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
    final own = accountName(d['accountId']);
    final where = [
      own ?? [if (bank.isNotEmpty) bank, if (last4.isNotEmpty) '··$last4'].join(' '),
      formatDisplayDate('${d['txnDate'] ?? ''}', includeWeekday: false),
    ].where((s) => s.trim().isNotEmpty).join(' · ');
    final snippet = '${d['snippet'] ?? ''}';
    final foreign = '${d['currency'] ?? 'INR'}' != 'INR';
    final who = '${d['counterparty'] ?? ''}'.trim();
    final otherId = d['otherAccountId'] == null ? null : '${d['otherAccountId']}';
    final otherDigits = '${d['otherLast4'] ?? ''}';
    final other =
        accountName(otherId) ??
        (otherId == null ? null : (otherDigits.isEmpty ? 'other account' : 'account ··$otherDigits'));
    final looksTransfer = d['isTransfer'] == true || other != null;
    // Credits: income, or a refund of an earlier spend.
    final choices = debit ? [for (final c in categories) (c, 'spend')] : [('Income', 'income'), ('Refund', 'refund')];
    final tint = debit ? p.badInk : p.goodInk;

    final placeText = place != null && !place!.isEmpty
        ? place!.name
        : _hasSmsLocation(d)
        ? 'Where you were when the SMS came'
        : 'Add a place';

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 12, 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(color: tint.withValues(alpha: 0.12), shape: BoxShape.circle),
                  child: Icon(
                    looksTransfer ? Icons.swap_horiz : (debit ? Icons.north_east : Icons.south_west),
                    size: 20,
                    color: tint,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Kept as one line of text: "₹450.00 debit · SWIGGY"
                      Text(
                        _title(d),
                        style: AppTypography.inter(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                          color: debit ? p.text : p.goodInk,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(where, style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                    ],
                  ),
                ),
                IconButton(
                  key: const ValueKey('detection-edit'),
                  tooltip: 'Edit everything',
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.edit_outlined, size: 20),
                  onPressed: busy ? null : onEdit,
                ),
              ],
            ),
            if (snippet.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                snippet,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textSecondary),
              ),
            ],
            if (repeatNote != null) _Note(icon: Icons.content_copy, text: repeatNote!, color: p.warnInk),
            if (foreign)
              _Note(
                icon: Icons.currency_exchange,
                text: 'Charged in ${d['currency']}: you\u2019ll be asked for the rupee amount.',
                color: p.warnInk,
              ),
            if (looksTransfer)
              _Note(
                icon: Icons.swap_horiz,
                color: p.indigo,
                text: other != null
                    ? 'Looks like a transfer ${debit ? 'to' : 'from'} your $other'
                    : 'Looks like a bank transfer${who.isEmpty ? '' : ' with $who'}. Was it between your own accounts?',
              ),
            const SizedBox(height: 10),
            if (other != null) ...[
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  key: const ValueKey('detection-transfer-suggested'),
                  icon: const Icon(Icons.swap_horiz, size: 18),
                  label: Text('Log transfer ${debit ? 'to' : 'from'} $other'),
                  onPressed: busy ? null : () => onTransfer(otherId),
                ),
              ),
              const SizedBox(height: 6),
            ],
            // Place for a spend or income: picked here, or the SMS-time spot
            InkWell(
              key: const ValueKey('detection-place'),
              borderRadius: BorderRadius.circular(8),
              onTap: busy ? null : onPlace,
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 6),
                child: Row(
                  children: [
                    Icon(
                      place != null && place!.hasCoordinates || _hasSmsLocation(d)
                          ? Icons.my_location
                          : Icons.place_outlined,
                      size: 16,
                      color: placeText == 'Add a place' ? p.warnInk : p.textMuted,
                    ),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        placeText,
                        overflow: TextOverflow.ellipsis,
                        style: AppTypography.inter(
                          fontSize: 13,
                          fontWeight: placeText == 'Add a place' ? FontWeight.w600 : FontWeight.w400,
                          color: placeText == 'Add a place' ? p.warnInk : p.textSecondary,
                        ),
                      ),
                    ),
                    Text('Change', style: AppTypography.inter(fontSize: 12, color: p.textMuted)),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                for (final (label, kind) in choices)
                  ActionChip(
                    key: ValueKey('detection-cat-$label'),
                    label: Text(label),
                    onPressed: busy ? null : () => onCategory(label, kind),
                  ),
                if (debit) ActionChip(label: const Text('Other…'), onPressed: busy ? null : () => onOther('spend')),
                if (other == null)
                  ActionChip(
                    key: const ValueKey('detection-transfer'),
                    avatar: const Icon(Icons.swap_horiz, size: 16),
                    label: const Text('Own transfer…'),
                    onPressed: busy ? null : () => onTransfer(null),
                  ),
              ],
            ),
            Row(
              children: [
                TextButton.icon(
                  key: const ValueKey('detection-edit-all'),
                  icon: const Icon(Icons.tune, size: 18),
                  label: const Text('Edit everything'),
                  onPressed: busy ? null : onEdit,
                ),
                const Spacer(),
                TextButton(
                  key: const ValueKey('detection-ignore'),
                  onPressed: busy ? null : onIgnore,
                  child: const Text('Ignore'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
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

/// "Edit everything": the whole entry before it is logged (type, name,
/// amount, date, category, accounts, note, place). Returns the confirm body.
class _DetectionEditSheet extends StatefulWidget {
  const _DetectionEditSheet({
    required this.detection,
    required this.categories,
    required this.accounts,
    required this.place,
  });

  final Map<String, dynamic> detection;
  final List<String> categories;
  final List<Account> accounts;
  final EntryPlace? place;

  @override
  State<_DetectionEditSheet> createState() => _DetectionEditSheetState();
}

class _DetectionEditSheetState extends State<_DetectionEditSheet> {
  late final Map<String, dynamic> d = widget.detection;
  late final bool _debit = d['direction'] == 'debit';
  late String _as = d['otherAccountId'] != null ? 'transfer' : (_debit ? 'spend' : 'income');
  late final _name = TextEditingController(text: '${d['counterparty'] ?? ''}'.trim());
  late final _amount = TextEditingController(text: _amountText());
  late final _category = TextEditingController(text: _debit ? '' : 'Income');
  final _note = TextEditingController();
  late DateTime _date = DateTime.tryParse('${d['txnDate'] ?? ''}') ?? DateTime.now();
  late String? _account = _validAccount(d['accountId']);
  late String? _other = _validAccount(d['otherAccountId']);
  late EntryPlace _place = widget.place ?? EntryPlace.none;
  String? _error;

  bool get _foreign => '${d['currency'] ?? 'INR'}' != 'INR';

  String _amountText() {
    if (_foreign) return '';
    final minor = (d['amount'] as num?)?.toInt() ?? 0;
    return (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2);
  }

  String? _validAccount(Object? id) => id != null && widget.accounts.any((a) => a.id == '$id') ? '$id' : null;

  @override
  void dispose() {
    for (final c in [_name, _amount, _category, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  String _iso(DateTime t) =>
      '${t.year.toString().padLeft(4, '0')}-${t.month.toString().padLeft(2, '0')}-${t.day.toString().padLeft(2, '0')}';

  void _save() {
    final rupees = double.tryParse(_amount.text.replaceAll(',', '').trim());
    if (rupees == null || rupees <= 0) return setState(() => _error = 'Enter the amount in ₹');
    final transfer = _as == 'transfer';
    if (transfer && _other == null) return setState(() => _error = 'Pick the other account');
    if (transfer && _other == _account) return setState(() => _error = 'Pick two different accounts');
    final needsPlace = _placeKinds.contains(_as);
    if (needsPlace && _place.isEmpty && !_hasSmsLocation(d)) return setState(() => _error = 'Add a place');
    final category = _category.text.trim();
    Navigator.of(context).pop(<String, dynamic>{
      'as': _as,
      'amount': (rupees * 100).round(),
      'date': _iso(_date),
      if (_name.text.trim().isNotEmpty) 'name': _name.text.trim(),
      if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
      if (_account != null) 'accountId': _account,
      if (transfer) 'otherAccountId': _other,
      if (!transfer && category.isNotEmpty) 'category': category,
      if (needsPlace && !_place.isEmpty) ..._place.toPayload(),
    });
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final kinds = _debit
        ? const [('spend', 'Spend'), ('transfer', 'Transfer')]
        : const [('income', 'Income'), ('refund', 'Refund'), ('transfer', 'Transfer')];
    final transfer = _as == 'transfer';
    final accountItems = [
      for (final a in widget.accounts)
        DropdownMenuItem(
          value: a.id,
          child: Text(_labelOf(a), overflow: TextOverflow.ellipsis),
        ),
    ];
    final suggestions = _debit ? widget.categories : const ['Income', 'Salary', 'Refund', 'Interest'];

    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Edit before logging',
                style: AppTypography.inter(fontSize: 18, fontWeight: FontWeight.w700, color: p.text),
              ),
              const SizedBox(height: 2),
              Text(_title(d), style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
              const SizedBox(height: 14),
              SegmentedButton<String>(
                key: const ValueKey('edit-kind'),
                segments: [for (final (v, l) in kinds) ButtonSegment(value: v, label: Text(l))],
                selected: {_as},
                showSelectedIcon: false,
                onSelectionChanged: (s) => setState(() {
                  _as = s.first;
                  _error = null;
                }),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const ValueKey('edit-name'),
                controller: _name,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(labelText: 'Name'),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      key: const ValueKey('edit-amount'),
                      controller: _amount,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: InputDecoration(
                        labelText: _foreign ? 'Amount in ₹ (charged in ${d['currency']})' : 'Amount',
                        prefixText: '₹ ',
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: InkWell(
                      key: const ValueKey('edit-date'),
                      onTap: () async {
                        final picked = await showAppDatePicker(context, _date);
                        if (picked != null) setState(() => _date = picked);
                      },
                      child: InputDecorator(
                        decoration: const InputDecoration(labelText: 'Date'),
                        child: Text(_iso(_date)),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                key: const ValueKey('edit-account'),
                initialValue: _account,
                isExpanded: true,
                items: accountItems,
                decoration: InputDecoration(labelText: transfer ? (_debit ? 'From' : 'Into') : 'Account'),
                onChanged: (v) => setState(() => _account = v),
              ),
              if (transfer) ...[
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  key: const ValueKey('edit-other-account'),
                  initialValue: _other,
                  isExpanded: true,
                  items: accountItems,
                  decoration: InputDecoration(labelText: _debit ? 'To' : 'From'),
                  onChanged: (v) => setState(() => _other = v),
                ),
              ] else ...[
                const SizedBox(height: 10),
                TextField(
                  key: const ValueKey('edit-category'),
                  controller: _category,
                  textCapitalization: TextCapitalization.words,
                  decoration: const InputDecoration(labelText: 'Category'),
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 2,
                  children: [
                    for (final c in suggestions)
                      ChoiceChip(
                        label: Text(c),
                        selected: _category.text.trim().toLowerCase() == c.toLowerCase(),
                        onSelected: (_) => setState(() => _category.text = c),
                      ),
                  ],
                ),
                const SizedBox(height: 10),
                InkWell(
                  key: const ValueKey('edit-place'),
                  onTap: () async {
                    final picked = await PlacePickerSheet.show(context, initial: _place);
                    if (picked != null) setState(() => _place = picked);
                  },
                  child: InputDecorator(
                    decoration: const InputDecoration(
                      labelText: 'Place (required)',
                      suffixIcon: Icon(Icons.place_outlined),
                    ),
                    child: Text(
                      !_place.isEmpty
                          ? _place.name
                          : _hasSmsLocation(d)
                          ? 'Where you were when the SMS came'
                          : 'Tap to add',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              ],
              const SizedBox(height: 10),
              TextField(
                key: const ValueKey('edit-note'),
                controller: _note,
                maxLines: 2,
                decoration: const InputDecoration(labelText: 'Note (optional)'),
              ),
              if (_error != null) ...[
                const SizedBox(height: 10),
                Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk)),
              ],
              const SizedBox(height: 16),
              FilledButton(key: const ValueKey('edit-save'), onPressed: _save, child: const Text('Log it')),
            ],
          ),
        ),
      ),
    );
  }
}
