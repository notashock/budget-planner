// The month's money in Details: what was paid, what is still planned, and what
// is left. Same rules as packages/engine/src/planInsights.js.
import '../models/simulation.dart';

const _heldAndLent = {'held_in', 'held_return', 'lent_out', 'lent_repaid'};

/// Moves money without spending it: own-account transfers, held or lent money, card bills.
bool _movesMoney(TimelineEvent e) {
  final r = e.raw;
  return const {'transfer', 'pass-through', 'card-bill'}.contains(r['itemType']) ||
      r['origin'] == 'transfer' ||
      r['transferId'] != null ||
      _heldAndLent.contains(r['passThroughKind']) ||
      _heldAndLent.contains(r['origin']) ||
      r['cardPaymentFor'] != null;
}

bool _isRefund(TimelineEvent e) =>
    e.raw['isActual'] == true &&
    e.raw['isIncome'] != true &&
    e.amount > 0 &&
    const {'unplanned-transaction', 'actual-refund'}.contains(e.raw['itemType']);

/// Spending already paid and spending still planned. Refunds come off the paid part.
({int paid, int planned}) splitPaidAndPlanned(Iterable<TimelineEvent> events) {
  var paid = 0, planned = 0;
  for (final e in events) {
    if (_movesMoney(e)) continue;
    if (_isRefund(e)) paid -= e.amount;
    if (e.amount >= 0) continue;
    if (e.raw['isActual'] == true || e.raw['isPaid'] == true) {
      paid -= e.amount;
    } else {
      planned -= e.amount;
    }
  }
  return (paid: paid < 0 ? 0 : paid, planned: planned);
}

final _investment = RegExp(
    r'invest|saving|\bsip\b|mutual fund|\bmf\b|fixed deposit|\bfd\b|recurring deposit|\brd\b|\bppf\b|\bnps\b|\belss\b|stock|equit|\bgold\b|retirement|pension|\bassets?\b',
    caseSensitive: false);

/// Money set aside rather than spent: investment categories and goals.
int investedAmount(Iterable<TimelineEvent> events) {
  var total = 0;
  for (final e in events) {
    if (_movesMoney(e) || e.amount >= 0) continue;
    final r = e.raw;
    if (r['origin'] == 'goal' || r['goalId'] != null || _investment.hasMatch('${r['category'] ?? ''} ${r['tag'] ?? ''}')) {
      total -= e.amount;
    }
  }
  return total;
}

/// Income less all money out. Investing counts as saving; [savingsRate] is null with no income.
({int net, int savedAndInvested, double? savingsRate}) getNetPosition(int income, int totalExpenses, {int invested = 0}) {
  final expenses = totalExpenses.abs();
  final net = income - expenses;
  final saved = net + invested.clamp(0, expenses);
  return (net: net, savedAndInvested: saved, savingsRate: income > 0 ? saved / income : null);
}
