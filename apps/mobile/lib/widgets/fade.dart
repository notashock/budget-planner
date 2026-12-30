import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

/// Opacity that costs nothing once its child is fully shown. Flutter's own
/// keeps a layer of its own at opacity 1 too, one for every row of a list, and
/// each of them is put together again on every frame of a scroll.
class Fade extends SingleChildRenderObjectWidget {
  const Fade({super.key, required this.opacity, super.child});
  final double opacity;

  @override
  RenderFade createRenderObject(BuildContext context) => RenderFade(opacity: opacity);

  @override
  void updateRenderObject(BuildContext context, RenderFade renderObject) => renderObject.opacity = opacity;
}

class RenderFade extends RenderOpacity {
  RenderFade({super.opacity});

  @override
  bool get alwaysNeedsCompositing => super.alwaysNeedsCompositing && opacity < 1;
}
