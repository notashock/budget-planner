import 'package:flutter/material.dart';

/// A page that scrolls as one finished picture. A plain SingleChildScrollView
/// paints everything in it again on every frame of a scroll.
class StillScrollView extends StatelessWidget {
  const StillScrollView({super.key, this.padding, required this.child});

  /// A short page of [sections]. They all stay alive: a ListView drops the ones
  /// that leave the screen, which then load, fade in and change height again
  /// under the finger when scrolled back to. Each repaints on its own.
  StillScrollView.sections({super.key, this.padding, required List<Widget> sections})
      : child = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [for (final s in sections) RepaintBoundary(key: s.key, child: s)],
        );

  final EdgeInsetsGeometry? padding;
  final Widget child;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        child: RepaintBoundary(child: Padding(padding: padding ?? EdgeInsets.zero, child: child)),
      );
}
