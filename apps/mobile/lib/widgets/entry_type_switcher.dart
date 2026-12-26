import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';
import '../theme/app_typography.dart';
import 'glass.dart';
import 'haptics.dart';
import 'motion.dart';
import 'springs.dart';
import 'web_icons.dart';

/// One kind of entry in an [EntryTypeSwitcher].
class EntryTypeTab {
  const EntryTypeTab({required this.label, required this.icon, this.key, this.steps = 0, this.step = 0});
  final String label;
  final WebIconData icon;
  final Key? key;

  /// Kinds within this tab, one after another on each tap (Move), as dots
  /// under the label while it is chosen. [step] is the one shown.
  final int steps, step;
}

/// What kind of entry the form is for. The chosen tab is wider and shows its
/// icon; the mark behind it springs over, stretching on the way, and labels
/// turn as it passes under them. It can also be dragged along the track.
class EntryTypeSwitcher extends StatefulWidget {
  const EntryTypeSwitcher({super.key, required this.tabs, required this.index, required this.onTap});

  final List<EntryTypeTab> tabs;
  final int index;

  /// Also called for the chosen tab, which may have more than one kind.
  final ValueChanged<int> onTap;

  static const double height = 48;

  @override
  State<EntryTypeSwitcher> createState() => _EntryTypeSwitcherState();
}

class _EntryTypeSwitcherState extends State<EntryTypeSwitcher> with TickerProviderStateMixin {
  // Where the mark is, in tabs: one edge leads and the other catches up
  late final _lead = AnimationController.unbounded(vsync: this, value: widget.index.toDouble());
  late final _trail = AnimationController.unbounded(vsync: this, value: widget.index.toDouble());
  int? _dragged; // the tab under the finger

  /// How much wider than the others the chosen tab is.
  static const _extra = 0.5;

  @override
  void didUpdateWidget(EntryTypeSwitcher old) {
    super.didUpdateWidget(old);
    if (old.index != widget.index && _dragged == null) _settle(widget.index);
  }

  @override
  void dispose() {
    _lead.dispose();
    _trail.dispose();
    super.dispose();
  }

  void _settle(int index) {
    final to = index.toDouble();
    if (AppMotion.off(context)) {
      _lead.value = _trail.value = to;
      return;
    }
    _lead.animateWith(AppSprings.to(to, from: _lead.value, velocity: _lead.velocity));
    _trail.animateWith(AppSprings.to(to, from: _trail.value, velocity: _trail.velocity, spring: AppSprings.spatialSlow));
  }

  void _drag(double dx, double width) {
    final last = widget.tabs.length - 1;
    final at = (dx / width * widget.tabs.length - 0.5).clamp(0.0, last.toDouble());
    final near = at.round();
    if (near != (_dragged ?? widget.index)) Haptics.select();
    _dragged = near;
    // The finger is followed on a spring too, so picking it up doesn't jump
    if (AppMotion.off(context)) {
      _lead.value = _trail.value = at;
    } else {
      _lead.animateWith(AppSprings.to(at, from: _lead.value, velocity: _lead.velocity, spring: AppSprings.spatialFast));
      _trail.animateWith(AppSprings.to(at, from: _trail.value, velocity: _trail.velocity));
    }
  }

