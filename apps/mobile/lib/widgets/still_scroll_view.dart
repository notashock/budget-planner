import 'package:flutter/material.dart';

/// A page that scrolls as one finished picture. A plain SingleChildScrollView
/// paints everything in it again on every frame of a scroll.
class StillScrollView extends StatelessWidget {
  const StillScrollView({super.key, this.padding, required this.child});
  final EdgeInsetsGeometry? padding;
  final Widget child;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        child: RepaintBoundary(child: Padding(padding: padding ?? EdgeInsets.zero, child: child)),
      );
}
