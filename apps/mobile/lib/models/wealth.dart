import 'json_read.dart';

/// One figure behind a row, as the server words it: an [amount] or a [text], with a note and a date: [date] is still
/// to come, [on] is the day it was logged.
typedef WealthLine = ({String label, int? amount, String? text, String? note, String? date, String? on});

WealthLine _line(Object? source) {
  final r = JsonReader('WealthLine', source);
  return (label: r.string('label'), amount: r.optMoney('amount'), text: r.optString('text'), note: r.optString('note'), date: r.optString('date'), on: r.optString('on'));
}

enum HoldingKind {
  investment(['mutual_fund', 'stocks', 'deposit', 'retirement', 'gold', 'crypto', 'business', 'other']),
  asset(['property', 'vehicle', 'jewellery', 'other']),
  loan(['home', 'vehicle', 'education', 'personal', 'other']);

  const HoldingKind(this.types);

  /// The engine's HOLDING_TYPES, the default first.
  final List<String> types;
}

const _typeLabels = {
  'mutual_fund': 'Mutual fund',
  'stocks': 'Stocks',
  'deposit': 'Deposit',
  'retirement': 'PF, NPS or PPF',
  'gold': 'Gold',
  'crypto': 'Crypto',
  'business': 'Business',
  'property': 'Property',
  'vehicle': 'Vehicle',
  'jewellery': 'Jewellery',
  'home': 'Home',
  'education': 'Education',
  'personal': 'Personal',
};
String holdingTypeLabel(String type) => _typeLabels[type] ?? 'Other';

/// GET /api/v1/wealth (ADR 0098): the balance sheet, the usual month and the next steps.
class Wealth {
  final BalanceSheet sheet;

  /// Null until a whole month is recorded; then there are no [steps] either.
  final MoneyPattern? pattern;
  final List<PlanStep> steps;

  /// What a month leaves for the [steps].
  final int monthly;

  /// The whole months behind [pattern] and the one still running, oldest first.
  final List<MoneyMonth> months;

  /// The month of [months] to show; null without any.
  final MoneyMonth? shownMonth;

  /// Null until income or spending says how big it has to be.
  final EmergencyFund? emergencyFund;

  /// What each row the app works out itself is made of.
  final List<WealthLine> savings, everyday, held, lent, logged;
  final List<({String id, String name, bool isBank, int balance})> accounts;
  final List<({String id, String name, int owed, int planned})> cards;
  final List<Holding> holdings;

  /// Investments and assets that were sold.
  final List<Holding> pastHoldings;

  const Wealth({required this.sheet, this.pattern, this.steps = const [], this.monthly = 0, this.months = const [], this.shownMonth, this.emergencyFund, this.savings = const [], this.everyday = const [], this.held = const [], this.lent = const [], this.logged = const [], this.accounts = const [], this.cards = const [], this.holdings = const [], this.pastHoldings = const []});

  factory Wealth.fromJson(Object? source) {
    final r = JsonReader('Wealth', source);
    final plan = r.json['plan'];
    final months = r.list('months', MoneyMonth.fromJson);
    final details = JsonReader('Wealth.details', r.json['details'] ?? const <String, dynamic>{});
    return Wealth(
      sheet: BalanceSheet.fromJson(r.json['sheet']),
      pattern: r.json['pattern'] == null ? null : MoneyPattern.fromJson(r.json['pattern']),
      steps: plan == null ? const [] : JsonReader('Wealth.plan', plan).list('steps', PlanStep.fromJson),
      monthly: plan == null ? 0 : JsonReader('Wealth.plan', plan).optMoney('monthly') ?? 0,
      months: months,
      shownMonth: months.where((m) => m.key == r.optString('shownMonth')).firstOrNull ?? months.lastOrNull,
      emergencyFund: r.json['emergencyFund'] == null ? null : EmergencyFund.fromJson(r.json['emergencyFund']),
      savings: details.list('savings', _line),
      everyday: details.list('everyday', _line),
      held: details.list('held', _line),
      lent: details.list('lent', _line),
      logged: details.list('logged', _line),
      accounts: r.list('accounts', (item) {
        final a = JsonReader('Wealth.account', item);
        return (id: a.string('id'), name: a.string('name'), isBank: a.string('type') == 'bank', balance: a.money('balance'));
      }),
      cards: r.list('cards', (item) {
        final c = JsonReader('Wealth.card', item);
        return (id: c.string('id'), name: c.string('name'), owed: c.money('owed'), planned: c.optMoney('planned') ?? 0);
      }),
      holdings: r.list('holdings', Holding.fromJson),
      pastHoldings: r.list('pastHoldings', Holding.fromJson),
    );
  }

