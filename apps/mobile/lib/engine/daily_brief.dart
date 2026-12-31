import '../models/salary_window.dart' show isAwaitingSalary, salaryReminder, spendUntil;
import '../models/simulation.dart';
import 'currency.dart';
import 'plan_insights.dart';

/// Notifications the phone sets from the plan it last loaded: a morning
/// summary (safe to spend today + bills coming up) and a reminder the evening
/// before a bill is due. Pure, so it can be tested without the plugin.
///
/// They are set again on every load, so the numbers are as fresh as the last
/// sync. Days after the first assume today's safe-to-spend pace holds, which
/// is what the pace means: spend about that much a day and it stays the same.

enum BriefKind { morning, bill, salary }

class ScheduledBrief {
  const ScheduledBrief({required this.id, required this.kind, required this.at, required this.title, required this.body});
  final int id;
  final BriefKind kind;
  final DateTime at; // local time
  final String title;
  final String body;

  @override
  String toString() => '$kind ${at.toIso8601String()} | $title | $body';
}

class BriefSettings {
  const BriefSettings({this.morningOn = true, this.billsOn = true, this.salaryOn = true, this.morningMinutes = 8 * 60, this.billMinutes = 19 * 60});
  final bool morningOn;
  final bool billsOn;
  final bool salaryOn;

  /// Minutes after midnight: when the morning summary shows.
  final int morningMinutes;

  /// Minutes after midnight: when the evening-before bill reminder shows.
  final int billMinutes;
}

/// Ids the app owns: morning summaries 7100+, bill reminders 7200+, salary reminders 7300+.
const int kMorningIdBase = 7100;
const int kBillIdBase = 7200;
const int kSalaryIdBase = 7300;

/// Salary reminders, in days from the predicted payday.
const List<int> kSalaryBriefDays = [-2, 0, 2];
const int kBriefDays = 7;

String _iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

DateTime _at(DateTime day, int minutes) => DateTime(day.year, day.month, day.day, minutes ~/ 60, minutes % 60);

String _billLine(UpcomingItem i, String symbol) => '${i.event.name} ${formatCurrencyWhole(i.outflow, symbol: symbol)}';

/// What to schedule for the next [kBriefDays] days, from [now] (local time).
///
/// [periodEnd] (yyyy-mm-dd) is the last day the loaded plan covers: nothing is
/// set after it, since the next cycle's bills and pace aren't loaded yet.
/// [showSafeSpend] is false for irregular income, where there is no pace.
/// [month] is the loaded month as the server sent it: a salary cycle's pace holds up to its next payday.
List<ScheduledBrief> planBriefs({
  required SimulationResult sim,
  required DateTime now,
  required String periodEnd,
  required String currencySymbol,
  BriefSettings settings = const BriefSettings(),
  bool showSafeSpend = true,
  Map<String, dynamic> month = const {},
}) {
  final isWaiting = isAwaitingSalary(month);
  final lastSpendDay = spendUntil(month);
  final out = <ScheduledBrief>[];
  final rate = sim.safeVelocity.safeDailyAmount;
  final today = DateTime(now.year, now.month, now.day);

  for (var i = 0; i < kBriefDays; i++) {
    final day = DateTime(today.year, today.month, today.day + i);
    final date = _iso(day);
    if (date.compareTo(periodEnd) > 0) break;

    // Bills due on this day and the two after it, plus anything still unpaid from before.
    final upcoming = getUpcomingOutflows(sim.allEvents, date, windowDays: 3);

    if (settings.morningOn) {
      final at = _at(day, settings.morningMinutes);
      if (at.isAfter(now)) {
        out.add(ScheduledBrief(
          id: kMorningIdBase + i,
          kind: BriefKind.morning,
          at: at,
          title: _morningTitle(
            // From the payday on, or once it has passed, nobody knows the amount of a day ahead
            showSafeSpend && (isWaiting ? i == 0 : lastSpendDay == null || date.compareTo(lastSpendDay) <= 0),
            rate,
            currencySymbol,
            upcoming.items,
            isWaiting: isWaiting,
          ),
          body: _morningBody(upcoming, date, currencySymbol),
        ));
      }
    }

    if (settings.billsOn) {
      // The evening before: what falls due tomorrow.
      final tomorrow = _iso(DateTime(day.year, day.month, day.day + 1));
      if (tomorrow.compareTo(periodEnd) <= 0) {
        final due = getUpcomingOutflows(sim.allEvents, tomorrow, windowDays: 1)
            .items
            .where((b) => !b.isOverdue && b.dueDate == tomorrow)
            .toList();
        final at = _at(day, settings.billMinutes);
        if (due.isNotEmpty && at.isAfter(now)) {
          final total = due.fold<int>(0, (s, b) => s + b.outflow);
          out.add(ScheduledBrief(
            id: kBillIdBase + i,
            kind: BriefKind.bill,
            at: at,
            title: due.length == 1
                ? 'Due tomorrow: ${due.first.event.name}'
                : '${due.length} bills due tomorrow · ${formatCurrencyWhole(total, symbol: currencySymbol)}',
            body: due.length == 1
                ? '${formatCurrencyWhole(due.first.outflow, symbol: currencySymbol)} is due tomorrow.'
                : due.map((b) => _billLine(b, currencySymbol)).join(' · '),
          ));
        }
      }
    }
  }
  return out;
}

