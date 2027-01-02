import 'json_read.dart';

enum AccountKind { bank, wallet, cash, creditCard }

/// A bank account, wallet, cash or credit card (all share /api/v1/accounts).
class Account {
  final String id;
  final String name;
  final AccountKind kind;
  final String? subtype;

  /// Last digits the user gave for the account number (shown as •••• 1234).
  final String? accountNumberMasked;
  final String? institution;

  /// Wallets: 'digital', 'cash', ...
  final String? walletType;

  /// Cards: what is owed, when the server sends it (simulation and /cards rows).
  final int? outstanding;

  /// Today's balance in minor units; null when the server did not send one
  /// (an opening balance is never shown in its place). Negative on a card: owed.
  final int? currentBalance;
  final int openingBalance;
  final int minimumBalance;
  final bool isPrimary;
  final bool isArchived;
  final String? color;

  // Credit card only (ADR 0070).
  final int? creditLimit;
  final int? statementDay;
  final int? dueDay;
  final String? payFromAccountId;

  final Map<String, dynamic> raw;

  const Account({
    required this.id,
    required this.name,
    required this.kind,
    this.subtype,
    this.accountNumberMasked,
    this.institution,
    this.walletType,
    this.outstanding,
    this.currentBalance,
    this.openingBalance = 0,
    this.minimumBalance = 0,
    this.isPrimary = false,
    this.isArchived = false,
    this.color,
    this.creditLimit,
    this.statementDay,
    this.dueDay,
    this.payFromAccountId,
    this.raw = const {},
  });

  static const _kinds = {
    'bank': AccountKind.bank,
    'wallet': AccountKind.wallet,
    'cash': AccountKind.cash,
    'credit_card': AccountKind.creditCard,
  };

  /// [fallbackKind] is for lists the server filtered by type (e.g. `?type=wallet`)
  /// whose rows predate the `type` column.
  factory Account.fromJson(Object? source, {AccountKind? fallbackKind}) {
    final r = JsonReader('Account', source);
    final rawKind = r.optString('type');
    final kind =
        _kinds[rawKind] ??
        fallbackKind ??
        (throw ModelParseException(
          'Account',
          'type',
          rawKind,
          'is not bank, wallet, cash or credit_card',
        ));
    return Account(
      id: r.string('id', aliases: ['_id']),
      name: r.optString('name') ?? '',
      kind: kind,
      subtype: r.optString('subtype'),
      accountNumberMasked: r.optString('accountNumberMasked'),
      institution: r.optString('institution'),
      walletType: r.optString('walletType'),
      outstanding: r.optMoney('outstanding'),
      currentBalance: r.optMoney('currentBalance'),
      openingBalance: r.optMoney('openingBalance') ?? 0,
      minimumBalance: r.optMoney('minimumBalance') ?? 0,
      isPrimary: r.flag('isPrimary'),
      isArchived: r.flag('isArchived'),
      color: r.optString('color'),
      creditLimit: r.optMoney('creditLimit'),
      statementDay: r.optInt('statementDay'),
      dueDay: r.optInt('dueDay'),
      payFromAccountId: r.optString('payFromAccountId'),
      raw: r.json,
    );
  }

  bool get isCard => kind == AccountKind.creditCard;

  /// Cash the user can spend: never a card (ADR 0070).
  bool get isLiquid => !isCard && !isArchived;
}

/// What is owed on a card: [outstanding] if sent, else minus its balance.
extension CardOwed on Account {
  int? get owed => outstanding ?? (currentBalance == null ? null : -currentBalance!);
}

/// The bill to act on now (`openBill` on a /cards row): a draft to confirm,
/// or a confirmed bill with something left to pay.
class CardBill {
  final String statementId;
  final int amount;
  final int remaining;
  final int? minimumDue;
  final String dueDate;
  final bool isDraft;
  final bool isOverdue;

  const CardBill({
    required this.statementId,
    required this.amount,
    required this.remaining,
    required this.dueDate,
    this.minimumDue,
    this.isDraft = false,
    this.isOverdue = false,
  });

  factory CardBill.fromJson(Object? source) {
    final r = JsonReader('CardBill', source);
    return CardBill(
      statementId: r.string('statementId'),
      amount: r.money('amount'),
      remaining: r.money('remaining'),
      minimumDue: r.optMoney('minimumDue'),
      dueDate: r.date('dueDate'),
      isDraft: r.flag('isDraft'),
      isOverdue: r.flag('isOverdue'),
    );
  }
}

