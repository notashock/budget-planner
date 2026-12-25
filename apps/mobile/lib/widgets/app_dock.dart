import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import 'glass.dart';
import 'motion.dart';
import 'web_icons.dart';
import 'you_sheet.dart';

/// The floating, blurred dock: one slim rounded rectangle with five equal
/// slots (Plan, Transactions, Detected, Goals, Accounts). The selected tab sits
/// on a tinted pill that slides between tabs on a spring. The profile ("You")
/// sits in its own round bubble beside the island on Plan, and tucks away on
/// the other tabs; it opens Settings. The + floats above it (add_button.dart).
class AppDock extends StatelessWidget {
  const AppDock({super.key, required this.index, required this.onTab});

  final int index;
  final ValueChanged<int> onTab;

  // Web's NAV_TABS icons (AppSidebar.jsx), plus Detected, which only the phone has
  static const tabs = [
    (WebIcons.layoutDashboard, 'Plan'),
    (WebIcons.listOrdered, 'Transactions'),
    (WebIcons.messageRupee, 'Detected'),
    (WebIcons.target, 'Goals'),
    (WebIcons.wallet, 'Accounts'),
  ];

  /// The island's height, and the size of the round buttons beside and above it.
  static const double height = 58;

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
          // Right to left, so the bubble is painted first and tucks away under
          // the island instead of over its Accounts tab.
          child: Row(textDirection: TextDirection.rtl, children: [
            // The profile bubble: detached from the island, shown on Plan only.
            // On other tabs it shrinks away and the island takes the room.
            _ProfileBubble(visible: index == 0),
            Expanded(child: Glass(
            radius: BorderRadius.circular(24),
            child: SizedBox(
              height: height,
              child: LayoutBuilder(builder: (context, box) {
                const pad = 6.0;
                final slot = (box.maxWidth - pad * 2) / tabs.length;
                return Stack(children: [
                  // The selection pill slides between tabs on a spring.
                  AnimatedPositioned(
                    key: const ValueKey('dock-indicator'),
                    duration: AppMotion.of(context, AppTokens.durBase),
                    curve: AppMotion.spring,
                    left: pad + index.clamp(0, tabs.length - 1) * slot + 4,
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
                      for (final (i, tab) in tabs.indexed)
                        Expanded(child: _Tab(tab: tab, selected: i == index, onTap: () => onTab(i))),
                    ]),
                  ),
                ]);
              }),
            ),
            )),
          ]),
        ),
      ),
    );
  }
}

class _ProfileBubble extends StatelessWidget {
  const _ProfileBubble({required this.visible});
  final bool visible;

  @override
  Widget build(BuildContext context) {
    final duration = AppMotion.of(context, AppTokens.durSlow);
    // In: slides out of the island's edge, pops a touch past full size and
    // settles while the avatar turns in. Out: shrinks and slides back into the
    // island, which widens to take the room.
    final bubble = Glass(
      radius: BorderRadius.circular(AppDock.height / 2),
      child: const SizedBox(width: AppDock.height, height: AppDock.height, child: Center(child: ProfileButton())),
    );
    return AnimatedContainer(
      duration: duration,
      // The spring overshoots its target, and a width can't go below 0: only
      // the way in may use it.
      curve: visible ? AppMotion.spring : AppTokens.easeOut,
      width: visible ? AppDock.height + 10 : 0,
      height: AppDock.height,
      // Not clipped: a clip cuts the bubble's round shadow into a square.
      child: OverflowBox(
        alignment: Alignment.centerRight,
        minWidth: AppDock.height,
        maxWidth: AppDock.height,
        child: IgnorePointer(
          ignoring: !visible,
          child: ExcludeSemantics(
            excluding: !visible,
            child: AnimatedSlide(
              duration: duration,
              curve: visible ? Curves.easeOutCubic : Curves.easeInCubic,
              offset: visible ? Offset.zero : const Offset(-0.7, 0),
              child: AnimatedScale(
                duration: duration,
                curve: visible ? Curves.easeOutBack : Curves.easeInCubic,
                scale: visible ? 1 : 0.3,
                child: AnimatedRotation(
                  duration: duration,
                  curve: Curves.easeOutCubic,
                  turns: visible ? 0 : -0.15,
                  child: AnimatedOpacity(
                    duration: AppMotion.of(context, AppTokens.durBase),
                    curve: visible ? Curves.easeOut : Curves.easeIn,
                    opacity: visible ? 1 : 0,
                    child: bubble,
                  ),
                ),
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
              height: AppDock.height,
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
