import '../engine/currency.dart' show formatDisplayDate;
import 'json_read.dart';
import 'transaction.dart';

/// When the next salary can be logged: payday ± 5 days after the last salary
/// (GET /api/v1/periods/salary-window). The server enforces the same window.
class SalaryWindow {
  final String lastCreditedDate;
  final String expectedDate;
  final String opensOn;
  final String closesOn;

  /// 'before', 'open' or 'late' (after the window: logging it needs confirming).
  final String state;
  final String today;

  /// Minor units.
  final int amount;
  final String? accountId;

  /// What logging it now sets the minimum balance to (ADR 0084); null when it can't be logged.
  final int? minimumBalance;

  /// The open period the salary is credited to.
  final int? year;
  final int? month;

  const SalaryWindow({
    required this.lastCreditedDate,
    required this.expectedDate,
    required this.opensOn,
    required this.closesOn,
    required this.state,
    required this.today,
    this.amount = 0,
    this.accountId,
    this.minimumBalance,
    this.year,
    this.month,
  });

  factory SalaryWindow.fromJson(Object? source) {
    final r = JsonReader('SalaryWindow', source);
    final period = r.json['period'] is Map ? r.json['period'] as Map : const {};
    return SalaryWindow(
      lastCreditedDate: r.date('lastCreditedDate'),
      expectedDate: r.date('expectedDate'),
      opensOn: r.date('opensOn'),
      closesOn: r.date('closesOn'),
      state: r.optString('state') ?? 'open',
      today: r.date('today'),
      amount: r.optMoney('amount') ?? 0,
      accountId: r.optString('accountId'),
      minimumBalance: r.optMoney('minimumBalance'),
      year: num.tryParse('${period['year']}')?.toInt(),
      month: num.tryParse('${period['month']}')?.toInt(),
    );
  }

  bool get canLog => state != 'before';

  /// The salary just logged stays editable for 5 days after it landed.
  bool get canEditLast {
    final last = DateTime.tryParse(lastCreditedDate);
    final now = DateTime.tryParse(today);
    return last != null && now != null && !now.isAfter(last.add(const Duration(days: 5)));
  }
  bool get isLate => state == 'late';

  String _d(String iso) => formatDisplayDate(iso, includeWeekday: false);

  /// One line for the Salary choice.
  String get message => switch (state) {
        'before' => 'Next salary can be logged from ${_d(opensOn)}',
        'late' => 'Your salary was due by ${_d(closesOn)}. Logging it now marks it late.',
        _ => 'Expected ${_d(expectedDate)} · can be logged ${_d(opensOn)} – ${_d(closesOn)}',
      };

  /// Whether [date] is one the server takes: from the window's opening (and after
  /// the last salary) up to today.
  bool allows(String date) =>
      date.compareTo(opensOn) >= 0 && date.compareTo(lastCreditedDate) > 0 && date.compareTo(today) <= 0;
}

/// The reminder starts this many days before the payday, and stays until the salary is logged.
const int kSalaryReminderDays = 3;

int _daysBetween(String from, String to) {
  DateTime day(String iso) => DateTime.utc(int.parse(iso.substring(0, 4)), int.parse(iso.substring(5, 7)), int.parse(iso.substring(8, 10)));
  return day(to).difference(day(from)).inDays;
}

/// The predicted payday in a month's `nextSalary` (the server sends it for the cycle in force), or null.
String? expectedSalaryDate(Map<String, dynamic> month) {
  final next = month['nextSalary'];
  final date = next is Map ? next['expectedDate'] : null;
  return date is String && date.length == 10 ? date : null;
}

/// Web's getSalaryReminder: what to say on [today], or null when it is too early.
({String title, bool isLate})? salaryReminder(String? expectedDate, String today) {
  if (expectedDate == null) return null;
  final days = _daysBetween(today, expectedDate);
  if (days > kSalaryReminderDays) return null;
  if (days < 0) return (title: 'Salary not logged yet', isLate: true);
  final when = days == 0 ? 'today' : (days == 1 ? 'tomorrow' : 'in $days days');
  return (title: 'Salary expected $when', isLate: false);
}

/// The salary has not been logged by its predicted date: how long the money left has to last is not known.
bool isAwaitingSalary(Map<String, dynamic> month) => month['isWaiting'] == true;

/// The last day a salary cycle's money has to last, or null for a month that ends on its own date.
String? spendUntil(Map<String, dynamic> month) => month['spendUntil'] is String ? month['spendUntil'] as String : null;

/// A salary cycle: it ends with the next salary, not with a month.
bool endsWithSalary(Map<String, dynamic> month) => isAwaitingSalary(month) || spendUntil(month) != null;

/// Web's getSpendCaption: what the amount at the top of Plan is.
({String label, String? note}) spendCaption(Map<String, dynamic> month, String today, int daysLeft) {
  if (!isAwaitingSalary(month)) {
    return (label: 'safe to spend today', note: '$daysLeft ${daysLeft == 1 ? 'day' : 'days'} left');
  }
  final expected = expectedSalaryDate(month);
  final late = expected == null ? -1 : _daysBetween(expected, today);
  return (
    label: 'left to spend',
    note: late < 0 ? null : (late == 0 ? 'salary due today' : 'salary $late ${late == 1 ? 'day' : 'days'} late'),
  );
}

/// What the next cycle gets from this one's plans (the server's carry rules):
/// unpaid one-time and Fixed plans move in, unpaid Variable monthly ones drop, monthly ones repeat.
({List<String> moved, List<String> dropped, List<String> repeated}) carryPreview(List<Transaction> txs) {
  final moved = <String>[], dropped = <String>[], repeated = <String>{};
  for (final t in txs) {
    if (t.origin == TxOrigin.salary) continue;
    final name = t.name.isEmpty ? t.category : t.name;
    if (t.isPlanned) (t.isFixed || t.recurrence == null ? moved : dropped).add(name);
    if (t.recurrence != null) repeated.add(name);
  }
  return (moved: moved, dropped: dropped, repeated: repeated.toList());
}
