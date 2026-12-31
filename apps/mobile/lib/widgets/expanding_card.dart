import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import 'glass.dart';
import 'springs.dart';

/// One row of a day's inset group: rounded at the group's ends, hairline
/// between. It opens in place: [details] unfold under [child], inside the
/// group, whose corners and lines stay as they are.
class ExpandingCard extends StatelessWidget {
  const ExpandingCard({
    super.key,
    required this.first,
    required this.last,
    this.details,
    this.glow = 0,
    required this.child,
  });

  final bool first, last;

  /// What it opens to; null while closed.
  final Widget? details;

  /// Changes when the entry does: the card lights up for a moment.
  final Object glow;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    const r = Radius.circular(14);
    return Material(
      color: p.glassFill,
      borderRadius: BorderRadius.vertical(top: first ? r : Radius.zero, bottom: last ? r : Radius.zero),
      // A middle row has no corners to smooth: a plain edge is far cheaper to clip to
      clipBehavior: first || last ? Clip.antiAlias : Clip.hardEdge,
      child: DecoratedBox(
        decoration: BoxDecoration(border: last ? null : Border(bottom: BorderSide(color: p.border))),
        child: UpdateGlow(
          value: glow,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            child,
            FoldOpen(reveal: true, child: details),
          ]),
        ),
      ),
    );
  }
}
