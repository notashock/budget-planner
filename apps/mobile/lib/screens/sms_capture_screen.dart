import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../engine/currency.dart';
import '../providers/auth_provider.dart';
import '../providers/budget_provider.dart';
import '../services/api_service.dart';
import '../services/capture_hooks.dart';
import '../services/capture_service.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/form_rows.dart';
import 'detections_screen.dart';
import '../widgets/screen_header.dart';
import '../widgets/tab_states.dart';

/// Settings > Bank SMS: the disclosure, the on switch, permissions, bank discovery
/// (plan section 3c) and a box to try the parser on any message.
class SmsCaptureScreen extends StatefulWidget {
  const SmsCaptureScreen({super.key});

  @override
  State<SmsCaptureScreen> createState() => _SmsCaptureScreenState();
}

class _SmsCaptureScreenState extends State<SmsCaptureScreen> with WidgetsBindingObserver {
  final _capture = CaptureService.instance;
  CaptureStatus _status = const CaptureStatus();
  bool _loaded = false;
  bool _busy = false;
  String? _error;

  List<DiscoveredBank>? _found;
  final Map<DiscoveredBank, bool> _choices = {};
  bool _scanning = false;
  bool _banksSaved = false;

  final _testText = TextEditingController();
  final _testSender = TextEditingController();
  Map<String, dynamic>? _testResult;
  bool _tested = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _testText.dispose();
    _testSender.dispose();
    super.dispose();
  }

  // Back from Android's app settings (permissions changed there).
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _refresh() async {
    final s = await _capture.status();
    if (!mounted) return;
    setState(() {
      _status = s;
      _loaded = true;
    });
  }

  String? get _userId => context.read<AuthProvider>().user?['id']?.toString();

  Future<void> _turnOn() async {
    final userId = _userId;
    if (userId == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final granted = await _capture.requestPermissions();
      if (!granted) {
        setState(() => _error = 'Budget Planner needs permission to read SMS to find bank alerts.');
        return;
      }
      if (!mounted) return;
      final cats = await captureCategories(context.read<BudgetProvider>());
      await _capture.enable(userId: userId, quickCategories: cats.quick, knownCategories: cats.known);
      await _refresh();
      await _scan();
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _turnOff() async {
    setState(() => _busy = true);
    await _capture.disable();
    await _refresh();
    if (!mounted) return;
    setState(() {
      _busy = false;
      _found = null;
      _choices.clear();
    });
  }

  Future<void> _scan() async {
    setState(() {
      _scanning = true;
      _banksSaved = false;
      _error = null;
    });
    try {
      final found = await _capture.discover();
      if (!mounted) return;
      setState(() {
        _found = found;
        _choices
          ..clear()
          // Banks and card issuers from the seed list start ticked; wallets and unknown senders don't.
          ..addEntries(
            found.map(
              (b) => MapEntry(b, !b.ignored && (b.tracked || (b.known && (b.type == 'bank' || b.type == 'card')))),
            ),
          );
      });
    } catch (e) {
      if (mounted) setState(() => _error = 'Couldn\u2019t read your messages: $e');
    } finally {
      if (mounted) setState(() => _scanning = false);
    }
  }

  Future<void> _saveBanks() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await _capture.saveBanks(_choices);
      await _refresh();
      if (mounted) setState(() => _banksSaved = true);
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _test() async {
    final text = _testText.text.trim();
    if (text.isEmpty) return;
    final out = await _capture.parse(text, sender: _testSender.text.trim().isEmpty ? null : _testSender.text.trim());
    if (!mounted) return;
    setState(() {
      _testResult = out;
      _tested = true;
    });
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final s = _status;
    Text muted(String t) => Text(t, style: AppTypography.inter(fontSize: 13, height: 1.4, color: p.textMuted));

    return SubPage(
      title: 'Bank SMS',
      child: !_loaded
          ? const Padding(padding: EdgeInsets.all(16), child: SkeletonLines())
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 40),
              children: [
                if (!s.smsAvailable)
                  muted(
                    'This build of the app doesn\u2019t read SMS. Bank SMS capture is in the side-loaded Android build.',
                  )
                else ...[
                  // Disclosure (plan section 5a), shown before the permission prompt.
                  FormGroup(
                    footer:
                        'Each bank SMS that arrives after you turn this on pops up for you to approve; nothing is '
                        'logged until you tap, and older messages never are. '
                        'Only messages from banks are read. OTPs, offers and reminders are skipped. '
                        'The message text never leaves this phone: the server gets the amount, date, the last '
                        '4 digits of the account, the merchant, a masked snippet and, if you allow location, where you were. Nothing is logged until you '
                        'pick a category.',
                    children: [
                      FormRow(
                        label: 'Log bank SMS',
                        labelWidth: 200,
                        child: Switch(
                          key: const ValueKey('capture-switch'),
                          value: s.enabled,
                          onChanged: _busy ? null : (v) => v ? _turnOn() : _turnOff(),
                        ),
                      ),
                    ],
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 10),
                    Text(_error!, style: AppTypography.inter(fontSize: 13, color: p.badInk)),
                  ],
                  if (s.enabled) ...[
                    const SizedBox(height: 16),
                    FormGroup(
                      children: [
                        if (!s.smsPermission || !s.notificationPermission)
                          ListTile(
                            key: const ValueKey('capture-permissions'),
                            leading: Icon(Icons.shield_outlined, color: p.warnInk),
                            title: Text(!s.smsPermission ? 'Allow reading SMS' : 'Allow notifications'),
                            subtitle: Text(
                              !s.smsPermission
                                  ? 'Capture is paused until SMS permission is back.'
                                  : 'Without them, detections still wait in the inbox.',
                            ),
                            onTap: () async {
                              await _capture.requestPermissions();
                              await _refresh();
                            },
                          ),
                        if (!s.locationAlways)
                          ListTile(
                            key: const ValueKey('capture-location'),
                            leading: Icon(Icons.location_on_outlined, color: p.warnInk),
                            title: const Text('Allow location all the time'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: () async {
                              await _capture.requestLocation();
                              await _refresh();
                            },
                          ),
                        if (!s.batteryUnrestricted)
                          ListTile(
                            key: const ValueKey('capture-battery'),
                            leading: Icon(Icons.battery_saver_outlined, color: p.warnInk),
                            title: const Text('Allow running in the background'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: _capture.requestBattery,
                          ),
                        if (s.autostartOff)
                          ListTile(
                            key: const ValueKey('capture-autostart'),
                            leading: Icon(Icons.restart_alt, color: p.warnInk),
                            title: const Text('Turn on Autostart'),
                            subtitle: const Text('Without it, this phone misses bank SMS and their place while the app is closed.'),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: _capture.openAutostart,
                          ),
                        if (s.tokenRejected)
                          ListTile(
                            leading: Icon(Icons.sync_problem, color: p.warnInk),
                            title: const Text('Reconnect to the server'),
                            subtitle: const Text('The server stopped accepting this phone. Turn capture off and on.'),
                          ),
                        FormRow(
                          label: 'Quiet notifications',
                          labelWidth: 200,
                          child: Switch(
                            key: const ValueKey('capture-silent'),
                            value: s.silent,
                            onChanged: (v) async {
                              await _capture.setSilent(v);
                              await _refresh();
                            },
                          ),
                        ),
                        ListTile(
                          key: const ValueKey('capture-inbox'),
                          leading: const Icon(Icons.inbox_outlined),
                          title: const Text('Detected transactions'),
                          trailing: s.waiting > 0
                              ? Text('${s.waiting} on this phone')
                              : const Icon(Icons.chevron_right),
                          onTap: () =>
                              Navigator.of(context).push(MaterialPageRoute(builder: (_) => const DetectionsScreen())),
                        ),
                      ],
                    ),
                    const SizedBox(height: 24),
                    Text(
                      'Your banks',
                      style: AppTypography.inter(fontSize: 17, fontWeight: FontWeight.w700, color: p.text),
                    ),
                    const SizedBox(height: 4),
                    muted(
                      'Found from the last 90 days of SMS. This only lists your banks: none of those old '
                      'messages is logged. Unticked banks are never read. '
                      'A new bank that starts sending alerts later asks once.',
                    ),
                    const SizedBox(height: 8),
                    if (_scanning) const LinearProgressIndicator(),
                    if (_found != null && _found!.isEmpty && !_scanning)
                      muted('No bank alerts found. Known banks are still read, and new ones ask when they first send.'),
                    for (final b in _found ?? const <DiscoveredBank>[]) _bankTile(b, p),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        OutlinedButton(
                          key: const ValueKey('capture-scan'),
                          onPressed: _scanning || !s.smsPermission ? null : _scan,
                          child: Text(_found == null ? 'Find my banks' : 'Scan again'),
                        ),
                        const SizedBox(width: 12),
                        if ((_found ?? const []).isNotEmpty)
                          ElevatedButton(
                            key: const ValueKey('capture-save-banks'),
                            onPressed: _busy ? null : _saveBanks,
                            child: Text(_banksSaved ? 'Saved' : 'Save'),
                          ),
                      ],
                    ),
                  ],
                  const SizedBox(height: 28),
                  Text(
                    'Try a message',
                    style: AppTypography.inter(fontSize: 17, fontWeight: FontWeight.w700, color: p.text),
                  ),
                  const SizedBox(height: 4),
                  muted('Paste a bank SMS to see what the phone reads from it. Nothing is saved or sent.'),
                  const SizedBox(height: 8),
                  TextField(
                    key: const ValueKey('capture-test-text'),
                    controller: _testText,
                    minLines: 2,
                    maxLines: 5,
                    decoration: const InputDecoration(hintText: 'Rs.450 debited from A/c XX1234 to SWIGGY on 09-12-26'),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _testSender,
                          textCapitalization: TextCapitalization.characters,
                          decoration: const InputDecoration(hintText: 'Sender (optional), e.g. VM-HDFCBK-S'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      ElevatedButton(key: const ValueKey('capture-test'), onPressed: _test, child: const Text('Read')),
                    ],
                  ),
                  if (_tested) ...[const SizedBox(height: 10), _TestResult(result: _testResult)],
                ],
              ],
            ),
    );
  }

  Widget _bankTile(DiscoveredBank b, AppPalette p) {
    final accounts = b.accounts.map((a) => '${a.instrument == 'card' ? 'Card' : 'A/c'} ··${a.last4}').join(', ');
    final kind = switch (b.type) {
      'card' => 'Card issuer',
      'wallet' => 'Wallet',
      'unknown' => 'Unknown sender ${b.senders.join(', ')}',
      _ => 'Bank',
    };
    return CheckboxListTile(
      key: ValueKey('capture-bank-${b.code}'),
      contentPadding: EdgeInsets.zero,
      value: _choices[b] ?? false,
      onChanged: (v) => setState(() {
        _choices[b] = v ?? false;
        _banksSaved = false;
      }),
      title: Text(b.name),
      subtitle: Text(
        [kind, if (accounts.isNotEmpty) accounts, '${b.count} transaction${b.count == 1 ? '' : 's'}'].join(' · '),
      ),
    );
  }
}

