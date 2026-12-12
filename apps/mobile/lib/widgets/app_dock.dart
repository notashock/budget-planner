import 'package:flutter/material.dart';

import '../modals/unified_entry_modal.dart';
import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import 'glass.dart';
import 'motion.dart';
import 'web_icons.dart';
import 'you_sheet.dart';

/// The floating, blurred dock: one slim rounded rectangle with six equal
/// slots (Plan, Transactions, +, Goals, Accounts, You). The selected tab sits
/// on a tinted pill that slides between tabs on a spring.
class AppDock extends StatelessWidget {
  const AppDock({super.key, required this.index, required this.onTab});

  final int index;
  final ValueChanged<int> onTab;

  // Web's NAV_TABS icons (AppSidebar.jsx)
  static const tabs = [
    (WebIcons.layoutDashboard, 'Plan'),
    (WebIcons.listOrdered, 'Transactions'),
    (WebIcons.target, 'Goals'),
    (WebIcons.wallet, 'Accounts'),
  ];

  static Future<void> _openEntry(BuildContext context) => showModalBottomSheet(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => const UnifiedEntryModal(),
      );

  /// The dock's slots, left to right: tab, tab, +, tab, tab, You.
  static const _tabSlots = [0, 1, 3, 4];
  static const double _height = 58;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final brand = Theme.of(context).colorScheme.primary;
    final dark = p.bg.computeLuminance() < 0.2;
    return Semantics(
      container: true,
      label: 'Main Navigation',
      child: SafeArea(
        top: false,
        minimum: const EdgeInsets.only(bottom: 10),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          child: Glass(
            radius: BorderRadius.circular(24),
            child: SizedBox(
              height: _height,
              child: LayoutBuilder(builder: (context, box) {
                const pad = 6.0;
                final slot = (box.maxWidth - pad * 2) / 6;
                final selectedSlot = _tabSlots[index.clamp(0, tabs.length - 1)];
                return Stack(children: [
                  // The selection pill slides between tabs on a spring.
                  AnimatedPositioned(
                    key: const ValueKey('dock-indicator'),
                    duration: AppMotion.of(context, AppTokens.durSlow),
                    curve: AppMotion.spring,
                    left: pad + selectedSlot * slot + 4,
                    width: slot - 8,
                    top: 7,
                    bottom: 7,
                    child: IgnorePointer(
                      child: DecoratedBox(
                        decoration: BoxDecoration(
                          color: brand.withValues(alpha: dark ? 0.16 : 0.10),
                          borderRadius: BorderRadius.circular(16),
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: pad),
                    child: Row(children: [
                      for (final i in [0, 1]) Expanded(child: _Tab(tab: tabs[i], selected: i == index, onTap: () => onTab(i))),
                      Expanded(child: _AddButton(onTap: () => _openEntry(context))),
                      for (final i in [2, 3]) Expanded(child: _Tab(tab: tabs[i], selected: i == index, onTap: () => onTab(i))),
                      Expanded(
                        child: Semantics(
                          button: true,
                          label: 'Account Settings',
                          excludeSemantics: true,
                          onTap: () => YouSheet.show(context),
                          child: GestureDetector(
                            key: const ValueKey('dock-you'),
                            behavior: HitTestBehavior.opaque,
                            onTap: () => YouSheet.show(context),
                            child: PressScale(
                              child: SizedBox(
                                height: _height,
                                child: Center(
                                  child: CircleAvatar(
                                    radius: 14,
                                    backgroundColor: brand.withValues(alpha: 0.14),
                                    child: Icon(Icons.person_outline, size: 17, color: brand),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ]),
                  ),
                ]);
              }),
            ),
          ),
        ),
      ),
    );
  }
}

/// The + in the middle of the dock: a round brand button that opens the
/// entry sheet (it replaces the long "Add spend…" bar).
class _AddButton extends StatelessWidget {
  const _AddButton({required this.onTap});
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      label: 'Quick Add Entry',
      excludeSemantics: true,
      onTap: onTap,
      child: GestureDetector(
        key: const ValueKey('today-bar'),
        behavior: HitTestBehavior.opaque,
        onTap: onTap,
        child: PressScale(
          child: SizedBox(
            height: AppDock._height,
            child: Center(
              child: Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: scheme.primary,
                  shape: BoxShape.circle,
                  boxShadow: [BoxShadow(color: scheme.primary.withValues(alpha: 0.28), blurRadius: 12, offset: const Offset(0, 4))],
                ),
                child: Icon(Icons.add_rounded, size: 24, color: scheme.onPrimary),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Tab extends StatelessWidget {
  const _Tab({required this.tab, required this.selected, required this.onTap});

  final (WebIconData, String) tab;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final color = selected ? Theme.of(context).colorScheme.primary : context.palette.textSecondary;
    final (icon, label) = tab;
    return Semantics(
      selected: selected,
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: onTap,
      child: Tooltip(
        message: label,
        child: GestureDetector(
          key: ValueKey('dock-tab-$label'),
          behavior: HitTestBehavior.opaque,
          onTap: onTap,
          child: PressScale(
            child: SizedBox(
              height: AppDock._height,
              child: Center(
                child: TweenAnimationBuilder<Color?>(
                  tween: ColorTween(end: color),
                  duration: AppMotion.of(context, AppTokens.durBase),
                  curve: AppTokens.easeOut,
                  builder: (context, c, _) => WebIcon(icon, size: 22, color: c ?? color, strokeWidth: selected ? 2.3 : 1.9),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
