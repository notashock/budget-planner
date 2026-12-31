import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:budget_mobile/engine/category_book.dart';
import 'package:budget_mobile/engine/category_model.dart';
import 'package:budget_mobile/engine/category_suggest.dart';
import 'package:budget_mobile/services/api_service.dart';
import 'package:budget_mobile/services/category_learner.dart';

/// Answers with a fixed list of labelled spends, or fails as an unreachable server would.
class FakeApi extends Fake implements ApiService {
  FakeApi(this.entries, [this.incomes = const []]);
  List<dynamic>? entries, incomes;

  @override
  Future<Map<String, dynamic>> getCategoryEntries() async =>
      entries == null ? throw const SocketException('offline') : {'entries': entries, 'incomes': incomes};
}

void main() {
  final fixture = jsonDecode(File('../../packages/engine/test/fixtures/category_model.json').readAsStringSync()) as Map;
  final now = DateTime.parse(fixture['now'] as String);
  final entries = [
    for (final e in fixture['entries'] as List)
      (name: e['name'] as String, category: e['category'] as String, at: DateTime.parse('${e['at']}T00:00:00Z')),
  ];

  for (final (key, learned) in [('learned', entries), ('wordsOnly', <CategoryEntry>[])]) {
    test('gives the same answers as the web and server copy: $key', () {
      final model = CategoryModel(learned, now: now);
      final want = fixture[key] as Map;
      expect(model.needed, want['needed']);
      expect(model.checks, want['checks']);
      for (final a in want['answers'] as List) {
        final got = model.predict(a['name'] as String);
        expect(got?.category, a['category'], reason: '${a['name']}');
        if (got != null) {
          expect(got.confidence, closeTo(a['confidence'] as num, 1e-5), reason: '${a['name']}');
          expect(got.remembered ? 'remembered' : 'learned', a['from']);
        }
      }
    });
  }

  group('the user\'s model on this phone', () {
    setUp(() async {
      SharedPreferences.setMockInitialValues({});
      await CategoryLearner.clear();
    });
    tearDownAll(CategoryLearner.clear);

    final raw = [
      {'name': 'Turf booking', 'category': 'Hangout', 'at': '2026-06-01'},
    ];

    test('learns from the server\'s list and from each save', () async {
      await CategoryLearner.refresh(FakeApi(raw));
      expect(CategoryLearner.model!.predict('turf booking')?.category, 'Hangout');
      CategoryLearner.teach('Turf booking', 'Sports');
      expect(CategoryLearner.model!.predict('turf booking')?.category, 'Sports');
      expect(CategoryLearner.uses!.map((u) => u.$1), ['Hangout', 'Sports']);
    });

    test('works offline from the copy on the phone, and sign-out removes it', () async {
      SharedPreferences.setMockInitialValues({'bp.categoryEntries.v1': jsonEncode(raw)});
      await CategoryLearner.refresh(FakeApi(null));
      expect(CategoryLearner.model!.predict('turf booking')?.category, 'Hangout');
      await CategoryLearner.clear();
      expect(CategoryLearner.model, isNull);
      expect((await SharedPreferences.getInstance()).getString('bp.categoryEntries.v1'), isNull);
    });
  });

  test('learns income sources from their own words, never the salary', () async {
    SharedPreferences.setMockInitialValues({});
    await CategoryLearner.clear();
    addTearDown(CategoryLearner.clear);
    final at = DateTime.now().toIso8601String();
    await CategoryLearner.refresh(FakeApi([], [
      for (final name in ['Tuition for Anu', 'Tuition fees March']) {'name': name, 'category': 'Tuition', 'at': at},
      {'name': 'Pay', 'category': 'Salary', 'at': at},
    ]));
    expect(suggestIncomeSource('Tuition April', model: CategoryLearner.incomeModel), 'Tuition');
    expect(suggestIncomeSource('Client project', model: CategoryLearner.incomeModel), 'Freelance');
    expect(suggestIncomeSource('Pay', model: CategoryLearner.incomeModel), isNull);
    final sources = CategoryBook.rankSources(CategoryLearner.incomeUses!);
    expect([...sources.top, ...sources.rest], ['Tuition']);
    expect(CategoryBook.rankSources(const []).top, CategoryBook.startingSources);
    // Kept on the phone with the spends, and forgotten with them
    await CategoryLearner.clear();
    expect(CategoryLearner.incomeUses, isNull);
    expect((await SharedPreferences.getInstance()).getKeys(), isEmpty);
  });
}
