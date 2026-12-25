import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart' show ScrollDirection;

import '../modals/unified_entry_modal.dart';
import '../theme/app_tokens.dart';
import 'app_dock.dart';
import 'motion.dart';

/// The round + at the bottom right, just above the dock's profile bubble: it
/// opens the entry sheet. It tucks away while [visible] is false (see
/// [AddButtonScroll]) and while the keyboard is up.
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
      child: _button(context),
    );
  }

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

/// Hides the + while the user scrolls down through a screen, and brings it
/// back as soon as they scroll up.
class AddButtonScroll extends StatelessWidget {
  const AddButtonScroll({super.key, required this.visible, required this.child});

  final ValueNotifier<bool> visible;
  final Widget child;

  @override
  Widget build(BuildContext context) => NotificationListener<UserScrollNotification>(
        onNotification: (n) {
          // Chip rows and card shelves scroll sideways: not reading down the page
          if (n.metrics.axis == Axis.vertical && n.direction != ScrollDirection.idle) {
            visible.value = n.direction == ScrollDirection.forward;
          }
          return false;
        },
        child: child,
      );
}
