import 'dart:math' as math;

/// Built-in spending categories, in their usual order ('Other' is always offered too).
const defaultSpendCategories = ['Food', 'Travel', 'Shopping', 'Utilities', 'Entertainment', 'Health'];

/// Words that say what a spend was for, before the user has logged anything.
const Map<String, String> categoryWords = {
  'Food':
      'grocery groceries swiggy zomato restaurant cafe coffee tea chai lunch dinner breakfast snack snacks milk vegetable vegetables fruit fruits bakery food pizza burger dominos mcdonald kfc blinkit zepto bigbasket instamart dmart meal water biryani dosa idli tiffin canteen dhaba juice lassi cake icecream sweets chicken',
  'Travel':
      'uber ola rapido metro bus train irctc flight cab taxi auto fuel petrol diesel parking toll fastag travel trip airport indigo railway redbus apsrtc tsrtc ksrtc platform',
  'Shopping':
      'amazon flipkart meesho myntra ajio shopping clothes shirt shoes soap detergent earphones charger cable battery electronics furniture stationery',
  'Utilities':
      'electricity power gas internet broadband wifi recharge mobile phone dth rent maintenance airtel jio bsnl vodafone bill subscription netflix spotify youtube charges fee tax',
  'Entertainment':
      'movie movies cinema cinemas pvr inox bookmyshow district concert game games show',
  'Health':
      'doctor hospital pharmacy medicine medicines medical clinic apollo dental dentist lab checkup gym health chemist physio insurance haircut salon',
};

/// The same for where income came from. Salary is left out: it is logged from its own schedule.
const Map<String, String> incomeWords = {
  'Freelance': 'freelance freelancing client project invoice gig consulting',
  'Bonus': 'bonus incentive joining performance',
  'Interest': 'interest fd deposit',
  'Dividend': 'dividend dividends',
  'Cashback': 'cashback reward rewards',
  'Gift': 'gift gifted birthday wedding pocket',
  'Rent': 'rent tenant',
  'Sale': 'sold sale olx resale',
};

