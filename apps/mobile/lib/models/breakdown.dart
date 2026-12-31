import 'json_read.dart';

/// GET /api/v1/reports/breakdown (packages/engine/src/breakdown.js): what really
/// happened by month and year, each next to the period before it. Settled
/// entries only; the server does the sums and this app draws them.

/// How a figure moved. [pct] is null when a percentage would say nothing.
class Change {
  const Change({required this.previous, required this.diff, this.pct});
  final int previous, diff;
  final int? pct;

  static Change? fromJson(Object? source) {
    if (source == null) return null;
    final r = JsonReader('Change', source);
    return Change(previous: r.money('previous'), diff: r.money('diff'), pct: r.optInt('pct'));
  }
}

/// The earlier period a month or year is measured against.
class Comparison {
  Comparison._(this._r, this._changes);
  final JsonReader _r;
  final Map<String, Change?> _changes;

  static const _figures = [
    'income', 'spent', 'invested', 'bills', 'everyday', 'saved', 'moneyIn', 'moneyOut', 'perDay', 'noSpendDays', 'endBalance',
  ];

  static Comparison? fromJson(Object? source) {
    if (source == null) return null;
    final r = JsonReader('Comparison', source);
    return Comparison._(r, {for (final f in _figures) f: Change.fromJson(r.json[f])});
  }

  String get key => _r.string('key');
  String? get start => _r.optDate('start');
  String? get end => _r.optDate('end');
  bool get isSameDays => _r.flag('isSameDays');

  /// The whole earlier month, day by day.
  List<int> get spentByDay => _ints(_r, 'spentByDay');
  Change? operator [](String figure) => _changes[figure];
}

/// [isRest] gathers the categories too small to list.
typedef CategoryAmount = ({String name, int amount, int? previous, int count, bool isRest});

/// A bill that comes every month, on its day in this one.
typedef RepeatingBill = ({String name, String date, int amount, bool isFixed});

List<int> _ints(JsonReader r, String key) => r.list(key, (v) => (v as num).round());

/// One month (a salary cycle) or one calendar year of them.
class BreakdownPeriod {
  BreakdownPeriod._(this._r)
      : key = '${_r.json['key']}',
        year = _r.optInt('year') ?? 0,
        month = _r.optInt('month') ?? 0,
        comparison = Comparison.fromJson(_r.json['comparison']),
        categories = _r.list('categories', (c) {
          final r = JsonReader('CategoryAmount', c);
          return (name: r.string('name'), amount: r.money('amount'), previous: r.optMoney('previous'), count: r.optInt('count') ?? 0, isRest: r.flag('isRest'));
        }),
        repeating = _r.list('repeating', (b) {
          final r = JsonReader('RepeatingBill', b);
          return (name: r.string('name'), date: r.date('date'), amount: r.money('amount'), isFixed: r.flag('isFixed'));
        }),
        months = _r.list('months', (m) => BreakdownPeriod.fromJson(m)),
        everydayByDay = _ints(_r, 'everydayByDay'),
        billsByDay = _ints(_r, 'billsByDay'),
        weekdays = _r.list('weekdays', (v) => (v as num?)?.round());

  factory BreakdownPeriod.fromJson(Object? source) => BreakdownPeriod._(JsonReader('BreakdownPeriod', source));

  final JsonReader _r;
  final String key;
  final int year, month;
  final Comparison? comparison;
  final List<CategoryAmount> categories;
  final List<RepeatingBill> repeating;

  /// A year's months, with their headline figures only.
  final List<BreakdownPeriod> months;
  final List<int> everydayByDay, billsByDay;

  /// Average everyday spending, Monday first; null for a weekday not reached yet.
  final List<int?> weekdays;

  /// A figure by its server name, zero when the period does not carry it.
  int operator [](String figure) => _r.optMoney(figure) ?? 0;

  String get start => _r.date('start');
  bool get isRunning => _r.flag('isRunning');
  int get lengthDays => _r.optInt('lengthDays') ?? everydayByDay.length;

