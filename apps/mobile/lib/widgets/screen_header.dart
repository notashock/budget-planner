import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'glass.dart';
import '../theme/app_tokens.dart';
import 'web_icons.dart';

/// One header for every tab: the title on the left of the same row as the
/// tab's month picker or buttons ([actions]), pinned while the screen scrolls
/// under it. The screen is [child].
class ScreenHeader extends StatelessWidget {
  const ScreenHeader({super.key, required this.title, this.onBack, this.actions = const [], required this.child});

  final String title;

  /// Shows a back arrow before the title (pages opened over a tab, see [SubPage]).
  final VoidCallback? onBack;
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
          flexibleSpace: _HeaderBar(title: title, onBack: onBack, actions: actions, scrolled: scrolled),
        ),
      ],
      body: child,
    );
  }
}

class _HeaderBar extends StatelessWidget {
  const _HeaderBar({required this.title, this.onBack, required this.actions, required this.scrolled});

  final String title;
  final VoidCallback? onBack;
  final List<Widget> actions;
  final bool scrolled;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final top = MediaQuery.paddingOf(context).top;
    return ClipRect(
      child: BackdropFilter.grouped(
        // Always frosted: [scrolled] tracks only the outer scroll, and the tab's
        // own list scrolls under this bar too.
        filter: ImageFilter.blur(sigmaX: AppTokens.blurGlass, sigmaY: AppTokens.blurGlass),
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: p.glassStrong,
            border: Border(bottom: BorderSide(color: scrolled ? p.glassRim : Colors.transparent)),
          ),
          child: Padding(
            padding: EdgeInsets.only(top: top, left: onBack == null ? 16 : 4, right: 8),
            // A tab with no buttons keeps its title on the same line as one with them.
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 48),
              child: Row(children: [
                if (onBack != null)
                  IconButton(
                    key: const ValueKey('page-back'),
                    tooltip: 'Back',
                    constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                    onPressed: onBack,
                    icon: WebIcon(WebIcons.chevronLeft, size: 24, color: p.accent, strokeWidth: 2.3),
                  ),
                Expanded(
                  child: MediaQuery.withClampedTextScaling(
                    maxScaleFactor: 1.6, // the bar is 60 dp; body text still scales fully
                    child: Semantics(
                      header: true,
                      // A long title shrinks to fit a narrow phone instead of losing its end.
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Text(title,
                            maxLines: 1,
                            style: AppTypography.inter(fontSize: 26, fontWeight: FontWeight.w700, color: p.text, letterSpacing: -0.5)),
                      ),
                    ),
                  ),
                ),
                ...actions,
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// A page opened over a tab (Settings, Goals, Assistant, Bank SMS): the tabs'
/// own header with a back arrow, so every screen starts the same way.
class SubPage extends StatelessWidget {
  const SubPage({super.key, required this.title, this.actions = const [], required this.child});

  final String title;
  final List<Widget> actions;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: ScreenHeader(
        title: title,
        onBack: () => Navigator.of(context).maybePop(),
        actions: actions,
        // The header already sits under the status bar. Builder: read the padding below the Scaffold.
        child: Builder(builder: (context) => MediaQuery.removePadding(context: context, removeTop: true, child: child)),
      ),
    );
  }
}
