import '../engine/currency.dart';

/// Short notes for the recommender's extra fields (ADRs 0072-0077), read from the
/// server's raw JSON. Mirrors apps/web/src/utils/recommendationNotes.js.

const _skipReason = {
  'floor': 'scheduled bills would take you below your minimum',
  'pace': 'your usual day-to-day spending would take you below your minimum',
  'goal_reserve': 'money set aside for your other goals would be used',
  'day_balance': 'the balance that day is too low',
  'account_min': 'the paying account would drop below its minimum',
  'headroom': 'waiting keeps much more spare',
};

const _confidence = {
  'high': 'High confidence: based on your past months.',
  'medium': 'Medium confidence: little spending history yet.',
  'low': 'Low confidence: this date can still move.',
};

Map<String, dynamic>? _map(Object? v) => v is Map ? Map<String, dynamic>.from(v) : null;
int _int(Object? v) => (num.tryParse('$v') ?? 0).round();
String _date(Object? v) => formatDisplayDate(v?.toString());

List<String> recommendationNotes(Object? source) {
  final rec = _map(source);
  if (rec == null) return const [];
  final notes = <String>[];
  final hasDate = rec['recommendedDate'] != null;

  final skipped = rec['skippedDays'];
  final first = skipped is List && skipped.isNotEmpty ? _map(skipped.first) : null;
  final reason = _skipReason[first?['reason']];
  if (reason != null) notes.add('${hasDate ? 'Not earlier' : 'Why not this month'}: $reason.');

  if (hasDate) {
    if (rec['status'] == 'tight') notes.add('Tight: it fits, but with little spare.');
    if (rec['dependsOnSalary'] == true) {
      final expected = rec['salaryExpectedDate'];
      notes.add('Needs your salary${expected != null ? ' (expected ${_date(expected)})' : ''} to arrive first.');
    }
    final c = _confidence[rec['confidence']];
    if (c != null) notes.add(c);
  } else {
    final next = _map(rec['nextCycle']);
    if (next?['recommendedDate'] != null) notes.add('Next month it fits from ${_date(next!['recommendedDate'])}.');
  }

  final card = _map(rec['cardOption']);
  if (card != null) {
    notes.add('Or pay with ${card['cardName']} now: the bill is due ${_date(card['billDueDate'])} '
        '(${_int(card['interestFreeDays'])} days interest-free).');
  }

  final fund = _map(rec['sinkingFund']);
  if (fund != null && !hasDate && _int(fund['perPeriod']) > 0) {
    notes.add('Set aside ${formatCurrency(_int(fund['perPeriod']))} a month to buy it by ${_date(fund['targetDate'])}.');
  }

  final floor = _map(rec['floorAdvice']);
  if (floor != null) {
    notes.add('Tip: a minimum of ${formatCurrency(_int(floor['suggestedFloor']))} covers ${_int(floor['months'])} months of fixed bills.');
  }
  return notes;
}