  void _drop() {
    final to = _dragged;
    _dragged = null;
    if (to == null) return;
    _settle(to);
    if (to != widget.index) widget.onTap(to);
  }

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final scheme = Theme.of(context).colorScheme;
    return Container(
      height: EntryTypeSwitcher.height,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: p.surfaceSubtle,
        borderRadius: BorderRadius.circular(EntryTypeSwitcher.height / 2),
        border: Border.all(color: p.glassEdge, width: 0.8),
      ),
      child: LayoutBuilder(builder: (context, box) {
        final width = box.maxWidth;
        return GestureDetector(
          onHorizontalDragUpdate: (d) => _drag(d.localPosition.dx, width),
          onHorizontalDragEnd: (_) => _drop(),
          onHorizontalDragCancel: _drop,
          child: AnimatedBuilder(
            animation: Listenable.merge([_lead, _trail]),
            builder: (context, _) {
              final n = widget.tabs.length;
              final last = (n - 1).toDouble();
              final lead = _lead.value.clamp(0.0, last), trail = _trail.value.clamp(0.0, last);
              double near(int i, double at) => (1 - (at - i).abs()).clamp(0.0, 1.0);
              final unit = width / (n + _extra);
              final widths = [for (var i = 0; i < n; i++) unit * (1 + _extra * near(i, lead))];
              final edges = <double>[0];
              for (final w in widths) {
                edges.add(edges.last + w);
              }
              double edge(double at, {required bool right}) {
                final i = at.floor(), next = at.ceil(), o = right ? 1 : 0;
                return edges[i + o] + (edges[next + o] - edges[i + o]) * (at - i);
              }

              final from = lead < trail ? lead : trail, to = lead < trail ? trail : lead;
              final left = edge(from, right: false), right = edge(to, right: true);
              return Stack(children: [
                Positioned(
                  key: const ValueKey('entry-switcher-mark'),
                  left: left,
                  width: right - left,
                  top: 0,
                  bottom: 0,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: scheme.primary,
                      borderRadius: BorderRadius.circular(EntryTypeSwitcher.height / 2),
                    ),
                  ),
                ),
                for (final (i, tab) in widget.tabs.indexed)
                  Positioned(
                    left: edges[i],
                    width: widths[i],
                    top: 0,
                    bottom: 0,
                    child: _tab(p, scheme, i, tab, near(i, lead)),
                  ),
              ]);
            },
          ),
        );
      }),
    );
  }

  Widget _tab(AppPalette p, ColorScheme scheme, int i, EntryTypeTab tab, double on) {
    final chosen = i == widget.index;
    final ink = Color.lerp(p.textSecondary, scheme.onPrimary, on)!;
    void tap() {
      if (!chosen || tab.steps > 1) Haptics.select();
      widget.onTap(i);
    }

    return Semantics(
      selected: chosen,
      button: true,
      label: tab.label,
      excludeSemantics: true,
      onTap: tap,
      child: GestureDetector(
        key: tab.key,
        behavior: HitTestBehavior.opaque,
        onTap: tap,
        child: PressScale(
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              // Large text or a narrow phone: smaller rather than cut off
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  // The icon unfolds as the mark arrives
                  ClipRect(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      widthFactor: on,
                      child: Opacity(
                        opacity: on,
                        child: Padding(
                          padding: const EdgeInsets.only(right: 5),
                          child: WebIcon(tab.icon, size: 14, color: ink),
                        ),
                      ),
                    ),
                  ),
                  SwapLabel(
                    child: Text(tab.label,
                        key: ValueKey(tab.label),
                        maxLines: 1,
                        style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: ink)),
                  ),
                ]),
              ),
            ),
            if (tab.steps > 1)
              ClipRect(
                child: Align(
                  heightFactor: on,
                  child: Padding(
                    padding: const EdgeInsets.only(top: 3),
                    child: Row(mainAxisSize: MainAxisSize.min, children: [
                      for (var s = 0; s < tab.steps; s++)
                        AnimatedContainer(
                          duration: AppMotion.of(context, AppTokens.durBase),
                          curve: AppMotion.spring,
                          margin: const EdgeInsets.symmetric(horizontal: 1.5),
                          width: s == tab.step ? 10 : 4,
                          height: 4,
                          decoration: BoxDecoration(
                            color: ink.withValues(alpha: s == tab.step ? 1 : 0.4),
                            borderRadius: BorderRadius.circular(2),
                          ),
                        ),
                    ]),
                  ),
                ),
              ),
          ]),
        ),
      ),
    );
  }
}
