import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

import '../engine/category_model.dart';
import 'api_service.dart';

/// The signed-in user's category model (ADR 0095).
///
/// Built from their own labelled spends, which the server lists. The list is
/// kept on this phone so suggestions work offline, and forgotten on sign-out.
/// Every save teaches the model at once.
///
/// Mirrors apps/web/src/utils/categoryLearner.js.
abstract final class CategoryLearner {
  static const _key = 'bp.categoryEntries.v1';
  static const _fresh = Duration(minutes: 5);
  static List<CategoryEntry> _entries = [];
  static CategoryModel? _model;
  static DateTime? _loadedAt;
  static int _owner = 0; // raised on sign-out, so a late answer is never kept for the next user

  static CategoryModel? get model => _model;

  /// The labelled spends as category uses for CategoryBook.rank, or null when there are none.
  static List<(String, DateTime)>? get uses => _entries.isEmpty
      ? null
      : [
          for (final e in _entries)
            if (e.at != null) (e.category, e.at!),
        ];

  static void _build(List<dynamic> raw) {
    _entries = [
      for (final e in raw)
        if (e is Map && e['name'] is String && e['category'] is String)
          (name: e['name'] as String, category: e['category'] as String, at: DateTime.tryParse('${e['at']}')),
    ];
    _model = CategoryModel(_entries);
  }

  /// Reads the copy on this phone, then asks the server, at most every few minutes.
  static Future<void> refresh(ApiService api) async {
    final asked = _owner;
    final now = DateTime.now();
    if (_loadedAt != null && now.difference(_loadedAt!) < _fresh) return;
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString(_key);
      if (asked != _owner) return;
      if (_model == null && saved != null) _build(jsonDecode(saved) as List);
      final raw = await api.getCategoryEntries();
      if (asked != _owner) return;
      _build(raw);
      _loadedAt = now;
      await prefs.setString(_key, jsonEncode(raw));
      if (asked != _owner) await prefs.remove(_key);
    } catch (_) {
      // Suggestions are a convenience: the form works without them
    }
  }

  /// A spend was saved with this category: the next suggestion already knows it.
  static void teach(String name, String category) {
    final model = _model;
    if (model == null || name.trim().isEmpty || category.isEmpty) return;
    final entry = (name: name, category: category, at: DateTime.now());
    _entries.add(entry);
    model.learn(entry);
  }

  static Future<void> clear() async {
    _owner++;
    _entries = [];
    _model = null;
    _loadedAt = null;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_key);
    } catch (_) {
      // Storage unavailable: nothing was kept there either
    }
  }
}
