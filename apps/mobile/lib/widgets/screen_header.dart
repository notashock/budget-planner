import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'glass.dart';
import '../theme/app_tokens.dart';

/// One header for every tab: the title on the left of the same row as the
/// tab's month picker or buttons ([actions]), pinned while the screen scrolls
/// under it. The screen is [child].
class ScreenHeader extends StatelessWidget {
  const ScreenHeader({super.key, required this.title, this.actions = const [], required this.child});

  final String title;
  final List<Widget> actions;
  final Widget child;

  static const double height = 60;

  @override
  Widget build(BuildContext context) {
    return NestedScrollView(
      headerSliverBuilder: (context, scrolled) => [
        SliverAppBar(
          pinned: true,
          automaticallyImplyLeading: false,
          toolbarHeight: height,
          backgroundColor: Colors.transparent,
          surfaceTintColor: Colors.transparent,
          elevation: 0,
          scrolledUnderElevation: 0,
          flexibleSpace: _HeaderBar(title: title, actions: actions, scrolled: scrolled),
        ),
      ],
      body: child,
    );
  }
}

class _HeaderBar extends StatelessWidget {
  const _HeaderBar({required this.title, required this.actions, required this.scrolled});

  final String title;
  final List<Widget> actions;
  final bool scrolled;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final top = MediaQuery.paddingOf(context).top;
    return ClipRect(
      child: BackdropFilter(
        // Always frosted: [scrolled] tracks only the outer scroll, and the tab's
        // own list scrolls under this bar too.
        filter: ImageFilter.blur(sigmaX: AppTokens.blurGlass, sigmaY: AppTokens.blurGlass),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: p.glassStrong,
            border: Border(bottom: BorderSide(color: scrolled ? p.glassRim : Colors.transparent)),
          ),
          child: Padding(
            padding: EdgeInsets.only(top: top, left: 16, right: 8),
            child: Row(children: [
              Expanded(
                child: MediaQuery.withClampedTextScaling(
                  maxScaleFactor: 1.6, // the bar is 60 dp; body text still scales fully
                  child: Semantics(
                    header: true,
                    child: Text(title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: AppTypography.inter(fontSize: 26, fontWeight: FontWeight.w700, color: p.text, letterSpacing: -0.5)),
                  ),
                ),
              ),
              ...actions,
            ]),
          ),
        ),
      ),
    );
  }
}

/// A page opened over a tab (Goals, Assistant, Bank SMS): the "‹" link the
/// account and goal pages use, then the same bold title with [actions] beside it.
class SubPage extends StatelessWidget {
  const SubPage({super.key, required this.title, this.backLabel = 'Back', this.actions = const [], required this.child});

  final String title;
  final String backLabel;
  final List<Widget> actions;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 4, 14, 0),
            child: Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                key: const ValueKey('page-back'),
                onPressed: () => Navigator.of(context).pop(),
                style: TextButton.styleFrom(
                    foregroundColor: p.accent, padding: const EdgeInsets.symmetric(horizontal: 4), minimumSize: const Size(48, 48)),
                child: Text('‹ $backLabel', style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.accent)),
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 0, 14, 8),
            child: Row(children: [
              Expanded(
                child: Semantics(
                  header: true,
                  child: Text(title,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.inter(fontSize: 28, fontWeight: FontWeight.w700, letterSpacing: -0.5, color: p.text)),
                ),
              ),
              ...actions,
            ]),
          ),
          Expanded(child: child),
        ]),
      ),
    );
  }
}
