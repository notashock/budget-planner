import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../engine/category_suggest.dart';
import '../engine/engine.dart';
import '../engine/upi_qr.dart';
import '../services/category_learner.dart';
import '../services/entry_memory.dart';
import '../services/upi_service.dart';
import '../theme/app_form.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import '../widgets/entry_amount.dart';
import '../widgets/glass.dart';
import '../widgets/haptics.dart';
import '../widgets/motion.dart';
import '../widgets/sheet_header.dart';
import 'unified_entry_modal.dart';

/// Scan a UPI QR, pay it in a UPI app, then log it (ADR 0104).
abstract final class ScanPay {
  static bool _scanning = false;

  static Future<void> start(BuildContext context) async {
    if (_scanning) return;
    _scanning = true;
    final messenger = ScaffoldMessenger.of(context);
    void say(String message) => messenger.showSnackBar(SnackBar(content: Text(message)));
    try {
      final raw = await UpiService.scan().whenComplete(() => _scanning = false);
      if (raw == null || !context.mounted) return;
      final payee = UpiPayee.parse(raw);
      final paid = await _show(context, ScanPaySheet(payee: payee));
      if (paid != null && context.mounted) await _log(context, paid);
    } on UpiQrException catch (e) {
      Haptics.reject();
      say(e.message);
    } on PlatformException catch (e) {
      say(e.code == 'downloading'
          ? 'The scanner is downloading. Try again in a moment.'
          : 'The scanner could not open. It needs Google Play services.');
    }
  }

  /// Asks about a payment that was still open when Android closed the app.
  static Future<void> resume(BuildContext context) async {
    if (!UpiService.isSupported) return;
    final payment = await UpiService.pending();
    if (payment == null || !context.mounted) return;
    final paid = await _show(context, ScanPaySheet.resumed(payment: payment));
    if (paid != null && context.mounted) await _log(context, paid);
  }

  static Future<PendingPayment?> _show(BuildContext context, Widget sheet) => showModalBottomSheet<PendingPayment>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => sheet,
      );

  /// The entry sheet with the payment filled in: saving stays the user's tap.
  static Future<void> _log(BuildContext context, PendingPayment paid) async {
    final memory = await EntryMemory.load();
    if (!context.mounted) return;
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (_) => UnifiedEntryModal(
        carry: EntryCarry(
          amountText: _amountText(paid.amount),
          date: paid.at,
          note: paid.name,
          accountType: 'bank',
          category: suggestCategory(paid.name, model: CategoryLearner.model, remembered: memory.categoryFor) ?? '',
        ),
      ),
    );
  }
}

String _amountText(int minor) => (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2);

/// Who gets how much and which UPI app pays it. Closes with the payment once it is made.
class ScanPaySheet extends StatefulWidget {
  const ScanPaySheet({super.key, required UpiPayee this.payee}) : payment = null;

  /// Only the question whether [payment] went through.
  const ScanPaySheet.resumed({super.key, required PendingPayment this.payment}) : payee = null;

  final UpiPayee? payee;
  final PendingPayment? payment;

  @override
  State<ScanPaySheet> createState() => _ScanPaySheetState();
}

class _ScanPaySheetState extends State<ScanPaySheet> {
  late final _amount = TextEditingController(
    text: widget.payee?.amount == null ? '' : _amountText(widget.payee!.amount!),
  );
  List<UpiApp>? _apps;
  String? _error;
  bool _opening = false;

  /// Handed to a UPI app, which did not say how it ended.
  late PendingPayment? _asking = widget.payment;

  @override
  void initState() {
    super.initState();
    if (widget.payee == null) return;
    UpiService.apps().then(
      (apps) => mounted ? setState(() => _apps = apps) : null,
      onError: (Object _) => mounted ? setState(() => _apps = const []) : null,
    );
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  void _fail(String message) {
    Haptics.reject();
    setState(() => _error = message);
  }

  Future<void> _payWith(UpiApp app) async {
    if (_opening) return;
    final payee = widget.payee!;
    final minor = toMinorUnits(num.tryParse(_amount.text.trim()) ?? 0);
    if (minor <= 0) return _fail('Enter an amount');
    if (payee.minAmount != null && minor < payee.minAmount!) {
      return _fail('At least ${formatCurrency(payee.minAmount!)}');
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _opening = true;
      _error = null;
    });
    final payment = PendingPayment(amount: minor, name: payee.title, at: DateTime.now());
    await UpiService.setPending(payment);
    try {
      var result = UpiResult.unknown;
      if (payee.canOpenPayment) {
        result = await UpiService.pay(app, payee.paymentLink(minor));
      } else {
        await Clipboard.setData(ClipboardData(text: payee.id));
        if (!await UpiService.open(app)) throw PlatformException(code: 'not_opened');
      }
      if (!mounted) return; // the pending payment is asked about at the next start
      switch (result) {
        case UpiResult.paid:
          await _answer(payment);
        case UpiResult.failed:
          await UpiService.setPending(null);
          if (mounted) _fail('${app.name} says the payment did not go through');
        case UpiResult.unknown:
          setState(() => _asking = payment);
      }
    } on PlatformException {
      await UpiService.setPending(null);
      if (mounted) _fail('${app.name} could not be opened');
    } finally {
      if (mounted) setState(() => _opening = false);
    }
  }

