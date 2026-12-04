import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';

import '../theme/app_palette.dart';

/// Apple-style glass colours, derived from the palette so light, dark and
/// device-accent themes all get them.
extension GlassPalette on AppPalette {
  bool get _dark => bg.computeLuminance() < 0.2;

  /// Translucent fill for cards and grouped rows.
  Color get glassFill => _dark ? const Color(0x14FFFFFF) : const Color(0x9EFFFFFF);

  /// Denser fill for bars and sheets that sit on a blur.
  Color get glassStrong => _dark ? const Color(0xB81C1C22) : const Color(0xC7FFFFFF);

  /// The bright hairline that edges glass.
  Color get glassEdge => _dark ? const Color(0x24FFFFFF) : const Color(0xCCFFFFFF);

  Color get glassShadow => _dark ? const Color(0x66000000) : const Color(0x1A1E293B);
}

/// The soft colour wash every page sits on, so glass above it has something
/// to frost. Drawn once per route (see [AppTheme]), never per card.
class GlassBackdrop extends StatelessWidget {
  const GlassBackdrop({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final dark = p.bg.computeLuminance() < 0.2;
    Widget blob(Alignment at, Color c, double radius) => Positioned.fill(
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: RadialGradient(center: at, radius: radius, colors: [c, c.withAlpha(0)]),
        ),
      ),
    );
    return Stack(
      children: [
        Positioned.fill(child: ColoredBox(color: dark ? const Color(0xFF060608) : const Color(0xFFF2F3F8))),
        blob(const Alignment(-1.1, -0.9), dark ? const Color(0x553B3B98) : const Color(0x80B9C6FF), 1.1),
        blob(const Alignment(1.2, -0.2), p.accent.withAlpha(dark ? 0x33 : 0x40), 0.9),
        blob(const Alignment(-0.6, 1.1), dark ? const Color(0x40702A5C) : const Color(0x66FFD3E2), 1.0),
        Positioned.fill(child: child),
      ],
    );
  }
}

/// A frosted panel: blur of what is behind, a translucent fill, a bright
/// hairline edge and a soft drop shadow. Use for bars, sheets and floating
/// controls; plain cards use [GlassPalette.glassFill] without the blur cost.
class Glass extends StatelessWidget {
  const Glass({
    super.key,
    required this.child,
    this.radius = const BorderRadius.all(Radius.circular(22)),
    this.blur = 28,
    this.color,
    this.shadow = true,
  });

  final Widget child;
  final BorderRadius radius;
  final double blur;
  final Color? color;
  final bool shadow;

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
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: blur, sigmaY: blur),
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: color ?? p.glassStrong,
              borderRadius: radius,
              border: Border.all(color: p.glassEdge, width: 0.8),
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
