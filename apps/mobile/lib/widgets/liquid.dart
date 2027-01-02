import 'dart:math' as math;

import 'package:flutter/widgets.dart';

/// The liquid shapes, the same as web's utils/liquid.js.
///
/// How much of its width the coming screen has covered at [d] (0 at the
/// bottom, 1 at the top) once [t] (0 to 1) of the switch is done. It pours in
/// from the dock: the bottom leads and the top follows, in one smooth wave.
double liquidReach(double t, double d) {
  const lag = 0.5;
  final late = lag * (1 - math.cos(math.pi * d)) / 2;
  return (t * (1 + lag) - late).clamp(0.0, 1.0);
}

/// The wave's edge from the top of [size] to the bottom. [dir]: 1 when the
/// screen comes from the right, -1 from the left.
Path _edge(Size size, double t, double dir) {
  const steps = 32;
  final path = Path();
  for (var i = 0; i <= steps; i++) {
    final y = size.height * i / steps;
    final reach = size.width * liquidReach(t, 1 - i / steps);
    final x = dir > 0 ? size.width - reach : reach;
    i == 0 ? path.moveTo(x, y) : path.lineTo(x, y);
  }
  return path;
}

/// Cuts the coming screen to the part the wave has reached.
class LiquidClipper extends CustomClipper<Path> {
  LiquidClipper(this.t, this.dir) : super(reclip: t);
  final Animation<double> t;
  final double dir;

  @override
  Path getClip(Size size) {
    final side = dir > 0 ? size.width : 0.0;
    return _edge(size, t.value, dir)
      ..lineTo(side, size.height)
      ..lineTo(side, 0)
      ..close();
  }

  @override
  bool shouldReclip(LiquidClipper old) => old.t != t || old.dir != dir;
}

/// The wave's rim: a soft shade that fades out from a bright line.
class LiquidRimPainter extends CustomPainter {
  LiquidRimPainter(this.t, this.dir, {required this.shade, required this.rim}) : super(repaint: t);
  final Animation<double> t;
  final double dir;
  final Color shade, rim;

  @override
  void paint(Canvas canvas, Size size) {
    final fade = (1 - t.value).clamp(0.0, 1.0);
    if (fade == 0) return;
    canvas.clipRect(Offset.zero & size);
    final edge = _edge(size, t.value, dir);
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeJoin = StrokeJoin.round;
    // A few see-through strokes instead of a blur, which would be redone every frame
    for (final width in const [36.0, 24.0, 14.0, 6.0]) {
      canvas.drawPath(edge, stroke..strokeWidth = width..color = shade.withValues(alpha: shade.a * 0.35 * fade));
    }
    canvas.drawPath(edge, stroke..strokeWidth = 1.5..color = rim);
  }

  @override
  bool shouldRepaint(LiquidRimPainter old) => old.t != t || old.dir != dir || old.shade != shade || old.rim != rim;
}

/// One drop between two places. Together ([head] == [tail]) it is a rounded
/// rectangle [width] wide; apart, the end left behind shrinks, and the middle
/// draws thin, until the rest of it has flowed over.
Path liquidDrop({required double head, required double tail, required double width, required double height, double radius = 16}) {
  final pull = ((head - tail).abs() / width).clamp(0.0, 1.0);
  final left = math.min(head, tail), right = math.max(head, tail) + width;
  final headHalf = height / 2 * (1 - 0.12 * pull), tailHalf = height / 2 * (1 - 0.45 * pull);
  final (a, b) = head >= tail ? (tailHalf, headHalf) : (headHalf, tailHalf);
  final neck = height / 2 * (1 - 0.72 * pull);
  final c = height / 2;
  final ra = math.min(radius, a), rb = math.min(radius, b);
  final x1 = left + ra, x2 = right - rb, third = (x2 - x1) / 3;
  return Path()
    ..moveTo(x1, c - a)
    ..cubicTo(x1 + third, c - neck, x2 - third, c - neck, x2, c - b)
    ..quadraticBezierTo(right, c - b, right, c - b + rb)
    ..lineTo(right, c + b - rb)
    ..quadraticBezierTo(right, c + b, x2, c + b)
    ..cubicTo(x2 - third, c + neck, x1 + third, c + neck, x1, c + a)
    ..quadraticBezierTo(left, c + a, left, c + a - ra)
    ..lineTo(left, c - a + ra)
    ..quadraticBezierTo(left, c - a, x1, c - a)
    ..close();
}

/// The dock's drop: [head] and [tail] are slots (0 is the first tab).
class LiquidDropPainter extends CustomPainter {
  const LiquidDropPainter({required this.head, required this.tail, required this.slots, required this.color});
  final double head, tail;
  final int slots;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    final slot = size.width / slots;
    canvas.drawPath(
      liquidDrop(head: head * slot + 4, tail: tail * slot + 4, width: slot - 8, height: size.height),
      Paint()..color = color,
    );
  }

  @override
  bool shouldRepaint(LiquidDropPainter old) =>
      old.head != head || old.tail != tail || old.slots != slots || old.color != color;
}