  /// [paid]: the payment to log, or null when it was not made.
  Future<void> _answer(PendingPayment? paid) async {
    await UpiService.setPending(null);
    if (mounted) Navigator.pop(context, paid);
  }

  @override
  Widget build(BuildContext context) {
    final asking = _asking;
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: Glass(
        radius: const BorderRadius.vertical(top: Radius.circular(32)),
        blur: 40,
        shadow: false,
        rim: false,
        child: SafeArea(
          top: false,
          child: SingleChildScrollView(
            padding: AppForm.sheetPadding.copyWith(top: 8),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const SheetGrabber(),
                const SizedBox(height: 4),
                ...asking == null ? _payForm(widget.payee!) : _question(asking),
              ],
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _payForm(UpiPayee payee) {
    final p = context.palette;
    final apps = _apps;
    return [
      const SheetHeader(title: 'Scan and pay'),
      const SizedBox(height: 12),
      _payeeLines(payee.title, payee.name.isEmpty ? null : payee.id),
      const SizedBox(height: 16),
      if (payee.amountFixed)
        Text(
          formatCurrency(payee.amount!),
          key: const ValueKey('scan-amount-fixed'),
          textAlign: TextAlign.center,
          style: AppTypography.inter(fontSize: 40, fontWeight: FontWeight.w700, color: p.text, letterSpacing: -1),
        )
      else
        EntryAmount(
          controller: _amount,
          symbolColor: p.textSecondary,
          fieldKey: const ValueKey('scan-amount'),
          autofocus: payee.amount == null,
        ),
      const SizedBox(height: 20),
      if (_error != null) EntryError(_error!, key: const ValueKey('scan-error')),
      if (apps == null)
        const SizedBox(height: 96)
      else if (apps.isEmpty)
        Text('No UPI apps on this phone', textAlign: TextAlign.center, style: AppTypography.inter(fontSize: 14, color: p.textSecondary))
      else ...[
        Padding(
          padding: const EdgeInsets.only(left: 4, bottom: 8),
          child: Text(
            (payee.canOpenPayment
                    ? 'Pay with'
                    : payee.kind == PayeeKind.mobile
                        ? 'Copy number and open'
                        : 'Copy UPI ID and open')
                .toUpperCase(),
            style: AppTypography.inter(fontSize: 11, fontWeight: FontWeight.w600, letterSpacing: 0.6, color: p.textMuted),
          ),
        ),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final app in apps) _AppTile(app: app, onTap: _opening ? null : () => _payWith(app)),
        ]),
      ],
    ];
  }

  List<Widget> _question(PendingPayment payment) => [
        // Closing without an answer keeps the question for the next start
        const SheetHeader(title: 'Did the payment go through?', closeLabel: 'Later'),
        const SizedBox(height: 12),
        _payeeLines(payment.name, formatCurrency(payment.amount)),
        const SizedBox(height: 20),
        Row(children: [
          Expanded(
            child: OutlinedButton(
              key: const ValueKey('scan-not-paid'),
              style: OutlinedButton.styleFrom(shape: const StadiumBorder(), minimumSize: const Size(0, 50)),
              onPressed: () => _answer(null),
              child: const Text('Not paid'),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: FilledButton(
              key: const ValueKey('scan-paid'),
              style: FilledButton.styleFrom(shape: const StadiumBorder(), minimumSize: const Size(0, 50)),
              onPressed: () => _answer(payment),
              child: const Text('Paid'),
            ),
          ),
        ]),
      ];

  Widget _payeeLines(String title, String? detail) {
    final p = context.palette;
    return Column(children: [
      Text(title,
          textAlign: TextAlign.center,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: AppTypography.inter(fontSize: 18, fontWeight: FontWeight.w600, color: p.text)),
      if (detail != null) ...[
        const SizedBox(height: 2),
        Text(detail, textAlign: TextAlign.center, style: AppTypography.inter(fontSize: 13, color: p.textSecondary)),
      ],
    ]);
  }
}

class _AppTile extends StatelessWidget {
  const _AppTile({required this.app, required this.onTap});
  final UpiApp app;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Semantics(
      button: true,
      label: app.name,
      excludeSemantics: true,
      onTap: onTap,
      child: GestureDetector(
        key: ValueKey('upi-${app.package}'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: PressScale(
          enabled: onTap != null,
          child: SizedBox(
            width: 84,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(14),
                  child: app.icon == null
                      ? Icon(Icons.account_balance_wallet_outlined, size: 48, color: p.textSecondary)
                      : Image.memory(app.icon!, width: 48, height: 48, gaplessPlayback: true),
                ),
                const SizedBox(height: 6),
                Text(app.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w500, color: p.text)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}