/// The salary reminders around [expectedDate]: before it, on it, and after it if the salary is
/// still not logged (logging it loads a new plan, which sets these again for the next payday).
List<ScheduledBrief> salaryBriefs({
  required String? expectedDate,
  required DateTime now,
  required int amount,
  required String currencySymbol,
  BriefSettings settings = const BriefSettings(),
}) {
  if (expectedDate == null || !settings.salaryOn) return const [];
  final payday = DateTime.parse(expectedDate);
  final out = <ScheduledBrief>[];
  for (final (i, offset) in kSalaryBriefDays.indexed) {
    final day = DateTime(payday.year, payday.month, payday.day + offset);
    final at = _at(day, settings.morningMinutes);
    final reminder = salaryReminder(expectedDate, _iso(day));
    if (reminder == null || !at.isAfter(now)) continue;
    out.add(ScheduledBrief(
      id: kSalaryIdBase + i,
      kind: BriefKind.salary,
      at: at,
      title: reminder.title,
      body: [
        if (amount > 0) formatCurrencyWhole(amount, symbol: currencySymbol),
        formatDisplayDate(expectedDate),
      ].join(' · '),
    ));
  }
  return out;
}

String _morningTitle(bool showSafeSpend, int rate, String symbol, List<UpcomingItem> items, {bool isWaiting = false}) {
  if (!showSafeSpend) return items.isEmpty ? 'No bills due in the next 3 days' : 'Bills coming up';
  if (rate <= 0) return isWaiting ? 'Nothing left to spend' : 'Nothing safe to spend today';
  // Whole units (paise dropped), as the Plan screen shows it.
  return '${formatCurrencyWhole(rate ~/ 100 * 100, symbol: symbol)} ${isWaiting ? 'left to spend' : 'safe to spend today'}';
}

String _morningBody(({List<UpcomingItem> items, int total, int overdueCount, int? daysToSalary}) r, String date, String symbol) {
  if (r.items.isEmpty) return 'No bills due in the next 3 days.';
  final tomorrow = _iso(DateTime.parse(date).add(const Duration(days: 1)));
  String when(UpcomingItem i) {
    if (i.isOverdue) return 'Overdue';
    if (i.dueDate == date) return 'Today';
    if (i.dueDate == tomorrow) return 'Tomorrow';
    final d = DateTime.parse(i.dueDate);
    const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return wd[d.weekday - 1];
  }

  const shown = 3;
  final lines = [for (final i in r.items.take(shown)) '${when(i)}: ${_billLine(i, symbol)}'];
  final more = r.items.length - shown;
  if (more > 0) lines.add('+$more more');
  return lines.join(' · ');
}