enum StatementStatus { draft, open, paid, carried, unknown }

/// One generated card bill (card_statements).
class CardStatement {
  final String id;
  final String cycleStart;
  final String cycleEnd;
  final String dueDate;

  /// What the app worked out from the card's own entries.
  final int computedAmount;

  /// Net spend in this cycle (what the bill adds on top of anything carried).
  final int newSpend;

  /// What the user confirmed from the bank's statement, once confirmed.
  final int? statementAmount;
  final int? minimumDue;
  final StatementStatus status;

  /// Paid towards this bill, and what is left of it (nothing once the next bill took it over).
  final int paid;
  final int remaining;

  /// Where the bill stands after its payments: draft, open, partial, overdue, paid or carried.
  final String state;
  final bool paidLate;

  const CardStatement({
    required this.id,
    required this.cycleStart,
    required this.cycleEnd,
    required this.dueDate,
    required this.computedAmount,
    required this.status,
    this.newSpend = 0,
    this.statementAmount,
    this.minimumDue,
    this.paid = 0,
    this.remaining = 0,
    this.state = '',
    this.paidLate = false,
  });

  static const _statuses = {
    'draft': StatementStatus.draft,
    'open': StatementStatus.open,
    'paid': StatementStatus.paid,
    'carried': StatementStatus.carried,
  };

  factory CardStatement.fromJson(Object? source) {
    final r = JsonReader('CardStatement', source);
    return CardStatement(
      id: r.string('id', aliases: ['_id']),
      cycleStart: r.date('cycleStart'),
      cycleEnd: r.date('cycleEnd'),
      dueDate: r.date('dueDate'),
      computedAmount: r.money('computedAmount'),
      newSpend: r.optMoney('newSpend') ?? 0,
      statementAmount: r.optMoney('statementAmount'),
      minimumDue: r.optMoney('minimumDue'),
      status: _statuses[r.optString('status')] ?? StatementStatus.unknown,
      paid: r.optMoney('paid') ?? 0,
      remaining: r.optMoney('remaining') ?? 0,
      state: r.optString('state') ?? r.optString('status') ?? '',
      paidLate: r.flag('paidLate'),
    );
  }

  /// The amount to start from when confirming: confirmed, else computed.
  int get billAmount => statementAmount ?? computedAmount;
}

/// What pays a bill: free money first, then savings; the rest is short.
typedef BillSources = ({int fromFree, int fromSavings, int shortfall});

/// A bill to come on a card: the one owed now, or the next one at the current pace.
typedef PayableBill = ({bool isBilled, int amount, String? dueDate, BillSources sources});

/// The money there will be on a bill's due date (ADR 0109).
/// balance + income − expenses − everyday − other cards − savings = free.
class CardMoney {
  final String date;
  final int balance, income, expenses, everyday, everydayRate, otherCards, savings, free;

  CardMoney.fromReader(JsonReader r)
      : date = r.optDate('date') ?? '',
        balance = r.optMoney('balance') ?? 0,
        income = r.optMoney('income') ?? 0,
        expenses = r.optMoney('expenses') ?? 0,
        everyday = r.optMoney('everyday') ?? 0,
        everydayRate = r.optMoney('everydayRate') ?? 0,
        otherCards = r.optMoney('otherCards') ?? 0,
        savings = r.optMoney('savings') ?? 0,
        free = r.optMoney('free') ?? 0;
}

/// Whether free money pays a card's bills, or savings have to, or neither is enough (CONTEXT.md).
class CardPayability {
  /// free | savings | short: the worst of [bills].
  final String status;
  final String bandLabel;
  final List<PayableBill> bills;

  /// Null from a server older than ADR 0109.
  final CardMoney? money;
  final int leftBeforeSavings;
  final int leftWithSavings;

  /// Card spending per day the next bill is worked out with.
  final int rate;

  const CardPayability({
    required this.status,
    required this.bandLabel,
    this.bills = const [],
    this.money,
    this.leftBeforeSavings = 0,
    this.leftWithSavings = 0,
    this.rate = 0,
  });

