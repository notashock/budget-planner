import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import 'glass.dart';
import 'springs.dart';

/// One row of a day's group that opens in place. Closed, it is part of the
/// group: rounded at the group's ends, a hairline below. Open, it unfolds
/// [details] under [child] and comes away from its neighbours, whose corners
/// round to meet it, as Android's tiles change shape with their state.
class ExpandingCard extends StatelessWidget {
  const ExpandingCard({
    super.key,
    required this.first,
    required this.last,
    this.afterOpen = false,
    this.beforeOpen = false,
    this.details,
    this.glow = 0,
    required this.child,
  });

  final bool first, last;

  /// The row above or below this one is open.
  final bool afterOpen, beforeOpen;

  /// What it opens to; null while closed.
  final Widget? details;

  /// Changes when the entry does: the card lights up for a moment.
  final Object glow;
  final Widget child;

  static const _radius = 14.0;
  static const _gap = 6.0;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final open = details != null;
    final body = UpdateGlow(
      value: glow,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
        child,
        FoldOpen(reveal: true, child: details),
      ]),
    );
    return SpringBuilder(
      value: open ? 1 : 0,
      builder: (context, gap, body) => SpringBuilder(
        value: first || open || afterOpen ? 1 : 0,
        builder: (context, top, body) => SpringBuilder(
          value: last || open || beforeOpen ? 1 : 0,
          builder: (context, bottom, body) {
            Radius r(double t) => Radius.circular(_radius * t.clamp(0.0, 1.0));
            final g = (_gap * gap).clamp(0.0, double.infinity);
            return Padding(
              padding: EdgeInsets.only(top: first ? 0 : g, bottom: last ? 0 : g),
              child: Material(
                color: p.glassFill,
                borderRadius: BorderRadius.vertical(top: r(top), bottom: r(bottom)),
                clipBehavior: Clip.antiAlias,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    border: bottom >= 1 ? null : Border(bottom: BorderSide(color: p.border.withValues(alpha: p.border.a * (1 - bottom.clamp(0.0, 1.0))))),
                  ),
                  child: body,
                ),
              ),
            );
          },
          child: body,
        ),
        child: body,
      ),
      child: body,
    );
  }
}
