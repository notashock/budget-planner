import 'dart:math' as math;

/// How money taken out of an investment or asset splits into what had been put in and the gain on it.
/// Selling part of it returns the same part of its cost; with the cost unknown there is no gain to tell.
///
/// Mirrors splitSale in packages/engine/src/holdings.js.
({int back, int gain}) splitSale({required int value, required int? inIt, required int amount}) {
  final got = math.max(0, amount);
  if (inIt == null) return (back: got, gain: 0);
  final cost = got >= value ? inIt : (inIt * got / value).round();
  final back = math.min(got, cost);
  return (back: back, gain: got - back);
}
