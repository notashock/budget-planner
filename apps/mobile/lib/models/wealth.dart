import 'json_read.dart';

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
  final List<({String id, String name, bool isBank, int balance})> accounts;
  final List<({String id, String name, int owed})> cards;
  final List<Holding> holdings;

  const Wealth({required this.sheet, this.pattern, this.steps = const [], this.accounts = const [], this.cards = const [], this.holdings = const []});

  factory Wealth.fromJson(Object? source) {
    final r = JsonReader('Wealth', source);
    final plan = r.json['plan'];
    return Wealth(
      sheet: BalanceSheet.fromJson(r.json['sheet']),
      pattern: r.json['pattern'] == null ? null : MoneyPattern.fromJson(r.json['pattern']),
      steps: plan == null ? const [] : JsonReader('Wealth.plan', plan).list('steps', PlanStep.fromJson),
      accounts: r.list('accounts', (item) {
        final a = JsonReader('Wealth.account', item);
        return (id: a.string('id'), name: a.string('name'), isBank: a.string('type') == 'bank', balance: a.money('balance'));
      }),
      cards: r.list('cards', (item) {
        final c = JsonReader('Wealth.card', item);
        return (id: c.string('id'), name: c.string('name'), owed: c.money('owed'));
      }),
      holdings: r.list('holdings', Holding.fromJson),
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

/// One next step. [now] is money to move once, [monthly] goes out of each month's income.
class PlanStep {
  /// 'trim' | 'overdue' | 'reserve' | 'loan' | 'invest' | 'goals'
  final String kind;
  final String name;
  final int now, monthly;

  /// What the step is measured by: spent on it now, owed, in reserve, or invested a month.
  final int amount;
  final int target;
  final double monthsHeld;
  final int monthsWanted;
  final int count;

  /// What goals with a date need a month; Plan sets it aside.
  final int needed;
  final double rate;

  const PlanStep({
    required this.kind,
    this.name = '',
    this.now = 0,
    this.monthly = 0,
    this.amount = 0,
    this.target = 0,
    this.monthsHeld = 0,
    this.monthsWanted = 0,
    this.count = 0,
    this.needed = 0,
    this.rate = 0,
  });

  factory PlanStep.fromJson(Object? source) {
    final r = JsonReader('PlanStep', source);
    return PlanStep(
      kind: r.string('kind'),
      name: r.optString('name') ?? '',
      now: r.optMoney('now') ?? 0,
      monthly: r.optMoney('monthly') ?? 0,
      amount: r.optMoney('spends', aliases: const ['owed', 'have', 'already']) ?? 0,
      target: r.optMoney('target') ?? 0,
      monthsHeld: r.optDouble('monthsHeld') ?? 0,
      monthsWanted: r.optInt('monthsWanted') ?? 0,
      count: r.optInt('count') ?? 0,
      needed: r.optMoney('needed') ?? 0,
      rate: r.optDouble('rate') ?? 0,
    );
  }
}

/// An investment, another asset or a loan, at the value the user last typed.
class Holding {
  final String id, type, name;
  final HoldingKind kind;
  final int value, monthlyIncome;
  final double? rate;

  /// Investments logged in Transactions are part of [value].
  final bool includesLogged;

  const Holding({
    required this.id,
    required this.kind,
    required this.type,
    required this.name,
    required this.value,
    this.monthlyIncome = 0,
    this.rate,
    this.includesLogged = false,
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
    );
  }
}