  List<Holding> of(HoldingKind kind) => [for (final h in holdings) if (h.kind == kind) h];
}

/// Minor units throughout.
class BalanceSheet {
  /// [savings] is what Plan keeps back: [minimumBalance] and [goalSavings]. With [everyday] it makes [inAccounts].
  final int inAccounts, savings, minimumBalance, goalSavings, everyday;
  final int investments, loggedInvestments, assets, lent, owned, held, owed, netWorth;

  const BalanceSheet({
    required this.inAccounts,
    required this.savings,
    required this.minimumBalance,
    required this.goalSavings,
    required this.everyday,
    required this.investments,
    required this.loggedInvestments,
    required this.assets,
    required this.lent,
    required this.owned,
    required this.held,
    required this.owed,
    required this.netWorth,
  });

  factory BalanceSheet.fromJson(Object? source) {
    final r = JsonReader('BalanceSheet', source);
    return BalanceSheet(
      inAccounts: r.money('inAccounts'),
      savings: r.money('savings'),
      minimumBalance: r.money('minimumBalance'),
      goalSavings: r.money('goalSavings'),
      everyday: r.money('everyday'),
      investments: r.money('investments'),
      loggedInvestments: r.money('loggedInvestments'),
      assets: r.money('assets'),
      lent: r.money('lent'),
      owned: r.money('owned'),
      held: r.money('held'),
      owed: r.money('owed'),
      netWorth: r.money('netWorth'),
    );
  }
}

/// What came in, and how it was split.
class MoneyPattern {
  final int income, needs, wants, saved;

  /// Whole percents of income; null without income.
  final int? needsShare, wantsShare, savedShare;

  const MoneyPattern({
    required this.income,
    required this.needs,
    required this.wants,
    required this.saved,
    this.needsShare,
    this.wantsShare,
    this.savedShare,
  });

  factory MoneyPattern.fromJson(Object? source) {
    final r = JsonReader('MoneyPattern', source);
    return MoneyPattern(
      income: r.money('income'),
      needs: r.money('needs'),
      wants: r.money('wants'),
      saved: r.money('saved'),
      needsShare: r.optInt('needsShare'),
      wantsShare: r.optInt('wantsShare'),
      savedShare: r.optInt('savedShare'),
    );
  }
}

/// One month's [split], and the month before it: up to the same day while this one is running.
class MoneyMonth {
  final String key;
  final int year, month;
  final bool isRunning;
  final MoneyPattern split;
  final ({String key, String end, bool isSameDays, MoneyPattern split})? before;

  const MoneyMonth({required this.key, required this.year, required this.month, this.isRunning = false, required this.split, this.before});

  factory MoneyMonth.fromJson(Object? source) {
    final r = JsonReader('MoneyMonth', source);
    final before = r.json['before'];
    final b = before == null ? null : JsonReader('MoneyMonth.before', before);
    return MoneyMonth(
      key: r.string('key'),
      year: r.optInt('year') ?? 0,
      month: r.optInt('month') ?? 0,
      isRunning: r.flag('isRunning'),
      split: MoneyPattern.fromJson(source),
      before: b == null ? null : (key: b.string('key'), end: b.date('end'), isSameDays: b.flag('isSameDays'), split: MoneyPattern.fromJson(before)),
    );
  }
}

/// GET /api/v1/wealth/:year/:month: a past month's part in the user's wealth (ADR 0099).
class WealthMonth {
  const WealthMonth({required this.key, this.month, this.close});
  final String key;

  /// Its needs, wants and savings; null when nothing came in or went out.
  final MoneyMonth? month;

  /// How it began and ended; null before the first entry.
  final ({String on, int netCash, int opening, int saved, int income, int spent, int invested})? close;

  factory WealthMonth.fromJson(Object? source) {
    final r = JsonReader('WealthMonth', source);
    final close = r.json['close'];
    final c = close == null ? null : JsonReader('WealthMonth.close', close);
    return WealthMonth(
      key: r.string('key'),
      month: r.json['month'] == null ? null : MoneyMonth.fromJson(r.json['month']),
      close: c == null
          ? null
          : (
              on: c.date('on'),
              netCash: c.money('netCash'),
              opening: c.money('opening'),
              saved: c.money('saved'),
              income: c.money('income'),
              spent: c.money('spent'),
              invested: c.money('invested'),
            ),
    );
  }
}

/// How much the emergency fund holds of what it has to, and what goes in each month.
class EmergencyFund {
  final int have, target, left, months, monthly;

