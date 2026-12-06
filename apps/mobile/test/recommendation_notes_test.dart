import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/models/goal.dart';
import 'package:budget_mobile/models/recommendation.dart';
import 'package:budget_mobile/models/recommendation_notes.dart';
import 'package:budget_mobile/screens/goals_screen.dart';

void main() {
  test('no recommendation gives no notes', () {
    expect(recommendationNotes(null), isEmpty);
    expect(recommendationNotes({'recommendedDate': '2026-12-10'}), isEmpty);
  });

  test('safe date: skipped days, tight, salary, confidence, card', () {
    final notes = recommendationNotes({
      'recommendedDate': '2026-12-10',
      'status': 'tight',
      'skippedDays': [
        {'from': '2026-12-06', 'to': '2026-12-09', 'reason': 'pace'}
      ],
      'dependsOnSalary': true,
      'salaryExpectedDate': '2026-12-08',
      'confidence': 'low',
      'cardOption': {'cardName': 'Gold', 'billDueDate': '2027-01-05', 'interestFreeDays': 30},
    });
    expect(notes, [
      'Not earlier: your usual day-to-day spending would take you below your minimum.',
      'Tight: it fits, but with little spare.',
      'Needs your salary (expected Tue, 8 Dec) to arrive first.',
      'Low confidence: this date can still move.',
      'Or pay with Gold now: the bill is due Tue, 5 Jan (30 days interest-free).',
    ]);
  });

  test('no date: why, next month, saving plan, floor tip', () {
    final notes = recommendationNotes({
      'recommendedDate': null,
      'skippedDays': [
        {'from': '2026-12-06', 'to': '2026-12-31', 'reason': 'goal_reserve'}
      ],
      'nextCycle': {'recommendedDate': '2027-01-03'},
      'sinkingFund': {'perPeriod': 500000, 'targetDate': '2027-03-01'},
      'floorAdvice': {'suggestedFloor': 9000000, 'months': 3},
    });
    expect(notes.length, 4);
    expect(notes[0], 'Why not this month: money set aside for your other goals would be used.');
    expect(notes[1], 'Next month it fits from Sun, 3 Jan.');
    expect(notes[2], startsWith('Set aside '));
    expect(notes[2], endsWith(' a month to buy it by Mon, 1 Mar.'));
    expect(notes[3], contains('covers 3 months of fixed bills'));
  });

  test('models parse status and notes', () {
    final r = RecommendationResult.fromJson({
      'recommendedDate': '2026-12-10',
      'feasible': true,
      'status': 'safe',
      'confidence': 'high',
    });
    expect(r.status, 'safe');
    expect(r.notes, ['High confidence: based on your past months.']);

    final g = GoalRecommendation.fromJson({'feasible': true, 'recommendedDate': '2026-12-10', 'status': 'tight'});
    expect(g.status, 'tight');
    expect(g.notes, ['Tight: it fits, but with little spare.']);
  });

  test('goal caption says Tight for a tight date', () {
    final goal = Goal.fromJson({
      'id': 'g1',
      'name': 'Phone',
      'targetAmount': 100000,
      'status': 'logged',
      'priority': 0,
      'recommendation': {'feasible': true, 'recommendedDate': '2026-12-10', 'status': 'tight'},
    });
    expect(goalCaption(goal), 'Tight from Thu, 10 Dec');
  });
}