class _TestResult extends StatelessWidget {
  const _TestResult({required this.result});
  final Map<String, dynamic>? result;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final parsed = result?['parsed'] as Map?;
    if (parsed == null) {
      return Text(
        'Not a completed debit or credit, so it would be skipped.',
        key: const ValueKey('capture-test-none'),
        style: AppTypography.inter(fontSize: 13, color: p.textMuted),
      );
    }
    final amount = (parsed['amount'] as num).toInt();
    final currency = '${parsed['currency']}';
    final rows = <(String, String)>[
      ('Bank', '${result?['bank'] ?? 'Not a known bank sender'}'),
      ('Type', parsed['direction'] == 'debit' ? 'Debit' : 'Credit'),
      (
        'Amount',
        currency == 'INR' ? formatCurrency(amount, symbol: '₹') : '$currency ${(amount / 100).toStringAsFixed(2)}',
      ),
      ('Date', formatDisplayDate('${parsed['txnDate']}', includeWeekday: false)),
      if (parsed['last4'] != null)
        ('Account', '${parsed['instrument'] == 'card' ? 'Card' : 'A/c'} ··${parsed['last4']}'),
      if (parsed['counterparty'] != null) ('Merchant', '${parsed['counterparty']}'),
      if (parsed['reference'] != null) ('Reference', '${parsed['reference']}'),
      if (parsed['balanceAfter'] != null)
        ('Balance after', formatCurrency((parsed['balanceAfter'] as num).toInt(), symbol: '₹')),
      ('Sent to server', '${parsed['snippet']}'),
    ];
    return Container(
      key: const ValueKey('capture-test-result'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(12)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final (k, v) in rows)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  SizedBox(
                    width: 110,
                    child: Text(k, style: AppTypography.inter(fontSize: 13, color: p.textMuted)),
                  ),
                  Expanded(
                    child: Text(v, style: AppTypography.inter(fontSize: 13, color: p.text)),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
