import 'package:budget_mobile/engine/daily_brief.dart';
import 'package:budget_mobile/models/simulation.dart';
import 'package:budget_mobile/providers/notification_provider.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, dynamic> bill(String date, String name, int amount, [Map<String, dynamic> extra = const {}]) =>
    {'date': date, 'amount': -amount, 'name': name, 'status': 'planned', ...extra};

SimulationResult sim(List<Map<String, dynamic>> events, {int rate = 125000}) => SimulationResult.fromJson({
      'allEvents': events,
      'safeVelocity': {'safeDailyAmount': rate, 'remainingDays': 14},
    });

void main() {
  // Wednesday 16 Dec 2026, 06:30 local
  final now = DateTime(2026, 12, 16, 6, 30);
  final events = [
    bill('2026-12-16', 'Rent', 1500000),
    bill('2026-12-17', 'Netflix', 64900),
    bill('2026-12-17', 'Gym', 150000),
    bill('2026-12-20', 'Insurance', 300000),
    bill('2026-12-16', 'Paid already', 999900, {'isPaid': true}),
    {'date': '2026-12-31', 'amount': 9000000, 'name': 'Salary', 'isSalary': true},
  ];

  test('no pace is promised from the next payday on, or past it', () {
    List<String> titles(Map<String, dynamic> month) => [
          for (final b in planBriefs(sim: sim([]), now: DateTime(2026, 12, 28, 7), periodEnd: '2026-12-31', currencySymbol: '₹', month: month))
            if (b.kind == BriefKind.morning) b.title,
        ];
    final cycle = titles({'spendUntil': '2026-12-29'});
    expect(cycle.take(2), everyElement(endsWith('safe to spend today')));
    expect(cycle.skip(2), everyElement('No bills due in the next 3 days'));
    final waiting = titles({'isWaiting': true});
    expect(waiting.first, endsWith('left to spend'));
    expect(waiting.skip(1), everyElement('No bills due in the next 3 days'));
  });

  test('morning summary: safe to spend (whole rupees) and the next 3 days of bills', () {
    final briefs = planBriefs(sim: sim(events), now: now, periodEnd: '2026-12-31', currencySymbol: '₹');
    final first = briefs.firstWhere((b) => b.kind == BriefKind.morning);
    expect(first.id, kMorningIdBase);
    expect(first.at, DateTime(2026, 12, 16, 8));
    expect(first.title, '₹1,250 safe to spend today');
    expect(first.body, startsWith('Today: Rent ₹15,000 · Tomorrow: Gym ₹1,500 · Tomorrow: Netflix ₹649'));
    expect(first.body, isNot(contains('Paid already')));
    expect(briefs.where((b) => b.kind == BriefKind.morning), hasLength(kBriefDays));
  });

  test('bill reminder the evening before, grouped per day', () {
    final briefs = planBriefs(sim: sim(events), now: now, periodEnd: '2026-12-31', currencySymbol: '₹');
    final bills = briefs.where((b) => b.kind == BriefKind.bill).toList();
    expect(bills.map((b) => b.at), [DateTime(2026, 12, 16, 19), DateTime(2026, 12, 19, 19)]);
    expect(bills.first.title, '2 bills due tomorrow · ₹2,149');
    expect(bills.last.title, 'Due tomorrow: Insurance');
    expect(bills.last.body, '₹3,000 is due tomorrow.');
  });

  test('nothing in the past, nothing after the cycle ends', () {
    final late = DateTime(2026, 12, 16, 20);
    final briefs = planBriefs(sim: sim(events), now: late, periodEnd: '2026-12-18', currencySymbol: '₹');
    expect(briefs.every((b) => b.at.isAfter(late)), isTrue);
    expect(briefs.where((b) => b.kind == BriefKind.morning).map((b) => b.at.day), [17, 18]);
  });

  test('switches off, no pace, nothing safe', () {
    expect(
      planBriefs(
        sim: sim(events),
        now: now,
        periodEnd: '2026-12-31',
        currencySymbol: '₹',
        settings: const BriefSettings(morningOn: false, billsOn: false),
      ),
      isEmpty,
    );
    final noPace = planBriefs(sim: sim(events), now: now, periodEnd: '2026-12-31', currencySymbol: '₹', showSafeSpend: false);
    expect(noPace.first.title, 'Bills coming up');
    final broke = planBriefs(sim: sim([], rate: 0), now: now, periodEnd: '2026-12-31', currencySymbol: '₹');
    expect(broke.first.title, 'Nothing safe to spend today');
    expect(broke.first.body, 'No bills due in the next 3 days.');
  });

  test('currentPeriod reads the cycle dates, or the calendar month', () {
    expect(currentPeriod({'startDate': '2026-11-25T00:00:00.000Z', 'endDate': '2026-12-24'}, 2026, 12),
        (start: '2026-11-25', end: '2026-12-24'));
    expect(currentPeriod({}, 2026, 2), (start: '2026-02-01', end: '2026-02-28'));
  });
}
