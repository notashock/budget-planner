import 'transaction.dart';

/// Spends and their refunds, for showing each spend at its net amount with its
/// refunds under it (engine linkRefunds, packages/engine/src/refunds.js).
class RefundLinks {
  RefundLinks(Iterable<Transaction> all) {
    for (final t in all) {
      _own[t.id] = t;
      if (isLinked(t) && t.isSuccessful) (_bySpend[t.refundTargetTransactionId!] ??= []).add(t);
    }
  }

  final Map<String, Transaction> _own = {};
  final Map<String, List<Transaction>> _bySpend = {};

  /// A refund that names the spend it gives money back for.
  static bool isLinked(Transaction t) => t.kind == TxKind.refund && t.refundTargetTransactionId != null;

  /// Oldest first. One sent with its spend and also in the list is taken from
  /// the list, so a change still waiting on this phone already counts.
  List<Transaction> refundsOf(Transaction spend) {
    if (spend.kind != TxKind.expense) return const [];
    return [
      ...spend.refunds.where((r) => !_own.containsKey(r.id)),
      ...?_bySpend[spend.id],
    ]..sort((a, b) => a.date.compareTo(b.date));
  }

  /// What the entry came to in the end, signed as [Transaction.amount] is.
  int netAmount(Transaction t) {
    final refunds = refundsOf(t);
    if (refunds.isEmpty) return t.amount;
    final net = refunds.fold(t.amount, (left, r) => left - r.amount.abs());
    return net < 0 ? 0 : net;
  }

  Transaction? find(String? id) => _own[id];

  /// The spend a refund is for, when it is in the list.
  Transaction? spendOf(Transaction refund) => isLinked(refund) ? _own[refund.refundTargetTransactionId] : null;

  /// [list] with every refund right under its spend, which it names as `of`. A
  /// refund whose spend is not in the list keeps its own place.
  List<({Transaction tx, Transaction? of})> nest(List<Transaction> list) {
    final ids = {for (final t in list) t.id};
    return [
      for (final t in list)
        if (!isLinked(t) || !ids.contains(t.refundTargetTransactionId)) ...[
          (tx: t, of: null),
          for (final r in refundsOf(t)) (tx: r, of: t),
        ],
    ];
  }
}
