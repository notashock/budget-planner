import 'package:flutter_test/flutter_test.dart';
import 'package:budget_mobile/engine/category_book.dart';

void main() {
  final now = DateTime(2026, 12, 11);
  const defaults = ['Food', 'Travel', 'Utilities', 'Health'];

  test('most-used categories rise to the top, the rest go under Other', () {
    final uses = [
      for (var i = 0; i < 3; i++) ('Gym', now),
      for (var i = 0; i < 2; i++) ('Rent', now),
      ('Food', now),
    ];
    final r = CategoryBook.rank(uses: uses, defaults: defaults, now: now);
    expect(r.top, ['Gym', 'Rent', 'Food', 'Travel']);
    expect(r.rest, ['Utilities', 'Health']);
  });

  test('names match without regard to case and get tidied', () {
    final r = CategoryBook.rank(uses: [('gym', now), ('GYM', now), ('Gym', now)], defaults: defaults, now: now);
    expect(r.top.first, 'Gym');
    expect([...r.top, ...r.rest].where((c) => c.toLowerCase() == 'gym').length, 1);
    expect(CategoryBook.resolve('  FOOD ', defaults), 'Food');
    expect(CategoryBook.resolve('pet care', defaults), 'Pet Care');
    expect(CategoryBook.tidy('iPhone case'), 'iPhone case');
  });

  test('old uses count less than recent ones', () {
    final old = now.subtract(const Duration(days: 180));
    final r = CategoryBook.rank(
      uses: [('Travel', old), ('Travel', old), ('Travel', old), ('Health', now)],
      defaults: defaults,
      now: now,
    );
    expect(r.top.indexOf('Health'), lessThan(r.top.indexOf('Travel')));
  });

  test('Other is never a learned category', () {
    final r = CategoryBook.rank(uses: [('Other', now), ('other', now)], defaults: defaults, now: now);
    expect([...r.top, ...r.rest], isNot(contains('Other')));
  });
}
