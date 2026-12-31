import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Remembered entry defaults on this device: the last account used for each
/// kind of entry and the category last used for a description. A convenience
/// only: if storage fails, the entry sheet behaves as before.
///
/// Mirrors apps/web/src/utils/entryMemory.js.
class EntryMemory {
  static const _key = 'bp.entryMemory.v1';
  static const _maxDescriptions = 200;
  static EntryMemory? _cache;

  final Map<String, dynamic> _data;
  EntryMemory._(this._data);

  static Future<EntryMemory> load() async {
    if (_cache != null) return _cache!;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_key);
      _cache = EntryMemory._(raw == null ? {} : Map<String, dynamic>.from(jsonDecode(raw) as Map));
    } catch (_) {
      _cache = EntryMemory._({});
    }
    return _cache!;
  }

  /// Forgets everything remembered (on sign-out): account ids and the
  /// descriptions typed belong to the user who typed them.
  static Future<void> clear() async {
    _cache = EntryMemory._({});
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_key);
    } catch (_) {
      // Storage unavailable: nothing was remembered there either
    }
  }

  @visibleForTesting
  static void resetForTest([Map<String, dynamic>? data]) {
    _cache = data == null ? null : EntryMemory._(data);
  }

  static String descriptionKey(String description) =>
      description.toLowerCase().replaceAll(RegExp(r'\s+'), ' ').trim();

  /// Last account for a mode ('transaction', 'income', 'item', 'transfer'): {accountType, accountId}.
  Map<String, String>? accountFor(String mode) {
    final accounts = _data['accounts'];
    if (accounts is! Map || accounts[mode] is! Map) return null;
    final entry = Map<String, dynamic>.from(accounts[mode] as Map);
    final id = entry['accountId']?.toString();
    if (id == null || id.isEmpty) return null;
    return {'accountType': entry['accountType']?.toString() ?? 'bank', 'accountId': id};
  }

  Future<void> rememberAccount(String mode, String accountType, String? accountId) async {
    if (accountId == null || accountId.isEmpty) return;
    final accounts = Map<String, dynamic>.from((_data['accounts'] as Map?) ?? {});
    accounts[mode] = {'accountType': accountType, 'accountId': accountId};
    _data['accounts'] = accounts;
    await _save();
  }

  String? categoryFor(String description) {
    final key = descriptionKey(description);
    final categories = _data['categories'];
    if (key.isEmpty || categories is! Map) return null;
    return categories[key]?.toString();
  }

  Future<void> rememberCategory(String description, String category) async {
    final key = descriptionKey(description);
    if (key.isEmpty || category.isEmpty) return;
    final categories = Map<String, dynamic>.from((_data['categories'] as Map?) ?? {});
    categories.remove(key);
    categories[key] = category;
    while (categories.length > _maxDescriptions) {
      categories.remove(categories.keys.first);
    }
    _data['categories'] = categories;
    await _save();
  }

  /// Category uses kept on this device (a new category shows at once).
  List<(String, DateTime)> categoryUses() => _uses('categoryUses');

  /// The same for income sources.
  List<(String, DateTime)> sourceUses() => _uses('sourceUses');

  List<(String, DateTime)> _uses(String field) {
    final list = _data[field];
    if (list is! List) return const [];
    return [
      for (final e in list)
        if (e is Map && e['name'] is String && DateTime.tryParse('${e['at']}') != null)
          (e['name'] as String, DateTime.parse('${e['at']}')),
    ];
  }

  Future<void> rememberSourceUse(String name) => rememberCategoryUse(name, field: 'sourceUses');

  Future<void> rememberCategoryUse(String name, {DateTime? at, String field = 'categoryUses'}) async {
    final key = name.trim().toLowerCase();
    if (key.isEmpty || key == 'other') return;
    final list = List<dynamic>.from((_data[field] as List?) ?? const []);
    list.add({'name': name.trim(), 'at': (at ?? DateTime.now()).toIso8601String()});
    _data[field] = list.length > 300 ? list.sublist(list.length - 300) : list;
    await _save();
  }

  /// Most-used value of a tap-to-cycle control, or [fallback].
  String favouriteChoice(String control, List<String> options, String fallback) {
    final counts = (_data['choices'] as Map?)?[control];
    if (counts is! Map) return fallback;
    var best = fallback;
    var bestN = 0;
    for (final v in options) {
      final n = (counts[v] as num?)?.toInt() ?? 0;
      if (n > bestN) {
        best = v;
        bestN = n;
      }
    }
    return best;
  }

  Future<void> rememberChoice(String control, String value) async {
    final choices = Map<String, dynamic>.from((_data['choices'] as Map?) ?? {});
    final counts = Map<String, dynamic>.from((choices[control] as Map?) ?? {});
    counts[value] = ((counts[value] as num?)?.toInt() ?? 0) + 1;
    choices[control] = counts;
    _data['choices'] = choices;
    await _save();
  }

  Future<void> _save() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_key, jsonEncode(_data));
    } catch (_) {
      // Storage unavailable: nothing to remember
    }
  }
}
