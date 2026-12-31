import 'category_model.dart';

final _wordsOnly = CategoryModel(const []);
final _incomeWordsOnly = CategoryModel(const [], words: incomeWords);

/// Category suggested for a spend or planned bill from its description, by the
/// user's own [model] (ADR 0095). Before that has loaded: what the user picked
/// last time for the same description, otherwise the built-in words. Returns
/// null when unsure.
///
/// Mirrors apps/web/src/utils/categorySuggest.js.
String? suggestCategory(
  String description, {
  CategoryModel? model,
  String? Function(String description)? remembered,
}) =>
    model != null
        ? model.predict(description)?.category
        : remembered?.call(description) ?? _wordsOnly.predict(description)?.category;

/// The income source suggested for a description, the same way; null when unsure.
String? suggestIncomeSource(String description, {CategoryModel? model}) => (model ?? _incomeWordsOnly).predict(description)?.category;