  /// The least to put in each month; more than [monthly] when a month does not leave it.
  final int needed;
  final double monthsHeld;

  /// How the total is worked out.
  final List<WealthLine> lines;

  const EmergencyFund({
    required this.have,
    required this.target,
    required this.left,
    required this.months,
    this.monthly = 0,
    this.needed = 0,
    this.monthsHeld = 0,
    this.lines = const [],
  });

  factory EmergencyFund.fromJson(Object? source) {
    final r = JsonReader('EmergencyFund', source);
    return EmergencyFund(
      have: r.money('have'),
      target: r.money('target'),
      left: r.money('left'),
      months: r.money('months'),
      monthly: r.optMoney('monthly') ?? 0,
      needed: r.optMoney('needed') ?? 0,
      monthsHeld: r.optDouble('monthsHeld') ?? 0,
      lines: r.list('lines', _line),
    );
  }
}

/// One next step. [now] is money to move once, [monthly] goes out of each month's income.
class PlanStep {
  /// 'cards' | 'trim' | 'overdue' | 'reserve' | 'loan' | 'invest' | 'goals'
  final String kind;

  /// In words from the server: what to do, and the reason.
  final String title, why;

  /// The figures it comes from.
  final List<WealthLine> lines;
  final int now, monthly;

  const PlanStep({required this.kind, required this.title, this.why = '', this.lines = const [], this.now = 0, this.monthly = 0});

  factory PlanStep.fromJson(Object? source) {
    final r = JsonReader('PlanStep', source);
    return PlanStep(
      kind: r.string('kind'),
      title: r.string('title'),
      why: r.optString('why') ?? '',
      lines: r.list('lines', _line),
      now: r.optMoney('now') ?? 0,
      monthly: r.optMoney('monthly') ?? 0,
    );
  }
}

/// Money that went into a holding ('buy'), came out of it ('sell') or was paid by it ('payout').
class HoldingMove {
  /// [ids] are its entries: a sale can have two.
  final String id, action, date, note;
  final List<String> ids;
  final int amount, gain;
  final String? accountId;

  /// It sold all of the holding.
  final bool closes;

  const HoldingMove({required this.id, required this.ids, required this.action, required this.amount, this.gain = 0, required this.date, this.accountId, this.note = '', this.closes = false});

  factory HoldingMove.fromJson(Object? source) {
    final r = JsonReader('HoldingMove', source);
    return HoldingMove(
      id: r.string('id'),
      ids: r.list('ids', (id) => '$id'),
      action: r.string('action'),
      amount: r.money('amount'),
      gain: r.optMoney('gain') ?? 0,
      date: r.date('date'),
      accountId: r.optString('accountId'),
      note: r.optString('note') ?? '',
      closes: r.flag('closes'),
    );
  }
}

/// An investment, another asset or a loan, at what it is worth now.
class Holding {
  final String id, type, name;
  final HoldingKind kind;
  final int value, monthlyIncome;
  final double? rate;

  /// Investments logged in Transactions are part of [value].
  final bool includesLogged;

  /// All that was paid for it, and the part still in it; null when not known. [gain] too.
  final int? putIn, inIt, gain;

  /// Taken out of it by selling, and [paid] by it as interest, dividend or rent.
  final int gotBack, paid;
  final bool isClosed;

  /// Newest first.
  final List<HoldingMove> moves;

  const Holding({
    required this.id,
    required this.kind,
    required this.type,
    required this.name,
    required this.value,
    this.monthlyIncome = 0,
    this.rate,
    this.includesLogged = false,
    this.putIn,
    this.inIt,
    this.gain,
    this.gotBack = 0,
    this.paid = 0,
    this.isClosed = false,
    this.moves = const [],
  });

  factory Holding.fromJson(Object? source) {
    final r = JsonReader('Holding', source);
    final kind = r.string('kind');
    return Holding(
      id: r.string('id'),
      kind: HoldingKind.values.asNameMap()[kind] ?? (throw ModelParseException('Holding', 'kind', kind, 'is not known')),
      type: r.string('type'),
      name: r.string('name'),
      value: r.money('value'),
      monthlyIncome: r.optMoney('monthlyIncome') ?? 0,
      rate: r.optDouble('rate'),
      includesLogged: r.flag('includesLogged'),
      putIn: r.optMoney('putIn'),
      inIt: r.optMoney('inIt'),
      gain: r.optMoney('gain'),
      gotBack: r.optMoney('gotBack') ?? 0,
      paid: r.optMoney('paid') ?? 0,
      isClosed: r.flag('isClosed'),
      moves: r.list('moves', HoldingMove.fromJson),
    );
  }
}