  /// The close that 'saved' counts from; its key is null for the very first month.
  ({String? key, int balance})? get savedFrom {
    final raw = _r.json['savedFrom'];
    if (raw == null) return null;
    final r = JsonReader('SavedFrom', raw);
    return (key: r.optString('key'), balance: r.money('balance'));
  }

  /// Where a running month's savings are heading; null for a finished one.
  int? get projectedSaved => _r.optMoney('projectedSaved');

  /// Everyday spending to plan for next month; null until the month is over.
  int? get suggestedEveryday => _r.optMoney('suggestedEveryday');
  int get wholeMonths => _r.optInt('wholeMonths') ?? 0;
  String? get bestMonth => _r.optString('bestMonth');
  String? get costliestMonth => _r.optString('costliestMonth');

  ({String date, int amount})? get biggestDay {
    final raw = _r.json['biggestDay'];
    if (raw == null) return null;
    final r = JsonReader('BiggestDay', raw);
    return (date: r.date('date'), amount: r.money('amount'));
  }
}

class Breakdown {
  const Breakdown({required this.months, required this.years, this.today = 0, this.last7 = 0, this.last7Change});

  factory Breakdown.fromJson(Object? source) {
    final r = JsonReader('Breakdown', source);
    final recent = r.json['recent'] == null ? null : JsonReader('Recent', r.json['recent']);
    return Breakdown(
      months: r.list('months', BreakdownPeriod.fromJson),
      years: r.list('years', BreakdownPeriod.fromJson),
      today: recent?.optMoney('today') ?? 0,
      last7: recent?.optMoney('last7') ?? 0,
      last7Change: Change.fromJson(recent?.json['last7Change']),
    );
  }

  /// A card's balance is what it owes, so its figures read as an amount owed (web's asOwed).
  factory Breakdown.ofCard(Object? source) {
    int owed(Object? v) => 0 - ((v as num?)?.round() ?? 0);
    Map<String, dynamic> flip(Object? raw) {
      final m = Map<String, dynamic>.from(raw as Map), now = owed(m['endBalance']);
      final comparison = m['comparison'], change = comparison is Map ? comparison['endBalance'] : null;
      if (change is Map) {
        final previous = owed(change['previous']), diff = now - previous;
        m['comparison'] = {
          ...comparison as Map,
          'endBalance': {'previous': previous, 'diff': diff, 'pct': previous > 0 ? (diff / previous * 100).round() : null},
        };
      }
      if (m['months'] is List) m['months'] = [for (final x in m['months'] as List) flip(x)];
      return m..['endBalance'] = now;
    }

    final json = Map<String, dynamic>.from(source as Map);
    for (final key in ['months', 'years']) {
      json[key] = [for (final x in json[key] as List? ?? const []) flip(x)];
    }
    return Breakdown.fromJson(json);
  }

  /// Oldest first.
  final List<BreakdownPeriod> months, years;

  /// Everyday spending today and in the last seven days.
  final int today, last7;
  final Change? last7Change;
}

/// One settled entry on the day the breakdown counts it (engine listMonthEntries).
class BreakdownEntry {
  const BreakdownEntry({required this.date, required this.name, required this.category, required this.amount, this.isMove = false, this.isSpend = false, this.part, this.refunds = const []});

  factory BreakdownEntry.fromJson(Object? source) {
    final r = JsonReader('BreakdownEntry', source);
    return BreakdownEntry(
      date: r.date('date'),
      name: r.string('name'),
      category: r.string('category'),
      amount: r.money('amount'),
      isMove: r.flag('isMove'),
      isSpend: r.flag('isSpend'),
      part: r.optString('part'),
      refunds: r.list('refunds', (v) {
        final back = JsonReader('BreakdownRefund', v);
        return (date: back.date('date'), name: back.string('name'), amount: back.money('amount'));
      }),
    );
  }

  final String date, name, category;

  /// Above zero came in, below zero went out, net of [refunds]; only its size when [isMove].
  final int amount;

  /// Money that only changed places.
  final bool isMove;

  /// Counted by the categories.
  final bool isSpend;

  /// 'income' | 'need' | 'want' | 'invested', for the Wealth tab; null for money that only moved.
  final String? part;

  /// What came back of a spend, oldest first.
  final List<({String date, String name, int amount})> refunds;
}
