import 'category_model.dart';

final _wordsOnly = CategoryModel(const []);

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
