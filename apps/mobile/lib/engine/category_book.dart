import 'dart:math' as math;
import '../models/transaction.dart';

/// Learned categories: which spending categories this person actually uses.
///
/// Every saved spend or plan counts as one use of its category; a use counts
/// half as much after 45 days, so the list follows what someone spends on now.
/// Built-in categories start with a small score so a new user still sees
/// them, and a name typed under "Other" becomes a real category the first time
/// it is saved. Names match without regard to case or spacing.
///
/// Mirrors apps/web/src/utils/categoryBook.js.
abstract final class CategoryBook {
  static const other = 'Other';
  static const topCount = 4;
  static const _halfLifeDays = 45.0;
  static const _defaultSeed = 0.25;

  /// Case- and space-insensitive key; '' for none.
  static String key(String? name) => (name ?? '').toLowerCase().replaceAll(RegExp(r'\s+'), ' ').trim();

  /// Spaces collapsed; all-lower or all-upper words get a capital ("pet care" -> "Pet Care").
  static String tidy(String? name) {
    final s = (name ?? '').replaceAll(RegExp(r'\s+'), ' ').trim();
    if (s.isEmpty) return '';
    if (s != s.toLowerCase() && s != s.toUpperCase()) return s;
    return s.toLowerCase().split(' ').map((w) => w.isEmpty ? w : w[0].toUpperCase() + w.substring(1)).join(' ');
  }

  /// The spelling already in use for [typed], or its tidy form.
  static String resolve(String typed, Iterable<String> known) {
    final k = key(typed);
    if (k.isEmpty) return '';
    for (final n in known) {
      if (key(n) == k) return n;
    }
    return tidy(typed);
  }

  /// Ranks [uses] (name, when) over [defaults]; returns the top few and the rest.
  static ({List<String> top, List<String> rest}) rank({
    Iterable<(String, DateTime)> uses = const [],
    List<String> defaults = const [],
    DateTime? now,
    int top = topCount,
  }) {
    final at = now ?? DateTime.now();
    final score = <String, double>{};
    final names = <String, String>{};
    final order = <String, int>{};
    final latest = <String, DateTime>{};
    for (final (i, d) in defaults.indexed) {
      final k = key(d);
      if (k.isEmpty || k == key(other)) continue;
      score[k] = _defaultSeed - i * 0.001;
      names[k] = d;
      order[k] = i;
    }
    for (final (name, used) in uses) {
      final k = key(name);
      if (k.isEmpty || k == key(other)) continue;
      final ageDays = math.max(0, at.difference(used).inMinutes / 1440.0);
      score[k] = (score[k] ?? 0) + math.pow(0.5, ageDays / _halfLifeDays).toDouble();
      if (!latest.containsKey(k) || !used.isBefore(latest[k]!)) {
        latest[k] = used;
        if (!order.containsKey(k)) names[k] = tidy(name);
      }
    }
    final ranked = score.keys.toList()
      ..sort((a, b) {
        final s = score[b]!.compareTo(score[a]!);
        if (s != 0) return s;
        final o = (order[a] ?? 1 << 30).compareTo(order[b] ?? 1 << 30);
        return o != 0 ? o : a.compareTo(b);
      });
    final display = [for (final k in ranked) names[k]!];
    return (top: display.take(top).toList(), rest: display.skip(top).toList());
  }

  /// Income sources to start with. Once any has been used, only the used ones are offered.
  static const startingSources = ['Freelance', 'Bonus', 'Gift'];

  static bool isSalary(String name) => key(name) == 'salary';

  /// Not a source of income of its own: salary has its schedule, the rest is money moved.
  static const _notSources = {'salary', 'income', 'refund', 'transfer', 'held & lent'};

  /// Ranks income sources by [uses], without any that was never used.
  static ({List<String> top, List<String> rest}) rankSources(Iterable<(String, DateTime)> uses, {DateTime? now}) {
    final own = [for (final u in uses) if (!_notSources.contains(key(u.$1))) u];
    return rank(uses: own, defaults: own.isEmpty ? startingSources : const [], now: now);
  }

  /// Spends in the loaded transactions, as uses; [isIncome] for where money came from.
  static Iterable<(String, DateTime)> usesFrom(Iterable<Transaction> txs, {bool isIncome = false}) sync* {
    for (final t in txs) {
      if (t.isIncome != isIncome || t.holdingId != null || t.transferId != null || t.category.isEmpty) continue;
      final when = DateTime.tryParse(t.date);
      if (when != null) yield (t.category, when);
    }
  }
}