  factory CardPayability.fromJson(Object? source) {
    final r = JsonReader('CardPayability', source);
    final money = r.json['money'];
    return CardPayability(
      status: r.optString('status') ?? '',
      bandLabel: r.optString('bandLabel') ?? '',
      bills: r.json['bills'] == null
          ? const []
          : r.list('bills', (source) {
              final b = JsonReader('PayableBill', source);
              return (
                isBilled: b.optString('kind') == 'billed',
                amount: b.optMoney('amount') ?? 0,
                dueDate: b.optDate('dueDate'),
                sources: (
                  fromFree: b.optMoney('fromFree') ?? 0,
                  fromSavings: b.optMoney('fromSavings') ?? 0,
                  shortfall: b.optMoney('shortfall') ?? 0,
                ),
              );
            }),
      money: money == null ? null : CardMoney.fromReader(JsonReader('CardMoney', money)),
      leftBeforeSavings: r.optMoney('leftBeforeSavings') ?? 0,
      leftWithSavings: r.optMoney('leftWithSavings') ?? 0,
      rate: r.optMoney('rate') ?? 0,
    );
  }
}

/// A card from /api/v1/cards: the account plus what is owed, this cycle and its bills.
class CreditCardSummary {
  final Account account;
  final int outstanding;
  final int? availableCredit;
  final double? utilization;
  final int unbilledSoFar;
  final String? cycleStart;
  final String? cycleEnd;
  final String? cycleDueDate;
  final CardBill? openBill;
  final List<CardStatement> statements;

  const CreditCardSummary({
    required this.account,
    required this.outstanding,
    this.availableCredit,
    this.utilization,
    this.unbilledSoFar = 0,
    this.cycleStart,
    this.cycleEnd,
    this.cycleDueDate,
    this.openBill,
    this.statements = const [],
  });

  factory CreditCardSummary.fromJson(Object? source) {
    final r = JsonReader('CreditCardSummary', source);
    final bill = r.json['openBill'];
    return CreditCardSummary(
      account: Account.fromJson(r.json, fallbackKind: AccountKind.creditCard),
      outstanding: r.money('outstanding'),
      availableCredit: r.optMoney('availableCredit'),
      utilization: r.optDouble('utilization'),
      unbilledSoFar: r.optMoney('unbilledSoFar') ?? 0,
      cycleStart: r.optDate('cycleStart'),
      cycleEnd: r.optDate('cycleEnd'),
      cycleDueDate: r.optDate('cycleDueDate'),
      openBill: bill == null ? null : CardBill.fromJson(bill),
      statements: r.list('statements', CardStatement.fromJson),
    );
  }

  /// The draft statement behind [openBill], when the bill still needs confirming.
  /// (Statements carry `status`, not `isDraft`; only the open bill has that flag.)
  CardStatement? get draftToConfirm {
    final bill = openBill;
    if (bill == null || !bill.isDraft) return null;
    for (final st in statements) {
      if (st.id == bill.statementId) return st;
    }
    return null;
  }
}

/// A card as the month simulation reports it: owed today and what pays its bills.
class SimulatedCard {
  final Account account;
  final CardPayability? payability;

  /// The bill to pay now, if any.
  final CardBill? openBill;

  final int paidInCycle;

  /// Owed but not on a bill yet.
  final int unbilled;

  /// Payments planned on it and not owed yet, soonest first (ADR 0111).
  final List<({String name, String date, int amount})> plannedPayments;
  int get planned => plannedPayments.fold(0, (sum, p) => sum + p.amount);

  /// The day the next bill is made.
  final String? nextStatementDate;

  const SimulatedCard({
    required this.account,
    this.payability,
    this.openBill,
    this.paidInCycle = 0,
    this.unbilled = 0,
    this.plannedPayments = const [],
    this.nextStatementDate,
  });

  factory SimulatedCard.fromJson(Object? source) {
    final r = JsonReader('SimulatedCard', source);
    final p = r.json['payability'];
    final bill = r.json['openBill'];
    return SimulatedCard(
      account: Account.fromJson(r.json, fallbackKind: AccountKind.creditCard),
      payability: p == null ? null : CardPayability.fromJson(p),
      openBill: bill == null ? null : CardBill.fromJson(bill),
      paidInCycle: r.optMoney('paidInCycle') ?? 0,
      unbilled: r.optMoney('unbilled') ?? r.optMoney('unbilledSoFar') ?? 0,
      plannedPayments: r.list('plannedPayments', (item) {
        final p = JsonReader('SimulatedCard.plannedPayment', item);
        return (name: p.string('name'), date: p.string('date'), amount: p.money('amount'));
      }),
      nextStatementDate: r.optDate('nextStatementDate') ?? r.optDate('cycleEnd'),
    );
  }
}
