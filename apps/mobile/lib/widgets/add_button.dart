import 'package:flutter/material.dart';

import '../modals/scan_pay_sheet.dart';
import '../modals/unified_entry_modal.dart';
import '../services/upi_service.dart';
import '../theme/app_tokens.dart';
import 'app_dock.dart';
import 'glass.dart';
import 'motion.dart';

export 'add_button_scroll.dart';

/// The round + at the bottom right, just above the dock's profile bubble: it
/// opens the entry sheet. On Android the scan and pay button sits above it.
/// They tuck away while [visible] is false (see AddButtonScroll) and while the
/// keyboard is up.
class AddButton extends StatelessWidget {
  const AddButton({super.key, required this.visible});

  final ValueNotifier<bool> visible;

  static Future<void> _openEntry(BuildContext context) => showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => const UnifiedEntryModal(),
      );

  @override
  Widget build(BuildContext context) {
    final typing = MediaQuery.viewInsetsOf(context).bottom > 0;
    // A screen reader can't scroll it back into view the way a finger does.
    final keep = MediaQuery.accessibleNavigationOf(context);
    return ValueListenableBuilder<bool>(
      valueListenable: visible,
      builder: (context, wanted, button) {
        final show = (wanted || keep) && !typing;
        final duration = AppMotion.of(context, show ? AppTokens.durSlow : AppTokens.durBase);
        return IgnorePointer(
          ignoring: !show,
          child: ExcludeSemantics(
            excluding: !show,
            child: AnimatedSlide(
              duration: duration,
              curve: show ? AppMotion.spring : AppTokens.easeInOut,
              offset: show ? Offset.zero : const Offset(0, 0.6),
              child: AnimatedScale(
                duration: duration,
                curve: show ? AppMotion.spring : AppTokens.easeInOut,
                scale: show ? 1 : 0.7,
                child: AnimatedOpacity(
                  key: const ValueKey('add-button-fade'),
                  duration: AppMotion.of(context, AppTokens.durFast),
                  opacity: show ? 1 : 0,
                  child: button,
                ),
              ),
            ),
          ),
        );
      },
      child: UpiService.isSupported
          ? Column(mainAxisSize: MainAxisSize.min, children: [_scanButton(context), const SizedBox(height: 10), _button(context)])
          : _button(context),
    );
  }

  Widget _scanButton(BuildContext context) => Semantics(
        button: true,
        label: 'Scan and pay',
        excludeSemantics: true,
        onTap: () => ScanPay.start(context),
        child: GestureDetector(
          key: const ValueKey('scan-pay'),
          behavior: HitTestBehavior.opaque,
          onTap: () => ScanPay.start(context),
          child: PressScale(
            child: Glass(
              radius: BorderRadius.circular(24),
              child: SizedBox(
                width: 48,
                height: 48,
                child: Icon(Icons.qr_code_scanner_rounded, size: 22, color: Theme.of(context).colorScheme.primary),
              ),
            ),
          ),
        ),
      );

  Widget _button(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      label: 'Quick Add Entry',
      excludeSemantics: true,
      onTap: () => _openEntry(context),
      child: GestureDetector(
        key: const ValueKey('today-bar'),
        behavior: HitTestBehavior.opaque,
        onTap: () => _openEntry(context),
        child: PressScale(
          child: Container(
            width: AppDock.height,
            height: AppDock.height,
            decoration: BoxDecoration(
              color: scheme.primary,
              shape: BoxShape.circle,
              boxShadow: [BoxShadow(color: scheme.primary.withValues(alpha: 0.28), blurRadius: 14, offset: const Offset(0, 5))],
            ),
            child: Icon(Icons.add_rounded, size: 28, color: scheme.onPrimary),
          ),
        ),
      ),
    );
  }
}