const _halfLifeDays = 120.0;
const _seedWeight = 0.5;
const _gramWeight = 0.2;
const _smoothing = 0.05;
const _wantedAccuracy = 0.65;
const _startConfidence = 0.5;
const _confidenceSteps = [0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
const _minChecks = 10;
const _noLesson = {'', 'other', 'general', 'refund', 'transfer', 'held & lent', 'income', 'salary'};

final _spaces = RegExp(r'\s+');
final _notWord = RegExp(r'[^\p{L}\p{M}\p{N}]+', unicode: true);
final _number = RegExp(r'^\d+$');

String _keyOf(String? text) => (text ?? '').toLowerCase().replaceAll(_spaces, ' ').trim();

/// One spend the user has labelled.
typedef CategoryEntry = ({String name, String category, DateTime? at});

class _Counts {
  _Counts(this.name);
  final String name;
  double entries = 0;
  double total = 0;
  final Map<String, double> pieces = {};
}

/// Learns one person's own categories from what they log: a naive Bayes text
/// classifier over words and their 3-letter pieces. The same description as
/// before gets the category it was given last; a new one gets the category the
/// counts explain best, when that is clear enough for this person. See the
/// engine's copy for the reasoning.
///
/// Mirrors packages/engine/src/categoryModel.js: both are checked against
/// packages/engine/test/fixtures/category_model.json.
class CategoryModel {
  /// Built from [entries], oldest first, starting from [words].
  CategoryModel(Iterable<CategoryEntry> entries, {DateTime? now, Map<String, String> words = categoryWords}) : _now = now ?? DateTime.now() {
    words.forEach((category, words) {
      for (final word in words.split(' ')) {
        _count(category, word, _seedWeight);
      }
    });
    entries.forEach(learn);
  }

  final DateTime _now;
  final Map<String, _Counts> _categories = {};
  final Set<String> _vocabulary = {};
  final Map<String, String> _remembered = {};
  final List<({double confidence, bool right})> _checks = [];

  /// How sure a guess must be before it is suggested.
  double needed = _startConfidence;

  int get checks => _checks.length;

  static List<(String, double)> _piecesOf(String text) {
    final out = <(String, double)>[];
    for (final word in _keyOf(text).split(_notWord)) {
      if (word.length < 2 || _number.hasMatch(word)) continue;
      out.add((word, 1));
      final padded = '_${word}_';
      for (var i = 0; i + 3 <= padded.length; i++) {
        out.add(('#${padded.substring(i, i + 3)}', _gramWeight));
      }
    }
    return out;
  }

  String _count(String category, String text, double weight) {
    final c = _categories.putIfAbsent(_keyOf(category), () => _Counts(category));
    c.entries += weight;
    for (final (piece, w) in _piecesOf(text)) {
      c.pieces[piece] = (c.pieces[piece] ?? 0) + w * weight;
      c.total += w * weight;
      _vocabulary.add(piece);
    }
    return c.name;
  }

  ({String category, double confidence})? _classify(String text) {
    final pieces = _piecesOf(text).where((p) => _vocabulary.contains(p.$1)).toList();
    if (pieces.isEmpty) return null;
    final size = _vocabulary.length;
    final entries = _categories.values.fold(0.0, (n, c) => n + c.entries);
    // Long descriptions repeat themselves: scale the evidence so confidence stays honest
    final scale = math.min(1.0, 3 / pieces.fold(0.0, (n, p) => n + p.$2));
    final scores = <(String, double)>[];
    for (final c in _categories.values) {
      var score = math.log((c.entries + 1) / (entries + _categories.length));
      for (final (p, w) in pieces) {
        score += scale * w * math.log(((c.pieces[p] ?? 0) + _smoothing) / (c.total + _smoothing * size));
      }
      scores.add((c.name, score));
    }
    final top = scores.reduce((a, b) => b.$2 > a.$2 ? b : a);
    final sum = scores.fold(0.0, (n, s) => n + math.exp(s.$2 - top.$2));
    return (category: top.$1, confidence: 1 / sum);
  }

  double _confidenceNeeded() {
    if (_checks.length < _minChecks) return _startConfidence;
    for (final step in _confidenceSteps) {
      final shown = _checks.where((c) => c.confidence >= step).toList();
      if (shown.length < _minChecks / 2) break;
      if (shown.where((c) => c.right).length / shown.length >= _wantedAccuracy) return step;
    }
    return _confidenceSteps.last;
  }

  /// Learns one entry; first guesses it, to know how far its guesses can be trusted.
  void learn(CategoryEntry entry) {
    final key = _keyOf(entry.name);
    if (key.isEmpty || _noLesson.contains(_keyOf(entry.category))) return;
    if (!_remembered.containsKey(key)) {
      final guess = _classify(entry.name);
      if (guess != null) {
        _checks.add((confidence: guess.confidence, right: _keyOf(guess.category) == _keyOf(entry.category)));
      }
      if (_checks.length > 100) _checks.removeAt(0);
      needed = _confidenceNeeded();
    }
    final at = entry.at;
    final ageDays = at == null ? 0.0 : math.max(0.0, _now.difference(at).inMilliseconds / 86400000);
    _remembered[key] = _count(entry.category, entry.name, math.pow(0.5, ageDays / _halfLifeDays).toDouble());
  }

  /// The category to suggest for a description, or null when unsure.
  ({String category, double confidence, bool remembered})? predict(String name) {
    final last = _remembered[_keyOf(name)];
    if (last != null) return (category: last, confidence: 1, remembered: true);
    final guess = _classify(name);
    if (guess == null || guess.confidence < needed) return null;
    return (category: guess.category, confidence: guess.confidence, remembered: false);
  }
}
