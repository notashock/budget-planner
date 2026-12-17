import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../providers/budget_provider.dart';
import '../services/api_service.dart';
import '../services/capture_hooks.dart';
import '../services/capture_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

/// Detected Transactions (plan section 1.3): bank alerts not answered from the
/// notification. Each one is logged with a category, or ignored. Nothing
/// reaches the ledger until the user picks one.
class DetectionsScreen extends StatefulWidget {
  const DetectionsScreen({super.key});

  @override
  State<DetectionsScreen> createState() => _DetectionsScreenState();
}

class _DetectionsScreenState extends State<DetectionsScreen> {
  final _api = ApiService();
  List<Map<String, dynamic>> _pending = const [];

  /// Captured on this phone but not on the server yet (offline, or just arrived).
  List<Map<String, dynamic>> _waiting = const [];

  /// Server id -> "possible repeat" note the phone attached when it captured it.
  Map<String, String> _repeatNotes = const {};
  List<String> _categories = const ['Food', 'Shopping', 'Travel', 'Utilities'];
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

  Future<void> _answer(Map<String, dynamic> d, {String? category, String? as, bool ignore = false}) async {
    final id = '${d['id']}';
    int? rupees;
    if (!ignore && '${d['currency'] ?? 'INR'}' != 'INR') {
      rupees = await _askRupees(d);
      if (rupees == null || !mounted) return;
    }
    setState(() => _busy.add(id));
    final messenger = ScaffoldMessenger.of(context);
    final budget = context.read<BudgetProvider>();
    try {
      if (ignore) {
        await _api.ignoreDetection(id);
      } else {
        await _api.confirmDetection(id, {'as': as, 'category': category, if (rupees != null) 'amount': rupees});
      }
      await CaptureService.instance.markAnswered(id);
      if (!mounted) return;
      setState(
        () => _pending = [
          for (final p in _pending)
            if ('${p['id']}' != id) p,
        ],
      );
      if (!ignore) {
        messenger.showSnackBar(SnackBar(content: Text('Logged as $category')));
        budget.refresh();
      }
    } on ApiException catch (e) {
      // Answered somewhere else already (the notification, the web): just drop it here.
      if (e.statusCode == 409) {
        if (mounted) {
          setState(
            () => _pending = [
              for (final p in _pending)
                if ('${p['id']}' != id) p,
            ],
          );
        }
      } else {
        messenger.showSnackBar(SnackBar(content: Text('Couldn\u2019t save: ${e.message}')));
      }
    } finally {
      if (mounted) setState(() => _busy.remove(id));
    }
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
    if (category.isNotEmpty) await _answer(d, category: category, as: as);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final empty = !_loading && _pending.isEmpty && _waiting.isEmpty;
    return Scaffold(
      appBar: AppBar(title: const Text('Detected transactions')),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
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
            if (empty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 48),
                child: Text(
                  'Nothing to review. Bank SMS you don\u2019t answer from the notification wait here.',
                  textAlign: TextAlign.center,
                  style: AppTypography.inter(fontSize: 14, color: p.textMuted),
                ),
              ),
            for (final d in _pending)
              _DetectionCard(
                key: ValueKey('detection-${d['id']}'),
                detection: d,
                repeatNote: _repeatNotes['${d['id']}'],
                categories: _categories,
                busy: _busy.contains('${d['id']}'),
                onCategory: (c, as) => _answer(d, category: c, as: as),
                onOther: (as) => _other(d, as),
                onIgnore: () => _answer(d, ignore: true),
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
      ),
    );
  }
}

String _repeatNote(Map<String, dynamic> r) {
  final ago = (r['minutesAgo'] as num?)?.toInt() ?? 0;
  final who = '${r['counterparty'] ?? ''}'.trim();
  return 'Looks like a repeat of the same amount${who.isEmpty ? '' : ' at $who'} '
      '${ago < 1 ? 'under a minute' : '$ago min'} ago. Log it only if it was a separate payment.';
}

String _title(Map<String, dynamic> d) {
  final amount = (d['amount'] as num?)?.toInt() ?? 0;
  final currency = '${d['currency'] ?? 'INR'}';
  final money = currency == 'INR'
      ? formatCurrency(amount, symbol: '₹')
      : '$currency ${(amount / 100).toStringAsFixed(2)}';
  final who = '${d['counterparty'] ?? ''}'.trim();
  final dir = d['direction'] == 'debit' ? 'debit' : 'credit';
  return who.isEmpty ? '$money $dir' : '$money $dir · $who';
}

class _DetectionCard extends StatelessWidget {
  const _DetectionCard({
    super.key,
    required this.detection,
    this.repeatNote,
    required this.categories,
    required this.busy,
    required this.onCategory,
    required this.onOther,
    required this.onIgnore,
  });

  final Map<String, dynamic> detection;
  final String? repeatNote;
  final List<String> categories;
  final bool busy;
  final void Function(String category, String as) onCategory;
  final void Function(String as) onOther;
  final VoidCallback onIgnore;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final d = detection;
    final debit = d['direction'] == 'debit';
    final last4 = '${d['last4'] ?? ''}';
    final bank = '${d['bankCode'] ?? ''}';
    final where = [if (bank.isNotEmpty) bank, if (last4.isNotEmpty) '··$last4', '${d['txnDate'] ?? ''}'].join(' · ');
    final snippet = '${d['snippet'] ?? ''}';
    final foreign = '${d['currency'] ?? 'INR'}' != 'INR';
    // Credits: income, or a refund of an earlier spend.
    final choices = debit ? [for (final c in categories) (c, 'spend')] : [('Income', 'income'), ('Refund', 'refund')];

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _title(d),
              style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: debit ? p.text : p.goodInk),
            ),
            const SizedBox(height: 2),
            Text(where, style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
            if (snippet.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(snippet, style: AppTypography.inter(fontSize: 12, height: 1.35, color: p.textSecondary)),
            ],
            if (repeatNote != null) ...[
              const SizedBox(height: 6),
              Text(repeatNote!, style: AppTypography.inter(fontSize: 12, color: p.warnInk)),
            ],
            if (foreign) ...[
              const SizedBox(height: 6),
              Text(
                'Charged in ${d['currency']}: you\u2019ll be asked for the rupee amount.',
                style: AppTypography.inter(fontSize: 12, color: p.warnInk),
              ),
            ],
            const SizedBox(height: 8),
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
              ],
            ),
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
    );
  }
}
