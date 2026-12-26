import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../theme/app_palette.dart';
import '../theme/app_tokens.dart';

/// Surface colours for the one materials rule shared with the web app:
/// content (cards, grouped rows) is solid; only things that float over content
/// (the dock, the compact header, sheets) are frosted glass.
extension GlassPalette on AppPalette {
  bool get _dark => bg.computeLuminance() < 0.2;

  /// Fill for cards and grouped rows: solid, like web's `.ui-card`.
  Color get glassFill => surface;

  /// Hairline around cards and grouped rows.
  Color get glassEdge => border;

  /// Translucent fill for the floating chrome that sits on a blur (`--glass`).
  Color get glassStrong => _dark ? AppTokens.darkGlass : AppTokens.lightGlass;

  /// The edge of floating glass (`--glass-edge`).
  Color get glassRim => _dark ? AppTokens.darkGlassEdge : AppTokens.lightGlassEdge;

  /// Fill of menus: the sheets' glass colour laid over a surface, so it is solid.
  Color get menuFill => Color.alphaBlend(_dark ? AppTokens.darkGlassSheet : AppTokens.lightGlassSheet, surface);

  Color get glassShadow => _dark ? const Color(0x66000000) : const Color(0x1A1E293B);
}

/// The page background. Kept as a widget so every route paints an opaque page,
/// but it is now the plain `--bg` colour, as on web: no colour wash.
class GlassBackdrop extends StatelessWidget {
  const GlassBackdrop({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => ColoredBox(color: context.palette.bg, child: child);
}

/// A frosted panel: blur of what is behind, a translucent fill, a bright
/// edge and a soft drop shadow. Only for bars, sheets and floating controls;
/// cards use the solid [GlassPalette.glassFill].
class Glass extends StatelessWidget {
  const Glass({
    super.key,
    required this.child,
    this.radius = const BorderRadius.all(Radius.circular(22)),
    this.blur = AppTokens.blurGlass,
    this.color,
    this.shadow = true,
    this.rim = true,
  });

  final Widget child;
  final BorderRadius radius;
  final double blur;
  final Color? color;
  final bool shadow;

  /// The hairline edge. Off for sheets: on a phone it would run down the
  /// screen's sides and along the bottom like a frame.
  final bool rim;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: shadow ? [BoxShadow(color: p.glassShadow, blurRadius: 30, offset: const Offset(0, 10))] : null,
      ),
      child: ClipRRect(
        borderRadius: radius,
        // Bars in one BackdropGroup share a single blur of the page
        child: BackdropFilter.grouped(
          filter: ImageFilter.blur(sigmaX: blur, sigmaY: blur),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: color ?? p.glassStrong,
              borderRadius: radius,
              border: rim ? Border.all(color: p.glassRim, width: 0.8) : null,
            ),
            child: child,
          ),
        ),
      ),
    );
  }
}

/// Wraps every page route in [GlassBackdrop], so pages are opaque to the
/// route below while their own background stays a frosted wash.
class GlassPageTransitions extends PageTransitionsBuilder {
  const GlassPageTransitions(this.inner);
  final PageTransitionsBuilder inner;

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) => inner.buildTransitions(route, context, animation, secondaryAnimation, GlassBackdrop(child: child));
}
