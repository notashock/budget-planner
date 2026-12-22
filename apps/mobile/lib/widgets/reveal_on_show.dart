import 'package:flutter/material.dart';

/// Scrolls its child into view once, when it first appears.
class RevealOnShow extends StatefulWidget {
  const RevealOnShow({super.key, required this.child});
  final Widget child;

  @override
  State<RevealOnShow> createState() => _RevealOnShowState();
}

class _RevealOnShowState extends State<RevealOnShow> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      Scrollable.ensureVisible(
        context,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
        alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
      );
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
