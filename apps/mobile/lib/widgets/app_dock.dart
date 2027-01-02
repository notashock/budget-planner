import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import 'glass.dart';
import 'haptics.dart';
import 'liquid.dart';
import 'motion.dart';
import 'springs.dart';
import 'web_icons.dart';
import 'you_sheet.dart';

/// Asks the shell to show the tab with this label (see [AppDock.tabs]).
final tabRequest = ValueNotifier<String?>(null);

/// The floating, blurred dock: one slim rounded rectangle with five equal
/// slots (Plan, Transactions, Detected, Wealth, Accounts). The selected tab sits
/// on a tinted drop that flows between tabs (liquid.dart). The profile ("You")
/// sits in its own round bubble beside the island on Plan, and tucks away on
/// the other tabs; it opens Settings. A swipe along the dock takes the drop with
/// it and opens the tab it is let go on. The + floats above it (add_button.dart).
class AppDock extends StatefulWidget {
  const AppDock({super.key, required this.index, required this.onTab});

  final int index;
  final ValueChanged<int> onTab;

  // Web's NAV_TABS icons (AppSidebar.jsx), plus Detected, which only the phone has
  static const tabs = [
    (WebIcons.layoutDashboard, 'Plan'),
    (WebIcons.listOrdered, 'Transactions'),
    (WebIcons.messageRupee, 'Detected'),
    (WebIcons.trendingUp, 'Wealth'),
    (WebIcons.wallet, 'Accounts'),
  ];

  /// The island's height, and the size of the round buttons beside and above it.
  static const double height = 58;

  @override
  State<AppDock> createState() => _AppDockState();
}

class _AppDockState extends State<AppDock> {
  static const _pad = 6.0;

  /// A swipe at least this long (in slots) leaves the tab it started on.
  static const _enough = 0.15;

  final _slots = GlobalKey();

  /// Where the finger has taken the drop, in slots; null while nobody swipes.
  double? _drag;

  int get _last => AppDock.tabs.length - 1;

  void _onDrag(DragUpdateDetails d) {
    final width = _slots.currentContext?.size?.width ?? 0;
    if (width == 0) return;
    final from = _drag ?? widget.index.toDouble();
    final to = (from + d.delta.dx / (width / AppDock.tabs.length)).clamp(0.0, _last.toDouble());
    if (to.round() != from.round()) Haptics.select();
    setState(() => _drag = to);
  }

  void _onDragEnd(DragEndDetails d) {
    final at = _drag;
    if (at == null) return;
    var to = at.round();
    final moved = at - widget.index;
    if (to == widget.index && moved.abs() > _enough) {
      to += moved.sign.toInt();
      Haptics.select();
    }
    setState(() => _drag = null);
    if (to != widget.index) widget.onTab(to);
  }

  @override
  Widget build(BuildContext context) {
    final index = widget.index, onTab = widget.onTab;
    const tabs = AppDock.tabs;
    final p = context.palette;
    final brand = Theme.of(context).colorScheme.primary;
    final dark = p.bg.computeLuminance() < 0.2;
    final slot = _drag ?? index.clamp(0, _last).toDouble();
    // The icon the drop is over is the lit one
    final lit = slot.round();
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
          child: Row(
            textDirection: TextDirection.rtl,
            children: [
              // The profile bubble: detached from the island, shown on Plan only.
              // On other tabs it shrinks away and the island takes the room.
              _ProfileBubble(visible: index == 0),
              Expanded(
                child: Glass(
                  radius: BorderRadius.circular(24),
                  child: GestureDetector(
                    // Screen readers open the tabs themselves
                    excludeFromSemantics: true,
                    onHorizontalDragUpdate: _onDrag,
                    onHorizontalDragEnd: _onDragEnd,
                    onHorizontalDragCancel: () => setState(() => _drag = null),
                    child: SizedBox(
                      height: AppDock.height,
                      child: Stack(
                        children: [
                          // The selection: a drop that flows from tab to tab. Its back
                          // end rides a slower spring, so it stretches on the way.
                          Positioned(
                            left: _pad,
                            right: _pad,
                            top: 7,
                            bottom: 7,
                            child: IgnorePointer(
                              child: SpringBuilder(
                                value: slot,
                                spring: AppSprings.spatial,
                                builder: (context, head, _) => SpringBuilder(
                                  value: slot,
                                  spring: AppSprings.spatialSlow,
                                  builder: (context, tail, _) => CustomPaint(
                                    key: const ValueKey('dock-indicator'),
                                    size: Size.infinite,
                                    painter: LiquidDropPainter(
                                      head: head,
                                      tail: tail,
                                      slots: tabs.length,
                                      color: brand.withValues(alpha: dark ? 0.16 : 0.10),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: _pad),
                            child: Row(
                              key: _slots,
                              children: [
                                for (final (i, tab) in tabs.indexed)
                                  Expanded(
                                    child: _Tab(tab: tab, selected: i == lit, onTap: () => onTab(i)),
                                  ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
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
    // In: slides out of the island's edge and grows to full size while the
    // avatar turns in. Out: shrinks and slides back into the
    // island, which widens to take the room.
    final bubble = Glass(
      radius: BorderRadius.circular(AppDock.height / 2),
      child: const SizedBox(
        width: AppDock.height,
        height: AppDock.height,
        child: Center(child: ProfileButton()),
      ),
    );
    return AnimatedContainer(
      duration: duration,
      curve: visible ? AppMotion.spring : AppTokens.easeInOut,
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
              curve: visible ? AppMotion.spring : AppTokens.easeInOut,
              offset: visible ? Offset.zero : const Offset(-0.7, 0),
              child: AnimatedScale(
                duration: duration,
                curve: visible ? AppMotion.spring : AppTokens.easeInOut,
                scale: visible ? 1 : 0.6,
                child: AnimatedRotation(
                  duration: duration,
                  curve: AppMotion.spring,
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
