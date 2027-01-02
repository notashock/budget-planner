import 'dart:async';
import 'dart:math' as math;
import '../theme/app_menu.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/budget_provider.dart';
import '../providers/budget_view.dart';
import '../engine/engine.dart';
import '../models/account.dart';
import '../models/salary_window.dart';
import '../models/goal.dart';
import '../models/month_detail.dart';
import '../models/person_fund.dart';
import '../models/transaction.dart';
import '../engine/category_suggest.dart';
import '../engine/category_model.dart';
import '../engine/category_book.dart';
import '../engine/entry_assists.dart';
import '../engine/places.dart';
import '../services/place_service.dart';
import 'mark_paid_modal.dart';
import 'salary_safeline_modal.dart';
import '../services/category_learner.dart';
import '../services/entry_memory.dart';
import '../widgets/sheet_header.dart';
import '../widgets/choice_rail.dart';
import '../widgets/glass.dart';
import '../widgets/confirm_dialog.dart';
import '../theme/app_form.dart';
import '../theme/app_colors.dart';
import '../theme/app_palette.dart';
import 'held_lent_modal.dart';
import 'invest_form.dart';
export 'invest_form.dart' show InvestPreset;
import '../widgets/floor_breach_notice.dart';
import '../widgets/app_date_picker.dart';
import '../widgets/entry_summary_chips.dart';
import '../widgets/reveal_on_show.dart';
import '../widgets/web_icons.dart';
import '../widgets/cycle_button.dart';
import '../theme/app_typography.dart';
import '../screens/onboarding_screen.dart' show SetupGroup, SetupRow;
import '../widgets/switcher.dart';
import '../widgets/entry_amount.dart';
import '../widgets/form_switch.dart';
import '../widgets/haptics.dart';
import 'edit_account_modal.dart' show showAccountForm;

enum EntryType { transaction, income, item, goal, transfer, invest }

/// Name saved for an entry: what the user typed, else the category (as on web),
/// else the entry type's title. Never a generic "Entry".
String resolveEntryName(String typed, String category, String typeTitle) {
  final t = typed.trim();
  if (t.isNotEmpty) return t;
  final c = category.trim();
  return c.isNotEmpty ? c : typeTitle;
}

/// What "Change type" carries into the sheet that replaces an entry.
class EntryCarry {
  const EntryCarry({
    required this.amountText,
    required this.date,
    required this.note,
    required this.accountType,
    this.accountId,
    required this.category,
    this.place = EntryPlace.none,
    this.otherAccountId,
  });
  final String amountText;
  final DateTime date;
  final String note;
  final String accountType;
  final String? accountId;
  final String category;
  final EntryPlace place;

  /// A transfer's other side (logging a detected bank SMS).
  final String? otherAccountId;
}

class UnifiedEntryModal extends StatefulWidget {
  final EntryType initialType;

  /// A transfer opened from an account page starts from that account (web's "Transfer from Account").
  final String? initialSourceAccountId;

  /// Amount to start with, in minor units (moving an account's whole balance out).
  final int? initialAmount;

  /// Editing: the transaction or planned bill to change. The type is locked
  /// while editing, as on web.
  final Transaction? initialTransaction;

  /// Editing: the purchase goal to change.
  final Goal? initialGoal;

  /// Change type: the values carried over from the entry being replaced.
  final EntryCarry? carry;

  /// Change type: the entry deleted once this new one saves.
  final Transaction? replaces;

  /// Logging a detected bank SMS: the entry goes to this callback (which
  /// confirms the detection) instead of being saved as a new entry.
  final Future<void> Function(Map<String, dynamic> entry)? onSubmit;

  /// The place can be left empty: the phone's spot when the SMS came is used.
  final bool placeOptional;

  /// Where the Invest form starts.
  final InvestPreset? invest;

  const UnifiedEntryModal({
    super.key,
    this.initialType = EntryType.transaction,
    this.initialSourceAccountId,
    this.initialAmount,
    this.initialTransaction,
    this.initialGoal,
    this.carry,
    this.replaces,
    this.onSubmit,
    this.placeOptional = false,
    this.invest,
  });

  @override
  State<UnifiedEntryModal> createState() => _UnifiedEntryModalState();
}

/// Minor units as typed in the amount field: 5000 is "50", 5050 is "50.50".
String _amountInput(num minor) => (minor / 100).toStringAsFixed(minor % 100 == 0 ? 0 : 2);

class _UnifiedEntryModalState extends State<UnifiedEntryModal> {
  late EntryType _activeType;
  final _personFooter = ValueNotifier<HeldLentSave?>(null); // Held & Lent's save button, shown in this sheet's footer
  bool _switched = false; // the kind was changed: from now on forms slide in

  // Form Controllers
  final _nameCtrl = TextEditingController();
  final _amountCtrl = TextEditingController();
  // The minimum balance the salary sets (ADR 0084); sent only when the user typed it
  final _floorCtrl = TextEditingController();
  bool _floorTouched = false;
  final _dayCtrl = TextEditingController(text: '${DateTime.now().day}');
  final _customCategoryCtrl = TextEditingController();
  // Optional place tag: the field shows its name; GPS adds coordinates
  final _placeCtrl = TextEditingController();
  EntryPlace _place = EntryPlace.none;
  bool _locating = false;
  // Set when saving without a place; the field turns red until one is given
  bool _placeMissing = false;

  static final EdgeInsets _sides = EdgeInsets.only(left: AppForm.sheetPadding.left, right: AppForm.sheetPadding.right);

  bool get _needsPlace => _activeType == EntryType.transaction || _activeType == EntryType.income;

  // Selected State
  String _txType = 'expense'; // 'expense' | 'income'
  String _itemType = 'one-time'; // 'one-time' | 'recurring'
  bool _isFixed = false; // "Variable or not" toggle for planned expenses
  // Salary becomes the source once its window is known to be open (see _applySalaryWindow)
  String _incSource = CategoryBook.other;
  // A new source is named under Other, like a category
  bool _isCustomSource = false;
  bool _sourceSuggested = false;
  final _customSourceCtrl = TextEditingController();
  bool _sourceTouched = false;
  // When the next salary can be logged; null until loaded, or before any salary was credited
  SalaryWindow? _salaryWindow;
  int _goalPriority = 1; // 0 = High, 1 = Med, 2 = Low

  // Account State (Explicit Bank & Wallet Selection)
  String _accountType = 'bank'; // 'bank' | 'wallet'
  String? _selectedAccountId;

  // Transfer specific accounts
  String _sourceAccountType = 'bank';
  String? _sourceAccountId;
  String _destAccountType = 'wallet';
  String? _destAccountId;

  bool _submitting = false;

  // Editing: the plan's paid switch, the inline delete / change-type menus,
  // and the values the "Changing: …" line compares against
  bool _confirmDelete = false;
  bool _showConvert = false;
  bool _deleting = false;
  Map<String, String>? _editSnapshot;

  // Move tab: 'account' (between my accounts), 'card' (pay a card bill), 'person' (held / lent)
  String _moveTarget = 'account';

  // Refund: the recorded spend it gives money back for (ADR 0062)
  String? _refundTargetId;
  String? _cardId;

  // Server-authoritative goal recommendation state
  Timer? _debounceTimer;
  RecommendationResult? _serverGoalRec;
  bool _loadingGoalRec = false;

  // Date selection for one-time items, transactions, transfers, income, and goals
  late DateTime _selectedDate;

  /// The date a goal is wanted by. With one, Plan sets a share aside each month; null is no date.
  DateTime? _goalDate;

  // Category Selection
  /// Built-in categories; learned ones (see CategoryBook) rank above them.
  final List<String> _quickCategories = defaultSpendCategories;

  /// Categories ranked by use: the top few as pills, the rest under "Other".
  ({List<String> top, List<String> rest}) _categories(BudgetProvider budget) => CategoryBook.rank(
        // The whole history once it has loaded, else this month and what this phone saw
        uses: CategoryLearner.uses ?? [...CategoryBook.usesFrom(budget.transactionModels), ...?_memory?.categoryUses()],
        defaults: _quickCategories,
      );

  static const _salary = 'Salary';

  /// Income sources ranked by use, without any that was never used.
  ({List<String> top, List<String> rest}) _sources(BudgetProvider budget) => CategoryBook.rankSources([
        ...CategoryLearner.incomeUses ?? CategoryBook.usesFrom(budget.transactionModels, isIncome: true),
        ...?_memory?.sourceUses(),
      ]);

  /// Salary can be the source: never logged yet, or its window is open.
  bool get _offersSalary => widget.onSubmit != null || _incSource == _salary || (_salaryWindow?.canLog ?? true);

  /// The source being entered: a pill, or the name typed under "Other".
  String _sourceFor(BudgetProvider budget) {
    if (!_isCustomSource) return _incSource;
    final known = _sources(budget);
    final typed = CategoryBook.resolve(_customSourceCtrl.text, [...known.top, ...known.rest]);
    return typed.isEmpty ? CategoryBook.other : typed;
  }

  /// The source used most, once any is in use; until then nothing is chosen for them.
  String _firstSource(BudgetProvider budget) {
    final isUsed = CategoryLearner.incomeUses != null || (_memory?.sourceUses().isNotEmpty ?? false);
    return (isUsed ? _sources(budget).top.firstOrNull : null) ?? CategoryBook.other;
  }

  List<String> _knownCategories(BudgetProvider budget) {
    final c = _categories(budget);
    return [...c.top, ...c.rest];
  }

  /// The category being entered: a pill, or the name typed under "Other".
  String _categoryFor(BudgetProvider budget) {
    if (!_isCustomCategory) return _selectedCategory;
    final typed = CategoryBook.resolve(_customCategoryCtrl.text, _knownCategories(budget));
    return typed.isEmpty ? CategoryBook.other : typed;
  }

  /// Puts [cat] on a pill when it is known, otherwise under "Other".
  void _pickCategory(BudgetProvider budget, String cat) {
    final known = CategoryBook.resolve(cat, _knownCategories(budget));
    if (_knownCategories(budget).contains(known)) {
      _selectedCategory = known;
      _isCustomCategory = false;
    } else {
      _isCustomCategory = true;
      _customCategoryCtrl.text = cat;
    }
  }

  /// Quick amounts (major units). Tapping one sets the amount.
  static const List<int> quickAmounts = [100, 500, 1000, 2000];

  /// Web's QUICK_INCREMENTS per tab.
  static const Map<EntryType, List<int>> quickIncrements = {
    EntryType.transaction: [100, 500, 1000, 2000],
    EntryType.item: [100, 500, 1000, 2000],
    EntryType.income: [500, 1000, 5000, 10000],
    EntryType.transfer: [500, 1000, 2000, 5000],
  };
  String _selectedCategory = 'Food';
  bool _isCustomCategory = false;

  // Category suggestion stops once the user picks a category
  bool _categoryTouched = false;
  bool _tagSuggested = false;
  EntryMemory? _memory;

  // "Save & add another": entries saved since the sheet opened
  int _sessionCount = 0;
  int _sessionTotal = 0;
  final FocusNode _amountFocus = FocusNode();
  final _amountKey = GlobalKey(), _fieldsKey = GlobalKey();
  final _scroll = ScrollController();
  late final BudgetProvider _budgetRef;

  // Smart assists: people (for the held/lent hint), dismissed hints, the person preset
  List<PersonFund> _personFunds = const [];
  final Set<String> _dismissedAssists = {};
  String? _personAction;
  String? _personFundId;
  String _personName = '';

  @override
  void initState() {
    super.initState();
    _activeType = widget.initialType;
    final now = DateTime.now();
    _selectedDate = now;
    _amountCtrl.addListener(_onAmountChanged);

    final budget = Provider.of<BudgetProvider>(context, listen: false);
    _budgetRef = budget;
    if (!_isEditing) {
      // Only for the held/lent hint, which is a nicety: no people means no hint.
      budget.getPersonFundsTyped().then((res) {
        if (mounted) setState(() => _personFunds = res.funds);
      }).catchError((Object _) {});
      budget.getSalaryWindow().then((w) {
        if (mounted && w != null) setState(() => _applySalaryWindow(w));
      }).catchError((Object _) {});
    }
    final banks = budget.bankAccountModels;
    final wallets = budget.walletModels;
    if (banks.isNotEmpty) {
      _accountType = 'bank';
      _selectedAccountId = banks.firstWhere((b) => b.isPrimary, orElse: () => banks.first).id;
    } else if (wallets.isNotEmpty) {
      _accountType = 'wallet';
      _selectedAccountId = wallets.firstWhere((w) => w.isPrimary, orElse: () => wallets.first).id;
    }

    _sourceAccountType = 'bank';
    _sourceAccountId = banks.isNotEmpty ? banks.first.id : (wallets.isNotEmpty ? wallets.first.id : null);

    _destAccountType = wallets.isNotEmpty ? 'wallet' : 'bank';
    _destAccountId = wallets.isNotEmpty ? wallets.first.id : (banks.length > 1 ? banks[1].id : null);

    if (widget.initialAmount != null) _amountCtrl.text = _amountInput(widget.initialAmount!);

    final from = widget.initialSourceAccountId;
    final fromWallet = wallets.any((w) => w.id == from);
    if (from != null && (fromWallet || banks.any((b) => b.id == from))) {
      _sourceAccountType = fromWallet ? 'wallet' : 'bank';
      _sourceAccountId = from;
      _keepDestApart(budget);
    }

    if (_activeType == EntryType.goal) {
      _fetchGoalRecommendation();
    }

    if (widget.initialTransaction != null) _prefillFromTransaction(budget, widget.initialTransaction!);
    if (widget.initialGoal != null) _prefillFromGoal(widget.initialGoal!);
    if (widget.carry != null) _prefillFromCarry(budget, widget.carry!);
    if (_isEditing) _editSnapshot = _editValues(budget);
    _placeAhead();

    CategoryLearner.refresh(budget.api).then((_) {
      if (mounted && !_isEditing) setState(() => _startSource(budget));
    });
    // Remembered: the account used last time for this kind of entry
    EntryMemory.load().then((memory) {
      if (!mounted) return;
      _memory = memory;
      if (_isEditing) return;
      final fresh = widget.carry == null && widget.initialGoal == null;
      setState(() {
        if (!_categoryTouched) _selectedCategory = _categories(budget).top.firstOrNull ?? _selectedCategory;
        _startSource(budget);
        // Tap-to-cycle controls start where this person usually leaves them
        if (fresh) {
          _itemType = memory.favouriteChoice('repeat', const ['one-time', 'recurring'], _itemType);
          _isFixed = memory.favouriteChoice('fixed', const ['true', 'false'], '$_isFixed') == 'true';
          if (_activeType == EntryType.transfer && _moveTarget == 'account') {
            final ids = [for (final o in _moveOptions(budget)) o.$1];
            _setMoveTarget(budget, memory.favouriteChoice('move', ids, 'account'));
          }
        }
      });
      final remembered = widget.onSubmit != null ? null : memory.accountFor(_activeType.name);
      if (remembered == null) return;
      final type = remembered['accountType']!;
      final id = remembered['accountId']!;
      final pool = type == 'wallet'
          ? budget.walletModels
          : (type == 'credit_card' ? budget.cardAccountModels : budget.bankAccountModels);
      final cardsAllowed = _activeType == EntryType.transaction || _activeType == EntryType.item;
      if ((type == 'credit_card' && !cardsAllowed) || !pool.any((a) => a.id == id)) return;
      setState(() {
        if (_activeType == EntryType.transfer) {
          if (type == 'credit_card') return;
          _sourceAccountType = type;
          _sourceAccountId = id;
          _keepDestApart(budget);
        } else {
          _accountType = type;
          _selectedAccountId = id;
        }
      });
    });
  }

  /// Starts on the source used most, unless one was picked, suggested or carried over.
  void _startSource(BudgetProvider budget) {
    if (_sourceTouched || _sourceSuggested || _incSource == _salary) return;
    _incSource = _firstSource(budget);
  }

  bool get _isEditing => widget.initialTransaction != null || widget.initialGoal != null;

  /// Recorded spends a refund can be linked to, newest first.
  List<Transaction> _refundTargets(BudgetProvider budget) {
    final editingId = _isEditing ? _editId : null;
    final list = budget.transactionModels
        .where((t) =>
            t.id != editingId &&
            t.isSuccessful &&
            t.kind == TxKind.expense &&
            t.holdingId == null &&
            t.origin != TxOrigin.salary &&
            // A fully refunded spend can't take another refund
            (_refundRemaining(budget, t) > 0 || t.id == _refundTargetId))
        .toList()
      ..sort((a, b) => b.date.compareTo(a.date));
    return list.take(100).toList();
  }

  /// What is left to refund on a spend: its amount minus the refunds already
  /// linked to it (ADR 0062), leaving out the refund being edited. Never the
  /// spend's original amount on its own.
  int _refundRemaining(BudgetProvider budget, Transaction spend) {
    final editingId = _isEditing ? _editId : null;
    var refunded = 0;
    for (final t in budget.transactionModels) {
      if (t.refundTargetTransactionId != spend.id) continue;
      if (editingId != null && t.id == editingId) continue;
      if (t.amount < 0) refunded += t.amount.abs();
    }
    final left = spend.amount.abs() - refunded;
    return left > 0 ? left : 0;
  }

  Transaction? _transactionById(BudgetProvider budget, String? id) {
    if (id == null) return null;
    for (final t in budget.transactionModels) {
      if (t.id == id) return t;
    }
    return null;
  }

  /// The spend this refund is (or will be) linked to, if it is in the list.
  Transaction? _linkedSpend(BudgetProvider budget) => _transactionById(
        budget,
        _isEditing ? widget.initialTransaction?.refundTargetTransactionId : _refundTargetId,
      );

  String _txLabel(Transaction t, {int? remaining}) {
    final name = t.name.isNotEmpty ? t.name : (t.category.isNotEmpty ? t.category : 'Spend');
    final paid = t.amount.abs();
    final amountText = remaining != null && remaining < paid
        ? '${formatCurrency(remaining)} left of ${formatCurrency(paid)}'
        : formatCurrency(paid);
    return '$name · $amountText · ${t.date}';
  }

  /// 'bank' | 'wallet' | 'credit_card' for an account id, or null when not loaded.
  String? _accountTypeOf(BudgetProvider budget, String? id) => switch (budget.accountById(id)?.kind) {
        AccountKind.wallet => 'wallet',
        AccountKind.creditCard => 'credit_card',
        null => null,
        _ => 'bank',
      };

  /// "Refund for": pick the spend this refund gives money back for. Set when the
  /// refund is created; shown read-only when editing (the server doesn't change it).
  Widget _buildRefundLink(BudgetProvider budget) {
    final targets = _refundTargets(budget);
    if (_isEditing) {
      final linkedId = widget.initialTransaction?.refundTargetTransactionId;
      final linked = _transactionById(budget, linkedId);
      return Text(
        linked != null ? 'Refund for ${_txLabel(linked)}' : (linkedId != null ? 'Linked to an earlier spend.' : 'Not linked to a spend.'),
        key: const ValueKey('refund-link-readonly'),
        style: const TextStyle(fontSize: 12),
      );
    }
    final valid = targets.any((t) => t.id == _refundTargetId);
    return AppSelectField<String?>(
      key: const ValueKey('refund-for'),
      value: valid ? _refundTargetId : null,
      decoration: const InputDecoration(labelText: 'Refund for'),
      options: [
        const AppSelectOption(null, 'Not linked to a spend'),
        for (final t in targets) AppSelectOption(t.id, _txLabel(t, remaining: _refundRemaining(budget, t))),
      ],
      onChanged: (id) => setState(() {
        _refundTargetId = id;
        if (id == null) return;
        final target = targets.firstWhere((t) => t.id == id);
        // Same category and account as the spend being refunded, unless already chosen
        final cat = target.category;
        if (!_categoryTouched && cat.isNotEmpty) _pickCategory(budget, cat);
        final accType = _accountTypeOf(budget, target.accountId);
        if (accType != null) {
          _accountType = accType;
          _selectedAccountId = target.accountId;
        }
        if (_nameCtrl.text.trim().isEmpty) {
          _nameCtrl.text = 'Refund: ${target.name.isEmpty ? 'spend' : target.name}';
        }
      }),
    );
  }

  String get _editId => widget.initialTransaction?.id ?? widget.initialGoal?.id ?? '';

  bool get _isInvest => _activeType == EntryType.invest;

  void _setAmountText(int minor) {
    final amt = minor.abs();
    if (amt > 0) _amountCtrl.text = _amountInput(amt);
  }

  /// Fill the form from the transaction being edited, so saving without changes
  /// sends back what was there.
  void _prefillFromTransaction(BudgetProvider budget, Transaction t) {
    _setAmountText(t.isPlanned ? (t.plannedAmount ?? t.amount) : t.amount);
    _nameCtrl.text = t.name;
    if (_isInvest) _nameCtrl.text = t.note;
    _setPlace(EntryPlace.of(t));
    final parsed = DateTime.tryParse(t.isPlanned ? t.dueDate : t.date);
    if (parsed != null) _selectedDate = parsed;

    final cat = t.category;
    if (_activeType == EntryType.income) {
      if (cat.isNotEmpty) _incSource = cat;
    } else if (cat.isNotEmpty) {
      _pickCategory(budget, cat);
      _categoryTouched = true;
    }
    if (_activeType == EntryType.transaction && t.amount < 0) _txType = 'income';
    if (_activeType == EntryType.item) {
      // Transactions store `recurrence`; the old check read the legacy item
      // field `type == 'recurring'`, so a recurring bill reopened as one-time.
      _itemType = t.recurrence != null ? 'recurring' : 'one-time';
      if (_itemType == 'recurring') _dayCtrl.text = '${t.recurrenceDay ?? parsed?.day ?? 1}';
      _isFixed = t.isFixed;
    }
    final accType = _accountTypeOf(budget, t.accountId);
    if (t.accountId != null) {
      _accountType = accType ?? 'bank';
      _selectedAccountId = t.accountId;
    }
  }

  void _prefillFromCarry(BudgetProvider budget, EntryCarry c) {
    _amountCtrl.text = c.amountText;
    _nameCtrl.text = c.note;
    _setPlace(c.place);
    _selectedDate = c.date;
    if (c.accountId != null && c.accountType != 'credit_card') {
      _accountType = c.accountType;
      _selectedAccountId = c.accountId;
      _sourceAccountType = c.accountType;
      _sourceAccountId = c.accountId;
    } else if (c.accountId != null && _activeType == EntryType.transaction) {
      _accountType = 'credit_card';
      _selectedAccountId = c.accountId;
    }
    final other = c.otherAccountId;
    if (other != null && _activeType == EntryType.transfer) {
      if (budget.cardAccountModels.any((a) => a.id == other)) {
        _moveTarget = 'card';
        _cardId = other;
      } else if (budget.walletModels.any((a) => a.id == other) || budget.bankAccountModels.any((a) => a.id == other)) {
        _destAccountType = budget.walletModels.any((a) => a.id == other) ? 'wallet' : 'bank';
        _destAccountId = other;
      }
    }
    if (_activeType == EntryType.income) {
      if (c.category.isNotEmpty && c.category != CategoryBook.other) {
        _incSource = c.category;
        _sourceTouched = true;
      }
    } else if (c.category.isNotEmpty) {
      _pickCategory(budget, c.category);
      _categoryTouched = true;
    }
  }

  void _prefillFromGoal(Goal g) {
    _setAmountText(g.targetAmount);
    _nameCtrl.text = g.name;
    _goalPriority = g.priority.rank;
    _goalDate = g.targetDate == null ? null : DateTime.tryParse(g.targetDate!);
  }

  // Save helpers: update when editing, create otherwise.
  // A new spend, refund or income does not wait for the server (upgrade plan
  // 2.8, ADR 0071): it shows as "Saving…" in the sync strip and the sheet
  // closes. Only a refusal comes back, as a snackbar.
  /// Salary is the default income source while it can be logged. Nothing is
  /// typed in for the user: the amount stays empty (the user asked for no autofill).
  void _applySalaryWindow(SalaryWindow w) {
    _salaryWindow = w;
    if (!_floorTouched && w.minimumBalance != null) _floorCtrl.text = _amountInput(w.minimumBalance!);
    if (_isEditing || _sourceTouched || !w.canLog) return;
    _incSource = 'Salary';
    if (_activeType == EntryType.income) _prefillSalary(w);
  }

  /// Salary picked: the salary account, never an amount.
  void _prefillSalary(SalaryWindow w) {
    final budget = _budgetRef;
    if (w.accountId != null && budget.bankAccountModels.any((b) => b.id == w.accountId)) {
      _accountType = 'bank';
      _selectedAccountId = w.accountId;
    }
  }

  /// Income logged as Salary credits the salary (and can start the next cycle).
  bool get _isSalaryCredit =>
      _activeType == EntryType.income && _incSource == 'Salary' && !_isEditing && widget.onSubmit == null;

  Future<void> _saveTx(BudgetProvider budget, Map<String, dynamic> payload, {required String label}) async {
    if (_isEditing) return budget.updateTransaction(_editId, payload);
    if (widget.onSubmit != null) return widget.onSubmit!(payload);
    final messenger = ScaffoldMessenger.of(context);
    if (widget.replaces != null) {
      // Waits for the answer, so a refusal shows here with the values still in place
      final result = await budget.addTransaction(_withReplaced(payload));
      final kept = result.keptNote('The change to \u201c$label\u201d');
      if (kept != null) messenger.showSnackBar(SnackBar(content: Text(kept)));
      return;
    }
    unawaited(budget.addTransaction(payload).then((result) {
      final kept = result.keptNote('\u201c$label\u201d');
      if (kept != null) messenger.showSnackBar(SnackBar(content: Text(kept)));
    }, onError: (Object e) {
      messenger.showSnackBar(SnackBar(content: Text('Couldn\u2019t save \u201c$label\u201d: $e')));
    }));
  }

  Future<void> _saveItem(BudgetProvider budget, Map<String, dynamic> payload) =>
      _isEditing ? budget.updateItem(_editId, payload) : budget.addItem(_withReplaced(payload));

  /// "Change type": the server deletes the original in the same step as it
  /// saves the new entry, so nothing is lost, or kept twice, if either fails.
  Map<String, dynamic> _withReplaced(Map<String, dynamic> payload) => {
        ...payload,
        if (widget.replaces != null) 'replaces': {'transactionId': widget.replaces!.id},
      };

  Future<void> _saveGoal(BudgetProvider budget, Map<String, dynamic> payload) => _isEditing
      ? budget.updateGoal(_editId, {
          'name': payload['name'],
          'targetAmount': payload['targetAmount'],
          'priority': payload['priority'],
          'targetDate': payload['targetDate'],
        })
      : budget.addGoal(payload);

  /// Something would be lost: a changed value while editing, or anything typed into a new entry.
  bool get _isDirty => _editSnapshot != null
      ? !mapEquals(_editSnapshot, _editValues(context.read<BudgetProvider>()))
      : _amountCtrl.text.trim().isNotEmpty || _nameCtrl.text.trim().isNotEmpty;

  void _onDescriptionChanged(String value) {
    _clearError();
    if (_activeType == EntryType.income && !_sourceTouched && _incSource != _salary) {
      final source = suggestIncomeSource(value, model: CategoryLearner.incomeModel);
      if (source != null || _sourceSuggested) {
        setState(() {
          _incSource = source ?? _firstSource(_budgetRef);
          _sourceSuggested = source != null;
        });
      }
      return;
    }
    if (_categoryTouched) return;
    if (_activeType != EntryType.transaction && _activeType != EntryType.item) return;
    final suggested = suggestCategory(value, model: CategoryLearner.model, remembered: _memory?.categoryFor);
    if (suggested != null && (suggested != _selectedCategory || _isCustomCategory)) {
      setState(() {
        _selectedCategory = suggested;
        _isCustomCategory = false;
        _tagSuggested = true;
      });
    }
  }


  /// Why the entry was not saved, shown above the buttons. A snackbar would
  /// be drawn on the page under this sheet, where nobody sees it.
  String? _formError;

  void _showError(String message) {
    if (!mounted) return;
    Haptics.reject();
    setState(() => _formError = message);
  }

  void _clearError() {
    if (_formError != null) setState(() => _formError = null);
  }

  void _onAmountChanged() {
    _clearError();
    if (_activeType == EntryType.goal) {
      _debounceTimer?.cancel();
      _debounceTimer = Timer(const Duration(milliseconds: 350), _fetchGoalRecommendation);
    }
  }

  Future<void> _fetchGoalRecommendation() async {
    final amt = toMinorUnits(num.tryParse(_amountCtrl.text) ?? 0);
    if (amt <= 0) {
      if (mounted) setState(() => _serverGoalRec = null);
      return;
    }
    if (mounted) setState(() => _loadingGoalRec = true);
    try {
      // Captured in initState: this can run from a timer after the sheet has closed
      final res = await _budgetRef.recommendPurchaseDate(amt);
      if (mounted) {
        setState(() {
          _loadingGoalRec = false;
          _serverGoalRec = res.isNotEmpty ? RecommendationResult.fromJson(res) : null;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loadingGoalRec = false);
    }
  }

  @override
  void dispose() {
    _personFooter.dispose();
    _debounceTimer?.cancel();
    _nameCtrl.dispose();
    _placeCtrl.dispose();
    _amountCtrl.dispose();
    _dayCtrl.dispose();
    _floorCtrl.dispose();
    _customCategoryCtrl.dispose();
    _customSourceCtrl.dispose();
    _amountFocus.dispose();
    _scroll.dispose();
    super.dispose();
  }

  String _formatDateYmd(DateTime d) {
    String pad(int n) => n.toString().padLeft(2, '0');
    return '${d.year}-${pad(d.month)}-${pad(d.day)}';
  }


  @override
  Widget build(BuildContext context) {
    final budget = context.budgetView();
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final month = budget.monthInfo;
    final isRecurring = _activeType == EntryType.item && _itemType == 'recurring';
    final noAccounts = budget.bankAccountModels.isEmpty && budget.walletModels.isEmpty;

    // Ask before throwing away a half-filled entry (back button, Cancel)
    // canPop stays false and the check happens when the pop is attempted: typing
    // doesn't rebuild the sheet, so a build-time "is it dirty" would be stale.
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final navigator = Navigator.of(context);
        if (!_isDirty || _submitting) {
          navigator.pop();
          return;
        }
        final discard = await confirmDestructive(
          context,
          title: 'Discard this entry?',
          message: 'What you typed will be lost.',
          confirmLabel: 'Discard',
          cancelLabel: 'Keep editing',
        );
        if (discard && mounted) {
          _amountCtrl.clear();
          _nameCtrl.clear();
          navigator.pop();
        }
      },
      child: Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
      child: ConstrainedBox(
        // One height for every kind of new entry, so switching never moves the sheet
        constraints: BoxConstraints(
          minHeight: _isSteady ? _steadyHeight(context) : 0,
          maxHeight: _isSteady ? _steadyHeight(context) : _maxHeight(context),
          maxWidth: 820,
        ),
        child: Glass(
          radius: const BorderRadius.vertical(top: Radius.circular(32)),
          blur: 40,
          shadow: false,
          rim: false,
          child: Padding(
          padding: const EdgeInsets.only(top: 8, bottom: 12),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // iOS sheet grabber
              Center(
                child: Container(
                  width: 36,
                  height: 5,
                  decoration: BoxDecoration(color: context.palette.textMuted.withAlpha(90), borderRadius: BorderRadius.circular(3)),
                ),
              ),
              const SizedBox(height: 4),
              // Pinned header: Top bar + mode tabs + move target selector
              Padding(padding: _sides, child: _buildTopBar(budget)),
              const SizedBox(height: 12),

              if (_isEditing && _activeType != EntryType.goal)
                Padding(padding: _sides, child: _buildEditBadge())
              else if (widget.initialType != EntryType.goal && !_isEditing)
                Padding(padding: _sides, child: _buildSwitcher(budget)),

              if (_sessionCount > 0)
                Padding(
                  padding: _sides.copyWith(top: 8),
                  child: Text(
                    '$_sessionCount added · ${formatCurrency(_sessionTotal)}',
                    key: const ValueKey('entry-session'),
                    style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: context.palette.goodInk),
                  ),
                ),

              const SizedBox(height: 12),

              // Scrollable body
              Flexible(
                fit: _isSteady ? FlexFit.tight : FlexFit.loose,
                child: SingleChildScrollView(
                  controller: _scroll,
                  // Inside the scroll view, which clips: a chip's glow fades out in it
                  padding: _sides,
                  // Its own layer: scrolling moves it instead of painting it again
                  child: RepaintBoundary(child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      if (_isPersonMove)
                        HeldLentForm(
                          initialAction: _personAction,
                          initialFundId: _personFundId,
                          initialPersonName: _personName,
                          initialNote: _nameCtrl.text.trim(),
                          initialDate: _selectedDate,
                          initialAccountId: _sourceAccountId,
                          onSaved: () => Navigator.pop(context),
                          footer: _personFooter,
                          sheet: _parts(budget),
                        ),
                      if (_isInvest)
                        InvestForm(
                          sheet: _parts(budget),
                          note: _nameCtrl,
                          preset: widget.invest,
                          entry: widget.initialTransaction,
                          initialDate: _selectedDate,
                          initialAccountId: _selectedAccountId,
                          onPicked: (date, accountId) {
                            _selectedDate = date;
                            final type = _accountTypeOf(budget, accountId);
                            if (type == null) return;
                            _accountType = type;
                            _selectedAccountId = accountId;
                          },
                          onLoaded: () => setState(() => _editSnapshot = _editValues(budget)),
                          onSaved: () => Navigator.pop(context),
                          footer: _personFooter,
                        ),
                      if (_isInvest && _isEditing) _buildEditSummary(budget),
                      if (!_isPersonMove && !_isInvest)
                        LayoutBuilder(
                          builder: (context, constraints) {
                            final isWide = constraints.maxWidth >= 700;
                            final primary = _buildPrimaryColumn(budget, isRecurring, noAccounts, isDark);
                            final notes = _buildSecondaryPanel(
                              budget,
                              month,
                              isDark,
                              twoColumn: isWide,
                            );
                            final secondary = notes == null ? null : FormSwitch(page: _page(budget), enter: _switched, child: notes);
                            if (isWide) {
                              return Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Expanded(flex: 11, child: primary),
                                  if (secondary != null) ...[
                                    const SizedBox(width: 20),
                                    Expanded(flex: 9, child: secondary),
                                  ],
                                ],
                              );
                            }
                            return Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                primary,
                                if (secondary != null) ...[
                                  const SizedBox(height: 12),
                                  secondary,
                                ],
                              ],
                            );
                          },
                        ),
                    ],
                  )),
                ),
              ),

              // Pinned footer with SafeArea
              _footerBar(
                _isPersonMove || _isInvest
                    ? ValueListenableBuilder<HeldLentSave?>(
                        valueListenable: _personFooter,
                        builder: (context, save, _) => save == null ? const SizedBox(height: 50) : HeldLentFooter(save),
                      )
                    : Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (_formError != null) EntryError(_formError!, key: const ValueKey('entry-error')),
                          _buildFooter(budget, noAccounts),
                        ],
                      ),
                isDark,
              ),
            ],
          ),
        ),
        ),
      ),
    ),
    );
  }

  Widget _buildPrimaryColumn(BudgetProvider budget, bool isRecurring, bool noAccounts, bool isDark) {
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Slot 1: amount label and its modifier (spend / refund, one-time / recurring)
        _buildAmountLabelRow(),
        const SizedBox(height: 6),
        _buildHeroAmount(),
        // The amount stays where it is; the rest slides to the other kind's fields
        _switching(budget, _buildFields(budget, isRecurring, noAccounts, isDark)),
      ],
    );
  }

  /// The fields under the amount, in the one switch that every kind's fields go through.
  Widget _switching(BudgetProvider budget, Widget fields) => FormSwitch(key: _fieldsKey, page: _page(budget), child: fields);

  EntrySheetParts _parts(BudgetProvider budget) => EntrySheetParts(
        amount: _amountCtrl,
        amountKey: _amountKey,
        amountFocus: _amountFocus,
        fields: (fields) => _switching(budget, fields),
      );

  Widget _buildFields(BudgetProvider budget, bool isRecurring, bool noAccounts, bool isDark) {
    return FormRows(
      children: [
        if (_activeType != EntryType.goal) ...[
          const SizedBox(height: 8),
          _buildQuickRow(),
        ],
        if (_activeType == EntryType.goal) ...[
          const SizedBox(height: 12),
          // Three options: one tap-to-cycle button, like Rollover.
          Row(children: [
            Expanded(child: Text('Priority', style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: context.palette.textSecondary))),
            CycleButton<int>(
              key: const ValueKey('entry-goal-priority'),
              label: 'Priority',
              value: _goalPriority,
              options: const [(0, 'High'), (1, 'Medium'), (2, 'Low')],
              onChanged: (v) => setState(() => _goalPriority = v),
            ),
          ]),
        ],
        const SizedBox(height: 14),

        if (noAccounts && _activeType != EntryType.transfer && _activeType != EntryType.goal)
          _buildNoAccounts()
        else if (_activeType != EntryType.transfer)
          _buildRows(budget, isRecurring),

        // Fixed or Variable is a choice for monthly plans only
        if (_activeType == EntryType.item && isRecurring) ...[
          const SizedBox(height: 12),
          Row(children: [
            Expanded(child: Text('Rollover', style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: context.palette.textSecondary))),
            CycleButton<bool>(
              key: const ValueKey('entry-variable'),
              label: 'Rollover',
              value: _isFixed,
              options: const [(true, 'Fixed'), (false, 'Variable')],
              onChanged: (v) => setState(() => _isFixed = v),
            ),
          ]),
          const SizedBox(height: 6),
          Text(
            _isFixed
                ? "Carries into next month's plan if unpaid."
                : 'This month only; drops automatically on rollover.',
            style: AppTypography.inter(fontSize: 11.5, color: context.palette.textMuted),
          ),
        ],

        if (_activeType == EntryType.transfer) ...[
          _buildMoveRows(budget),
          const SizedBox(height: 12),
          if (_moveTarget == 'card') ...[
            // Same rail as Spending's "Paid from", listing the cards
            _accountRail('Card to pay', [for (final c in budget.simulatedCards) c.account], _cardId, (a) => _cardId = a.id,
                railKey: const ValueKey('move-card'), keyPrefix: 'move-card'),
            Builder(builder: (_) {
              final card = _selectedCard(budget);
              if (card == null) return const SizedBox.shrink();
              final remaining = card.openBill?.remaining ?? 0;
              final owed = card.account.owed ?? 0;
              return Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'Owes ${formatCurrency(owed)}${remaining > 0 ? ' · bill ${formatCurrency(remaining)}' : ''}',
                  style: TextStyle(fontSize: 12, color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary),
                ),
              );
            }),
          ] else
            _buildMoveTo(budget),
        ],
      ],
    );
  }

  Widget? _buildSecondaryPanel(
    BudgetProvider budget,
    MonthInfo? month,
    bool isDark, {
    required bool twoColumn,
  }) {
    final items = <Widget>[
      if (_activeType == EntryType.transaction && _txType == 'income')
        _buildRefundLink(budget),

      if (_activeType == EntryType.income && _isSalaryCredit)
        _buildSalaryNote(budget)
      else if (_activeType == EntryType.income && !_offersSalary && !_isEditing)
        Text(
          '${_salaryWindow!.message}.',
          key: const ValueKey('entry-income-note'),
          style: TextStyle(fontSize: 12, color: context.palette.textMuted),
        ),

      if (_activeType == EntryType.goal) ...[
        if (_loadingGoalRec)
          Container(
            margin: const EdgeInsets.symmetric(vertical: 4),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
            ),
            child: Row(
              children: [
                const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2)),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    'Calculating optimal purchase date on server...',
                    style: TextStyle(
                      fontSize: 11,
                      color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                    ),
                  ),
                ),
              ],
            ),
          )
        else if (_serverGoalRec != null)
          Builder(
            builder: (context) {
              final goalRec = _serverGoalRec!;
              return Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                decoration: BoxDecoration(
                  color: goalRec.feasible ? context.palette.good.withAlpha(20) : context.palette.bad.withAlpha(20),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: goalRec.feasible ? context.palette.good.withAlpha(100) : context.palette.bad.withAlpha(100),
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      goalRec.feasible ? Icons.auto_awesome : Icons.warning_amber_rounded,
                      size: 18,
                      color: goalRec.feasible ? context.palette.goodInk : context.palette.badInk,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            goalRec.feasible
                                ? 'Safe to buy from ${formatDisplayDate(goalRec.recommendedDate)}'
                                : "Doesn't fit this month",
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.bold,
                              color: goalRec.feasible ? context.palette.goodInk : context.palette.badInk,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            goalRec.feasible
                                ? 'Leaves ${formatCurrencyWhole(goalRec.savingsBuffer)} on top of your savings.'
                                : 'Buying it this month would use up some of your savings.',
                            style: TextStyle(
                              fontSize: 11,
                              color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                            ),
                          ),
                          for (final n in goalRec.notes)
                            Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: Text(
                                n,
                                style: TextStyle(
                                  fontSize: 11,
                                  color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                    if (goalRec.feasible && goalRec.recommendedDate != null)
                      TextButton(
                        onPressed: () {
                          try {
                            final parsed = DateTime.parse(goalRec.recommendedDate!);
                            setState(() {
                              _goalDate = parsed;
                            });
                          } catch (_) {}
                        },
                        child: const Text('Apply Date', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 12)),
                      ),
                  ],
                ),
              );
            },
          ),
      ],

      if (_activeType == EntryType.transfer) ...[
        if (_moveTarget == 'card') ...[
          Builder(builder: (_) {
            final card = _selectedCard(budget);
            final remaining = card?.openBill?.remaining ?? 0;
            final minimum = card?.openBill?.minimumDue ?? 0;
            final owed = card?.account.owed ?? 0;
            String major(int minor) => (minor / 100).toStringAsFixed(2);
            return Wrap(
              spacing: 6,
              runSpacing: 6,
              children: [
                if (remaining > 0)
                  RailChip(label: 'Bill ${formatCurrency(remaining)}', onTap: () => setState(() => _amountCtrl.text = major(remaining))),
                if (minimum > 0)
                  RailChip(label: 'Minimum ${formatCurrency(minimum < remaining || remaining == 0 ? minimum : remaining)}', onTap: () => setState(() => _amountCtrl.text = major(minimum < remaining || remaining == 0 ? minimum : remaining))),
                if (owed > 0)
                  RailChip(label: 'All owed ${formatCurrency(owed)}', onTap: () => setState(() => _amountCtrl.text = major(owed))),
              ],
            );
          }),
          Text(
            "Paying a card moves money from your account to the card. It isn't counted as spending again.",
            style: TextStyle(fontSize: 11.5, color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary),
          ),
        ],
        Text(
          "Moving money between your own accounts doesn't change your total cash.",
          style: TextStyle(fontSize: 11.5, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
        ),
      ],

      // Smart assists: rebuilt as the amount or description changes
      if (!_isEditing && (_activeType == EntryType.transaction || _activeType == EntryType.income))
        AnimatedBuilder(
          animation: Listenable.merge([_amountCtrl, _nameCtrl]),
          builder: (context, _) => _buildAssist(budget, month, isDark),
        ),

      // Safety floor: spending from, or moving money out of, a bank account or wallet
      if ((_activeType == EntryType.transaction && _txType == 'expense') || _activeType == EntryType.transfer)
        FloorBreachNotice(
          amountController: _amountCtrl,
          accountId: _activeType == EntryType.transfer ? _sourceAccountId : _selectedAccountId,
          showWhenSafe: true,
          alreadyCounted: _savedSpendIn(_selectedAccountId),
        ),

      if (_isEditing) _buildEditSummary(budget),
    ];

    if (items.isEmpty) return null;

    final body = Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var i = 0; i < items.length; i++) ...[
          if (i > 0) const SizedBox(height: 10),
          items[i],
        ],
      ],
    );

    // Notes, assists and impact sit inline under the fields, as on web: no
    // separate "Options & impact" box to open.
    return body;
  }

  // ---- Web layout pieces ------------------------------------------------

  String _sheetTitle(BudgetProvider budget) {
    if (_isPersonMove) return 'Held & Lent';
    final verb = _isEditing ? 'Edit' : 'New';
    switch (_activeType) {
      case EntryType.transaction:
        return '$verb ${_txType == 'income' ? 'refund' : 'spend'}';
      case EntryType.income:
        return '$verb income';
      case EntryType.item:
        return _isEditing ? 'Edit plan' : (_itemType == 'recurring' ? 'New recurring bill' : 'New plan');
      case EntryType.goal:
        return _isEditing ? 'Edit purchase goal' : 'New purchase goal';
      case EntryType.transfer:
        return _isEditing ? 'Edit transfer' : (_moveTarget == 'card' ? 'Pay a card' : 'Move money');
      case EntryType.invest:
        return 'Investment or asset';
    }
  }

  String _sheetAction(BudgetProvider budget) {
    if (_submitting) return _isEditing ? 'Saving…' : 'Adding…';
    if (_isEditing) return 'Save';
    if (widget.onSubmit != null) return 'Log';
    if (_activeType == EntryType.transfer && _moveTarget == 'card') {
      return 'Pay ${_selectedCard(budget)?.account.name ?? 'card'}';
    }
    return 'Add';
  }

  Widget _buildTopBar(BudgetProvider budget) =>
      SheetHeader(title: _sheetTitle(budget), closeKey: const ValueKey('entry-cancel'));

  Widget _buildEditBadge() {
    final p = context.palette;
    final t = widget.initialTransaction;
    final (icon, label) = switch (_activeType) {
      EntryType.transaction => (WebIcons.zap, _txType == 'income' ? 'Editing refund' : 'Editing spend'),
      EntryType.income => (WebIcons.trendingUp, t?.origin == TxOrigin.salary ? 'Editing salary' : 'Editing income'),
      EntryType.item => (WebIcons.plus, t?.recurrence != null ? 'Editing repeating plan' : 'Editing planned payment'),
      EntryType.invest => (WebIcons.target, 'Editing investment'),
      _ => (WebIcons.arrowRightLeft, 'Editing transfer'),
    };
    return Container(
      key: const ValueKey('entry-edit-badge'),
      constraints: const BoxConstraints(minHeight: AppForm.controlHeight),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(8)),
      child: Row(
        children: [
          WebIcon(icon, size: 14, color: p.text),
          const SizedBox(width: 8),
          Expanded(
            child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis,
                style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.text)),
          ),
          Tooltip(
            message: 'Type is locked during edit to maintain ledger consistency',
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              WebIcon(WebIcons.lock, size: 11, color: p.textMuted),
              const SizedBox(width: 4),
              Text("Type can't change", style: AppTypography.inter(fontSize: 11, color: p.textMuted)),
            ]),
          ),
        ],
      ),
    );
  }

  Widget _buildAmountLabelRow() {
    final p = context.palette;
    final label = switch (_activeType) {
      EntryType.transaction => 'Amount ($moneySymbol)',
      EntryType.income => 'Amount ($moneySymbol)',
      EntryType.item => 'Planned amount ($moneySymbol)',
      EntryType.transfer || EntryType.invest => 'Amount ($moneySymbol)',
      EntryType.goal => 'Target amount ($moneySymbol)',
    };
    final isRefund = _txType == 'income';
    return EntryAmountLabel(
      label,
      trailing: switch (_activeType) {
        EntryType.transaction => CycleButton<bool>(
            key: const ValueKey('entry-refund-toggle'),
            label: 'Type',
            value: isRefund,
            options: const [(false, 'Spend'), (true, 'Refund')],
            tint: isRefund ? p.good : null,
            ink: isRefund ? p.goodInk : null,
            onChanged: (refund) => setState(() {
              _txType = refund ? 'income' : 'expense';
              _refundTargetId = null;
            }),
          ),
        EntryType.item => CycleButton<String>(
            key: const ValueKey('entry-repeat'),
            label: 'Repeat',
            value: _itemType,
            options: const [('one-time', 'One-Time'), ('recurring', 'Recurring')],
            onChanged: (v) => setState(() => _itemType = v),
          ),
        _ => null,
      },
    );
  }

  Widget _buildHeroAmount() {
    final p = context.palette;
    final isPositive = _activeType == EntryType.income || (_activeType == EntryType.transaction && _txType == 'income');
    final prefixColor = isPositive
        ? p.goodInk
        : (_activeType == EntryType.transfer ? p.accent : p.textMuted);
    return EntryAmount(
      fieldKey: const ValueKey('entry-amount'),
      inputKey: _amountKey,
      controller: _amountCtrl,
      focusNode: _amountFocus,
      autofocus: true,
      symbolColor: prefixColor,
      trailing: ValueListenableBuilder<TextEditingValue>(
        valueListenable: _amountCtrl,
        builder: (_, v, _) => v.text.isEmpty
            ? const SizedBox.shrink()
            : TextButton(
                key: const ValueKey('entry-amount-clear'),
                onPressed: () {
                  Haptics.select();
                  _amountCtrl.clear();
                  _amountFocus.requestFocus();
                },
                child: const Text('Clear'),
              ),
      ),
    );
  }

  Widget _buildQuickRow() {
    final incs = quickIncrements[_activeType] ?? quickAmounts;
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      child: Row(
        children: [
          for (var i = 0; i < incs.length; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            // Follows the amount as it is typed, so a chip is lit only while the amount matches it
            ValueListenableBuilder<TextEditingValue>(
              valueListenable: _amountCtrl,
              builder: (context, value, _) => RailChip(
                key: ValueKey('entry-quick-${incs[i]}'),
                label: '$moneySymbol${incs[i] >= 1000 ? '${incs[i] ~/ 1000}k' : '${incs[i]}'}',
                selected: value.text == '${incs[i]}',
                onTap: () {
                  setState(() => _amountCtrl.text = '${incs[i]}');
                  _amountFocus.requestFocus();
                },
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _rowInput(TextEditingController ctrl, String hint, {Key? key, ValueChanged<String>? onChanged, TextInputType? keyboardType}) {
    final p = context.palette;
    return TextField(
      key: key,
      controller: ctrl,
      onChanged: onChanged,
      keyboardType: keyboardType,
      autofillHints: const <String>[],
      textAlign: TextAlign.end,
      textCapitalization: TextCapitalization.sentences,
      style: AppTypography.inter(fontSize: 16, color: p.text),
      decoration: InputDecoration.collapsed(
        hintText: hint,
        hintStyle: AppTypography.inter(fontSize: 16, color: p.textMuted),
      ).copyWith(
        constraints: const BoxConstraints(minHeight: 44),
        contentPadding: const EdgeInsets.symmetric(vertical: 12),
        filled: false,
        focusedBorder: InputBorder.none,
        enabledBorder: InputBorder.none,
      ),
    );
  }

  /// Under Salary: the window, and what the new cycle gets from this one's plans.
  Widget _buildSalaryNote(BudgetProvider budget) {
    final p = context.palette;
    final w = _salaryWindow;
    TextStyle small([Color? c]) => TextStyle(fontSize: 12, color: c ?? p.textMuted, height: 1.4);
    final startsCycle = w != null && budget.monthInfo?.isSalaryCredited == true;
    final c = startsCycle ? carryPreview(budget.transactionModels) : null;
    Widget line(String key, String label, List<String> names) => names.isEmpty
        ? const SizedBox.shrink()
        : Padding(padding: const EdgeInsets.only(top: 4), child: Text('$label: ${names.join(', ')}', key: ValueKey(key), style: small()));
    return Column(key: const ValueKey('entry-salary-note'), crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (w != null) Text(w.message, key: const ValueKey('entry-salary-window'), style: small(w.isLate ? p.warnInk : null)),
      Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(
          startsCycle
              ? 'Logging it ends this cycle the day before and starts the next one on its date.'
              : 'Logging it credits this cycle’s salary.',
          style: small(),
        ),
      ),
      if (c != null) ...[
        line('carry-moved', 'Moves in, still owed', c.moved),
        line('carry-dropped', 'Dropped (Variable, unpaid)', c.dropped),
        line('carry-repeated', 'Repeats on the same date', c.repeated),
      ],
    ]);
  }

  Widget _buildRows(BudgetProvider budget, bool isRecurring) {
    final isGoal = _activeType == EntryType.goal;
    final hasCategory = _activeType == EntryType.transaction || _activeType == EntryType.item;
    final (nameLabel, hint) = switch (_activeType) {
      EntryType.item => ('Name', 'Rent, electricity…'),
      EntryType.income => ('What for', 'Salary payout…'),
      EntryType.goal => ('Goal name', 'New headphones'),
      _ => ('What for', 'Grocery, metro…'),
    };
    final accountLabel = switch (_activeType) {
      EntryType.income => 'Into',
      EntryType.item => 'Pay from',
      _ => 'Paid from',
    };
    final w = _salaryWindow;
    final accounts = [...budget.bankAccountModels, ...budget.walletModels, if (hasCategory) ...budget.cardAccountModels];

    // Every choice is a one-tap pill (no picker sheets): name first, then the
    // rails in the order people decide them.
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SetupGroup(children: [
        SetupRow(
          label: nameLabel,
          child: _rowInput(_nameCtrl, hint, key: const ValueKey('entry-name'), onChanged: _onDescriptionChanged),
        ),
        if (isRecurring) SetupRow(label: 'When', child: _buildDayStepper()),
        if (_isSalaryCredit && w?.minimumBalance != null)
          SetupRow(
            label: 'Savings (${budget.monthInfo?.currencySymbol ?? '₹'})',
            labelWidth: 180,
            child: _rowInput(_floorCtrl, '0',
                key: const ValueKey('entry-minimum-balance'),
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                onChanged: (_) => _floorTouched = true),
          ),
      ]),
      if (hasCategory) ...[
        const SizedBox(height: 14),
        Builder(builder: (context) {
          final cats = _categories(budget);
          final pills = [
            ...cats.top,
            if (!_isCustomCategory && !cats.top.contains(_selectedCategory)) _selectedCategory,
            CategoryBook.other,
          ];
          return ChoiceRail<String>(
            key: const ValueKey('entry-category'),
            label: _tagSuggested ? 'Category · suggested' : 'Category',
            value: _isCustomCategory ? CategoryBook.other : _selectedCategory,
            options: [for (final c in pills) RailOption(c, c, key: ValueKey('entry-pick-$c'))],
            onSelected: (picked) => setState(() {
              _categoryTouched = true;
              _tagSuggested = false;
              _isCustomCategory = picked == CategoryBook.other;
              if (!_isCustomCategory) _selectedCategory = picked;
            }),
          );
        }),
        if (_isCustomCategory) ...[
          const SizedBox(height: 8),
          SetupGroup(children: [
            SetupRow(label: 'Category', child: _rowInput(_customCategoryCtrl, 'Name it, e.g. Gym', key: const ValueKey('entry-custom-category'))),
          ]),
          if (_categories(budget).rest.isNotEmpty) ...[
            const SizedBox(height: 8),
            ChoiceRail<String>(
              key: const ValueKey('entry-other-categories'),
              label: 'Your other categories',
              value: null,
              options: [
                for (final c in _categories(budget).rest) RailOption(c, c, key: ValueKey('entry-other-$c')),
              ],
              onSelected: (picked) => setState(() {
                _categoryTouched = true;
                _isCustomCategory = false;
                _selectedCategory = picked;
                _customCategoryCtrl.clear();
              }),
            ),
          ],
        ],
      ],
      if (_activeType == EntryType.income) ...[
        const SizedBox(height: 14),
        Builder(builder: (context) {
          final sources = _sources(budget);
          final pills = [
            if (_offersSalary) _salary,
            ...sources.top,
            if (!_isCustomSource && _incSource != _salary && _incSource != CategoryBook.other && !sources.top.contains(_incSource)) _incSource,
            CategoryBook.other,
          ];
          void pick(String source) => setState(() {
                _isCustomSource = source == CategoryBook.other;
                _incSource = source;
                _sourceTouched = true;
                _sourceSuggested = false;
                if (source == _salary && w != null) _prefillSalary(w);
              });
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
            ChoiceRail<String>(
              key: const ValueKey('entry-source'),
              label: _sourceSuggested ? 'Source · suggested' : 'Source',
              value: _isCustomSource ? CategoryBook.other : _incSource,
              options: [for (final o in pills) RailOption(o, o, key: ValueKey('entry-pick-$o'))],
              onSelected: pick,
            ),
            if (_isCustomSource) ...[
              const SizedBox(height: 8),
              SetupGroup(children: [
                SetupRow(label: 'Source', child: _rowInput(_customSourceCtrl, 'Name it, e.g. Tuition', key: const ValueKey('entry-custom-source'))),
              ]),
              if (sources.rest.isNotEmpty) ...[
                const SizedBox(height: 8),
                ChoiceRail<String>(
                  key: const ValueKey('entry-other-sources'),
                  label: 'Your other sources',
                  value: null,
                  options: [for (final o in sources.rest) RailOption(o, o, key: ValueKey('entry-other-$o'))],
                  onSelected: pick,
                ),
              ],
            ],
          ]);
        }),
      ],
      if (!isGoal) ...[
        const SizedBox(height: 14),
        _accountRail(accountLabel, accounts, _selectedAccountId, (a) {
          _accountType = _kindType(a);
          _selectedAccountId = a.id;
        }, railKey: const ValueKey('entry-account-chip'), keyPrefix: 'entry-acct'),
      ],
      if (!isRecurring) ...[
        const SizedBox(height: 14),
        isGoal ? _wantedByRail() : _dateRail('When'),
      ],
      if (_needsPlace) ...[
        const SizedBox(height: 14),
        _placeRows(budget),
      ],
    ]);
  }

  /// A place was given: take back "Place needed" and its message.
  void _placeGiven() {
    if (!_placeMissing) return;
    _placeMissing = false;
    _formError = null;
  }

  void _setPlace(EntryPlace place) {
    _place = place;
    if (!place.isEmpty) _placeGiven();
    _placeCtrl.text = place.name;
  }

  /// Looks the place up while the amount is typed, so "use current location" is ready.
  void _placeAhead() {
    if (_needsPlace && !_isEditing && _place.isEmpty) PlaceService.prefetch();
  }

  Future<void> _useCurrentLocation() async {
    setState(() => _locating = true);
    try {
      final place = await const PlaceService().current();
      if (mounted) setState(() => _setPlace(place));
    } on PlaceException catch (e) {
      _showError(e.message);
    } catch (_) {
      _showError('Could not get your location. Type the place instead.');
    } finally {
      if (mounted) setState(() => _locating = false);
    }
  }

  /// Place (required for spends and income): type it, tap "use current location", or tap a recent place.
  Widget _placeRows(BudgetProvider budget) {
    final p = context.palette;
    final known = recentPlaces(budget.transactionModels, limit: 50);
    final recent = known
        .where((r) => r.name.toLowerCase() != _place.name.trim().toLowerCase())
        .take(5)
        .toList();
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SetupGroup(children: [
        SetupRow(
          label: _placeMissing ? 'Place needed' : 'Place',
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Flexible(
              child: _rowInput(_placeCtrl, 'Required', key: const ValueKey('entry-place'),
                  // Typing over a GPS name drops its coordinates, unless it is a place used before
                  onChanged: (v) {
                    final had = _place.hasCoordinates;
                    _place = typedPlace(v, known);
                    if (_placeMissing && v.trim().isNotEmpty) {
                      setState(_placeGiven);
                    } else if (had != _place.hasCoordinates) {
                      setState(() {});
                    }
                  }),
            ),
            const SizedBox(width: 4),
            SizedBox(
              width: 44,
              height: 44,
              child: _locating
                  ? Center(child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: p.accent)))
                  : IconButton(
                      key: const ValueKey('entry-place-gps'),
                      tooltip: 'Use current location',
                      icon: Icon(_place.hasCoordinates ? Icons.my_location : Icons.location_searching,
                          size: 20, color: p.accent),
                      onPressed: _useCurrentLocation,
                    ),
            ),
          ]),
        ),
      ]),
      if (recent.isNotEmpty) ...[
        const SizedBox(height: 8),
        ChoiceRail<String>(
          key: const ValueKey('entry-recent-places'),
          label: 'Recent places',
          value: null,
          options: [for (final r in recent) RailOption(r.name, r.name, key: ValueKey('entry-place-${r.name}'))],
          onSelected: (name) => setState(() => _setPlace(recent.firstWhere((r) => r.name == name))),
        ),
      ],
    ]);
  }

  String _kindType(Account a) => switch (a.kind) {
        AccountKind.wallet => 'wallet',
        AccountKind.creditCard => 'credit_card',
        _ => 'bank',
      };

  /// Accounts as one-tap pills; [onPick] runs inside setState.
  Widget _accountRail(String label, List<Account> accounts, String? selectedId, void Function(Account) onPick,
          {required Key railKey, required String keyPrefix, Widget? action}) =>
      ChoiceRail<String>(
        key: railKey,
        label: label,
        value: selectedId,
        action: action,
        options: [
          for (final a in accounts)
            RailOption(a.id, a.name.isEmpty ? 'Account' : a.name,
                key: ValueKey('$keyPrefix-${a.id}'),
                icon: switch (a.kind) {
                  AccountKind.wallet => Icons.account_balance_wallet_outlined,
                  AccountKind.creditCard => Icons.credit_card,
                  _ => Icons.account_balance_outlined,
                }),
        ],
        onSelected: (id) => setState(() => onPick(accounts.firstWhere((a) => a.id == id))),
      );

  Widget _wantedByRail() {
    final t = _today;
    final presets = {'No date': null, 'In 3 months': DateTime(t.year, t.month + 3, t.day), 'In 6 months': DateTime(t.year, t.month + 6, t.day)};
    final preset = presets.entries.where((e) => e.value == _goalDate).firstOrNull;
    final custom = preset == null ? formatDisplayDate(_formatDateYmd(_goalDate!), includeWeekday: false) : null;
    return ChoiceRail<String>(
      label: 'Wanted by',
      value: preset?.key,
      options: [for (final name in presets.keys) RailOption(name, name, key: ValueKey('entry-goal-$name'))],
      onSelected: (name) => setState(() => _goalDate = presets[name]),
      trailing: [
        RailChip(
          key: const ValueKey('entry-goal-date'),
          icon: Icons.event_outlined,
          label: custom ?? 'Other…',
          semanticsLabel: 'Wanted by: ${custom ?? 'pick another date'}',
          selected: custom != null,
          onTap: () async {
            final start = _goalDate == null || _goalDate!.isBefore(t) ? t : _goalDate!;
            final picked = await showAppDatePicker(context, start, firstDate: t);
            if (picked != null) setState(() => _goalDate = DateTime(picked.year, picked.month, picked.day));
          },
        ),
      ],
    );
  }

  /// Today / Yesterday (or Tomorrow for a plan) as pills, and "Other…" for
  /// the calendar, which then shows the picked date.
  Widget _dateRail(String label) {
    final t = _today;
    final logged = _activeType != EntryType.item;
    final presets = logged
        ? [t, DateTime(t.year, t.month, t.day - 1), DateTime(t.year, t.month, t.day - 2)]
        : [t, DateTime(t.year, t.month, t.day + 1)];
    final sel = DateTime(_selectedDate.year, _selectedDate.month, _selectedDate.day);
    final custom = !presets.contains(sel);
    void set(DateTime d) {
      _selectedDate = d;
      _dayCtrl.text = '${d.day}';
    }

    return ChoiceRail<DateTime>(
      label: label,
      value: sel,
      options: [
        for (final d in presets)
          RailOption(d, EntrySummaryChips.dateLabel(d), key: ValueKey('entry-date-${d.difference(t).inDays}')),
      ],
      onSelected: (d) => setState(() => set(d)),
      trailing: [
        RailChip(
          key: const ValueKey('entry-date-chip'),
          icon: Icons.event_outlined,
          label: custom ? EntrySummaryChips.dateLabel(sel) : 'Other…',
          semanticsLabel: '$label: ${custom ? EntrySummaryChips.dateLabel(sel) : 'pick another date'}',
          selected: custom,
          onTap: () async {
            final picked = await _pickEntryDate();
            if (picked != null) setState(() => set(picked));
          },
        ),
      ],
    );
  }

  /// From picked the account in To: To becomes the first other account, a bank
  /// when the money leaves a wallet.
  void _keepDestApart(BudgetProvider budget) {
    if (_destAccountId != _sourceAccountId) return;
    final banks = budget.bankAccountModels, wallets = budget.walletModels;
    final fromWallet = wallets.any((w) => w.id == _sourceAccountId);
    final other = [...(fromWallet ? banks : wallets), ...banks, ...wallets].where((a) => a.id != _sourceAccountId).firstOrNull;
    _destAccountId = other?.id;
    _destAccountType = other == null ? 'bank' : _kindType(other);
  }

  /// Move form: note, then From and When as one-tap rails.
  Widget _buildMoveRows(BudgetProvider budget) {
    final label = _moveTarget == 'card' ? 'Pay from' : 'From';
    return Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SetupGroup(children: [
        SetupRow(label: 'Note', child: _rowInput(_nameCtrl, 'Optional', key: const ValueKey('entry-name'))),
      ]),
      const SizedBox(height: 14),
      _accountRail(label, [...budget.bankAccountModels, ...budget.walletModels], _sourceAccountId, (a) {
        _sourceAccountType = _kindType(a);
        _sourceAccountId = a.id;
        _keepDestApart(budget);
      }, railKey: const ValueKey('move-from'), keyPrefix: 'move-from'),
      const SizedBox(height: 14),
      _dateRail('When'),
    ]);
  }

  /// "To" as a rail, with web's Invert on its caption line.
  Widget _buildMoveTo(BudgetProvider budget) => _accountRail(
        'To',
        // The account the money leaves is not a place to move it to
        [...budget.bankAccountModels, ...budget.walletModels].where((a) => a.id != _sourceAccountId).toList(),
        _destAccountId,
        (a) {
          _destAccountType = _kindType(a);
          _destAccountId = a.id;
        },
        railKey: const ValueKey('move-to'),
        keyPrefix: 'move-to',
        action: TextButton.icon(
          key: const ValueKey('move-invert'),
          style: TextButton.styleFrom(visualDensity: VisualDensity.compact),
          onPressed: () => setState(() {
            final t = _sourceAccountType, id = _sourceAccountId;
            _sourceAccountType = _destAccountType;
            _sourceAccountId = _destAccountId;
            _destAccountType = t;
            _destAccountId = id;
          }),
          icon: const Icon(Icons.swap_vert, size: 16),
          label: const Text('Swap'),
        ),
      );

  /// The saved spend being edited is already out of [accountId]'s balance.
  int _savedSpendIn(String? accountId) {
    final t = widget.initialTransaction;
    if (_activeType != EntryType.transaction || t == null || t.isPlanned || t.accountId != accountId) return 0;
    return t.amount;
  }

  DateTime get _today {
    final n = DateTime.now();
    return DateTime(n.year, n.month, n.day);
  }

  /// Spends, income and moves can't be dated after today; a one-time plan can't be before it.
  Future<DateTime?> _pickEntryDate() {
    final logged = _activeType == EntryType.transaction || _activeType == EntryType.income || _activeType == EntryType.transfer;
    final plan = _activeType == EntryType.item;
    return showAppDatePicker(context, _selectedDate,
        firstDate: plan ? _today : null, lastDate: logged ? _today : null);
  }

  /// The date the entry had before editing ('' for a new entry).
  String get _originalDate {
    final t = widget.initialTransaction;
    if (t == null) return '';
    final raw = t.isPlanned ? t.dueDate : t.date;
    return raw.length >= 10 ? raw.substring(0, 10) : raw;
  }

  String? _dateRuleError(String dateStr, bool isRecurring) {
    if (dateStr == _originalDate) return null;
    final day = DateTime(_selectedDate.year, _selectedDate.month, _selectedDate.day);
    if ((_activeType == EntryType.transaction || _activeType == EntryType.income) && day.isAfter(_today)) {
      return "A spend or income can't be dated in the future.";
    }
    if (_activeType == EntryType.item && !isRecurring && day.isBefore(_today)) {
      return "A planned payment can't be dated in the past.";
    }
    return null;
  }

  Widget _buildDayStepper() {
    final p = context.palette;
    final day = (int.tryParse(_dayCtrl.text) ?? 1).clamp(1, 31);
    void set(int d) => setState(() => _dayCtrl.text = '${d.clamp(1, 31)}');
    return Semantics(
      label: 'Day of month (1 - 31)',
      value: '$day',
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        IconButton(
          key: const ValueKey('entry-day-minus'),
          tooltip: 'Earlier day',
          onPressed: day > 1 ? () => set(day - 1) : null,
          icon: const Icon(Icons.remove, size: 18),
        ),
        SizedBox(
          width: 64,
          child: Text('Day $day', key: const ValueKey('entry-day'), textAlign: TextAlign.center,
              style: AppTypography.inter(fontSize: 16, fontWeight: FontWeight.w600, color: p.text)),
        ),
        IconButton(
          key: const ValueKey('entry-day-plus'),
          tooltip: 'Later day',
          onPressed: day < 31 ? () => set(day + 1) : null,
          icon: const Icon(Icons.add, size: 18),
        ),
      ]),
    );
  }

  Widget _buildNoAccounts() {
    final p = context.palette;
    return Container(
      key: const ValueKey('entry-no-accounts'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: p.warn.withAlpha(24),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: p.warn.withAlpha(90)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Bank Account Required', style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w700, color: p.warnInk)),
        const SizedBox(height: 4),
        Text('You must register a bank account before recording transactions.',
            style: AppTypography.inter(fontSize: 12, color: p.textSecondary)),
        const SizedBox(height: 8),
        TextButton(
          key: const ValueKey('entry-add-bank'),
          onPressed: () => showAccountForm(context, isBank: true),
          child: const Text('+ Add bank account'),
        ),
      ]),
    );
  }

  /// What each field shows, for the "Changing: …" line while editing.
  Map<String, String> _editValues(BudgetProvider budget) {
    final amt = toMinorUnits(num.tryParse(_amountCtrl.text) ?? 0);
    final recurring = _activeType == EntryType.item && _itemType == 'recurring';
    if (_isInvest) return {'Amount': formatCurrency(amt), 'Note': _nameCtrl.text.trim()};
    return {
      'Amount': formatCurrency(amt),
      if (_activeType != EntryType.goal) ...{
        (recurring ? 'Day' : 'Date'): recurring ? _dayCtrl.text : EntrySummaryChips.dateLabel(_selectedDate),
        'Account': budget.accountById(_selectedAccountId)?.name ?? '',
      },
      'Name': _nameCtrl.text.trim(),
      if (_needsPlace) 'Place': _place.name.trim(),
      if (_activeType == EntryType.transaction || _activeType == EntryType.item)
        'Category': _categoryFor(budget),
      if (_activeType == EntryType.income) 'Source': _sourceFor(budget),
      if (_activeType == EntryType.transaction) 'Type': _txType == 'income' ? 'Refund' : 'Spend',
      if (_activeType == EntryType.item) ...{
        'Repeat': recurring ? 'Monthly' : 'One-time',
        if (recurring) 'Rollover': _isFixed ? 'Fixed' : 'Variable',
      },
      if (_activeType == EntryType.goal) ...{
        'Priority': const ['High', 'Medium', 'Low'][_goalPriority.clamp(0, 2)],
        'Wanted by': _goalDate == null ? 'No date' : _formatDateYmd(_goalDate!),
      },
    };
  }

  Widget _buildEditSummary(BudgetProvider budget) {
    final p = context.palette;
    final kind = _activeType == EntryType.item
        ? 'planned bill'
        : (_activeType == EntryType.income ? 'income' : (_activeType == EntryType.goal ? 'goal' : (_isInvest ? 'entry' : 'spend')));
    final canConvert = widget.initialTransaction != null &&
        (_activeType == EntryType.transaction || _activeType == EntryType.income);
    return AnimatedBuilder(
      animation: Listenable.merge([_amountCtrl, _nameCtrl, _placeCtrl, _customCategoryCtrl, _customSourceCtrl, _dayCtrl]),
      builder: (context, _) {
        final now = _editValues(budget);
        final before = _editSnapshot ?? now;
        final changes = [
          for (final e in now.entries)
            if (before.containsKey(e.key) && before[e.key] != e.value) (e.key, before[e.key]!, e.value),
        ];
        String dash(String s) => s.isEmpty ? '—' : s;
        return Padding(
          padding: const EdgeInsets.only(top: 14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(
              changes.isEmpty
                  ? 'No changes yet'
                  : 'Changing: ${changes.map((c) => '${c.$1} ${dash(c.$2)} → ${dash(c.$3)}').join(' · ')}',
              key: const ValueKey('entry-edit-summary'),
              style: AppTypography.inter(fontSize: 12, color: p.textSecondary),
            ),
            if (!_confirmDelete)
              Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                if (canConvert)
                  TextButton(
                    key: const ValueKey('entry-change-type'),
                    onPressed: () => setState(() => _showConvert = !_showConvert),
                    child: const Text('Change type'),
                  ),
                TextButton(
                  key: const ValueKey('entry-delete'),
                  onPressed: () => setState(() => _confirmDelete = true),
                  style: TextButton.styleFrom(foregroundColor: p.badInk),
                  child: const Text('Delete'),
                ),
              ]),
            if (canConvert && _showConvert && !_confirmDelete)
              _inlineConfirm(
                key: const ValueKey('entry-convert-menu'),
                text: 'Change this $kind to:',
                hint: 'The $kind is replaced once the new entry is saved.',
                actions: [
                  for (final (target, label) in const [
                    (EntryType.transaction, 'Spend'),
                    (EntryType.income, 'Income'),
                    (EntryType.transfer, 'Move'),
                  ])
                    if (target != _activeType)
                      OutlinedButton(onPressed: () => _convertTo(budget, target), child: Text(label)),
                  if (_activeType == EntryType.transaction && _txType != 'income' && widget.initialTransaction!.isSuccessful)
                    OutlinedButton(
                      key: const ValueKey('entry-convert-invest'),
                      onPressed: () => _convertTo(budget, EntryType.invest),
                      child: const Text('Investment'),
                    ),
                ],
              ),
            if (_confirmDelete)
              _inlineConfirm(
                key: const ValueKey('entry-delete-confirm'),
                text: 'Delete this $kind? This can\'t be undone.',
                actions: [
                  OutlinedButton(onPressed: () => setState(() => _confirmDelete = false), child: const Text('Keep')),
                  FilledButton(
                    key: const ValueKey('entry-delete-confirm-btn'),
                    style: FilledButton.styleFrom(backgroundColor: p.badInk),
                    onPressed: _deleting ? null : () => _deleteEntry(budget),
                    child: Text(_deleting ? 'Deleting…' : 'Delete'),
                  ),
                ],
              ),
          ]),
        );
      },
    );
  }

  /// The sheet stays below the status bar, also with the keyboard open. The
  /// sheet's own MediaQuery has the top inset removed, so ask the view.
  /// A new entry can change its kind; an edit and a goal stay as they are, as tall as their form.
  bool get _isSteady => !_isEditing && widget.initialType != EntryType.goal;

  double _steadyHeight(BuildContext context) => math.min(760, _maxHeight(context));

  double _maxHeight(BuildContext context) {
    final view = View.of(context);
    final height = MediaQuery.sizeOf(context).height;
    final room = height - MediaQuery.viewInsetsOf(context).bottom - view.viewPadding.top / view.devicePixelRatio - 8;
    return math.max(0, math.min(height * 0.92, room));
  }

  Widget _inlineConfirm({required Key key, required String text, String? hint, required List<Widget> actions}) {
    final p = context.palette;
    // Opens below the last row, so scroll it into view
    return RevealOnShow(
      child: Container(
      key: key,
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(10)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(text, style: AppTypography.inter(fontSize: 13, color: p.text)),
        const SizedBox(height: 8),
        Wrap(spacing: 8, runSpacing: 8, children: actions),
        if (hint != null) ...[
          const SizedBox(height: 6),
          Text(hint, style: AppTypography.inter(fontSize: 11, color: p.textMuted)),
        ],
      ]),
      ),
    );
  }

  Future<void> _deleteEntry(BudgetProvider budget) async {
    setState(() => _deleting = true);
    try {
      if (widget.initialGoal != null) {
        await budget.deleteGoal(_editId);
      } else {
        await budget.deleteTransaction(_editId);
      }
      Haptics.confirm();
      if (mounted) Navigator.pop(context);
    } catch (_) {
      if (!mounted) return;
      _showError('Could not delete. Please try again.');
      setState(() => _confirmDelete = false);
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  /// Change type: reopen the sheet on the new tab with the same values; the
  /// original is deleted only once the new entry saves (as on web).
  void _convertTo(BudgetProvider budget, EntryType target) {
    final original = widget.initialTransaction!;
    final carry = EntryCarry(
      amountText: _amountCtrl.text.trim(),
      date: _selectedDate,
      note: _nameCtrl.text.trim(),
      accountType: _accountType,
      accountId: _selectedAccountId,
      category: _activeType == EntryType.income
          ? _sourceFor(budget)
          : _categoryFor(budget),
      place: _place,
    );
    final navigator = Navigator.of(context);
    navigator.pop();
    showModalBottomSheet<void>(
      context: navigator.context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      // An investment keeps the entry itself and links it
      builder: (_) => target == EntryType.invest
          ? UnifiedEntryModal(initialType: target, initialTransaction: original)
          : UnifiedEntryModal(initialType: target, carry: carry, replaces: original),
    );
  }

  Widget _buildFooter(BudgetProvider budget, bool noAccounts) {
    final isPlan = _activeType == EntryType.item;
    final blocked = noAccounts && _activeType != EntryType.transfer && _activeType != EntryType.goal;
    final isRefund = _activeType == EntryType.transaction && _txType == 'income';
    return Row(
      children: [
        if (isPlan && !_isEditing)
          Flexible(
            child: TextButton(
              key: const ValueKey('entry-already-paid'),
              onPressed: () => _switchForm(() => _activeType = EntryType.transaction),
              child: const Text('Already paid?', overflow: TextOverflow.ellipsis),
            ),
          )
        else if (_canAddAnother)
          Flexible(
            child: TextButton(
              key: const ValueKey('save-add-another'),
              onPressed: _submitting || noAccounts ? null : () => _handleSubmit(again: true),
              child: const Text('Add another', overflow: TextOverflow.ellipsis),
            ),
          )
        else
          const Spacer(),
        if ((isPlan && !_isEditing) || _canAddAnother) const Spacer(),
        EntrySubmit(
          key: const ValueKey('entry-primary'),
          label: _sheetAction(budget),
          positive: isRefund,
          onPressed: _submitting || blocked ? null : () => _handleSubmit(),
        ),
      ],
    );
  }

  /// One assist at a time: planned bill > duplicate salary > someone else's money.
  Widget _buildAssist(BudgetProvider budget, MonthInfo? month, bool isDark) {
    final amount = toMinorUnits(num.tryParse(_amountCtrl.text) ?? 0);
    final description = _nameCtrl.text;
    final navigator = Navigator.of(context);

    Widget banner(String key, String message, List<Widget> actions, {bool warn = false}) => Container(
          key: ValueKey(key),
          margin: const EdgeInsets.only(top: 12),
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: warn ? context.palette.warn.withAlpha(25) : context.palette.accent.withAlpha(20),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: warn ? context.palette.warn.withAlpha(90) : context.palette.accent.withAlpha(70)),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(message, style: const TextStyle(fontSize: 13, height: 1.35)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, children: actions),
          ]),
        );

    // A spend that pays a planned bill
    if (_activeType == EntryType.transaction && _txType == 'expense' && !_dismissedAssists.contains('bill')) {
      final planned = budget.transactionModels.where((t) => t.isPlanned).toList();
      final bill = findBillMatch(planned, amount: amount, description: description, today: _formatDateYmd(DateTime.now()));
      if (bill != null) {
        return banner('assist-bill', 'Paying ${bill.name.isEmpty ? 'a planned bill' : bill.name} (${formatCurrency(bill.displayAmount)})?', [
          TextButton(onPressed: () => setState(() => _dismissedAssists.add('bill')), child: const Text('No')),
          FilledButton(
            onPressed: () {
              final rootContext = navigator.context;
              navigator.pop();
              showModalBottomSheet(
                context: rootContext,
                isScrollControlled: true,
                backgroundColor: Colors.transparent,
                builder: (_) => MarkPaidModal(transaction: bill),
              );
            },
            child: const Text('Yes, mark it paid'),
          ),
        ]);
      }
    }

    // Salary already in the plan
    if (_activeType == EntryType.income && !_isSalaryCredit && !_dismissedAssists.contains('salary')) {
      final salary = detectDuplicateSalary(description: description, amount: amount, month: month);
      if (salary != null) {
        return banner(
          'assist-salary',
          'Your ${formatCurrency(salary.amount)} salary${salary.date != null ? ' on ${salary.date}' : ''} is already in the plan. Logging it here counts it twice.',
          [
            TextButton(onPressed: () => setState(() => _dismissedAssists.add('salary')), child: const Text("It's extra income")),
            FilledButton(
              onPressed: () {
                final rootContext = navigator.context;
                navigator.pop();
                showModalBottomSheet(
                  context: rootContext,
                  isScrollControlled: true,
                  backgroundColor: Colors.transparent,
                  builder: (_) => const SalarySafelineModal(),
                );
              },
              child: const Text('Update salary instead'),
            ),
          ],
          warn: true,
        );
      }
    }

    // Someone else's money
    if (!_dismissedAssists.contains('person')) {
      final flow = _activeType == EntryType.income || _txType == 'income' ? 'in' : 'out';
      final hint = detectPersonHint(description: description, flow: flow, funds: _personFunds);
      if (hint != null) {
        final action = hint.action;
        final who = hint.personName.isEmpty ? 'someone' : hint.personName;
        final possessive = who == 'someone' ? "someone's" : "$who's";
        final question = {
          'hold': 'Is this $possessive money to keep?',
          'repaid': 'Is $who paying back money you lent?',
          'lend': 'Lending this to $who?',
          'return': 'Giving back $possessive money?',
        }[action]!;
        return banner('assist-person', "$question It wouldn't count as ${flow == 'in' ? 'income' : 'spending'}.", [
          TextButton(onPressed: () => setState(() => _dismissedAssists.add('person')), child: const Text('No')),
          FilledButton(
            onPressed: () => _switchForm(() {
              final fund = hint.fund;
              _personAction = action;
              _personFundId = fund?.id;
              _personName = fund == null ? hint.personName : '';
              _sourceAccountId = _selectedAccountId ?? _sourceAccountId;
              _activeType = EntryType.transfer;
              _moveTarget = 'person';
            }),
            child: Text('Track as ${action == 'hold' || action == 'return' ? 'held' : 'lent'}'),
          ),
        ]);
      }
    }
    return const SizedBox.shrink();
  }

  bool get _canAddAnother =>
      !_isEditing &&
      widget.onSubmit == null &&
      (_activeType == EntryType.transaction || _activeType == EntryType.income || _activeType == EntryType.item);

  bool get _isPersonMove => _activeType == EntryType.transfer && _moveTarget == 'person';


  SimulatedCard? _selectedCard(BudgetProvider budget) {
    for (final c in budget.simulatedCards) {
      if (c.account.id == _cardId) return c;
    }
    return null;
  }

  /// Move's targets, in tap order: between my accounts, pay a card (only with
  /// cards), to a person. Tapping the active Move tab moves to the next one.
  List<(String, String)> _moveOptions(BudgetProvider budget) => [
        ('account', 'Transfer'),
        if (budget.simulatedCards.isNotEmpty) ('card', 'Pay card'),
        if (widget.onSubmit == null) ('person', 'Person'),
      ];

  void _setMoveTarget(BudgetProvider budget, String v) {
    _moveTarget = v;
    if (v == 'card') _cardId ??= budget.simulatedCards.first.account.id;
    if (v == 'account') _keepDestApart(budget);
  }

  Widget _footerBar(Widget child, bool isDark) => Container(
        margin: _sides.copyWith(top: 8),
        padding: const EdgeInsets.only(top: 10),
        decoration: BoxDecoration(
          border: Border(top: BorderSide(color: isDark ? AppColors.darkBorder : AppColors.lightBorder)),
        ),
        child: SafeArea(top: false, child: child),
      );

  /// The kinds of entry the switcher offers, in its order.
  List<EntryType> get _types => [
        EntryType.transaction,
        EntryType.income,
        if (widget.onSubmit == null) EntryType.item,
        EntryType.transfer,
        if (widget.onSubmit == null) EntryType.invest,
      ];

  /// Which form is shown, in the switcher's order: a higher one comes in from the right.
  int _page(BudgetProvider budget) =>
      switch (_activeType) { EntryType.transfer => 100 + _moveIndex(budget), EntryType.invest => 200, _ => _types.indexOf(_activeType) };

  int _moveIndex(BudgetProvider budget) {
    final i = _moveOptions(budget).indexWhere((o) => o.$1 == _moveTarget);
    return i < 0 ? 0 : i;
  }

  Widget _buildSwitcher(BudgetProvider budget) {
    final moves = _moveOptions(budget);
    final moving = _activeType == EntryType.transfer;
    return Switcher(
      index: _types.indexOf(_activeType),
      onTap: (i) => _pickType(budget, _types[i]),
      tabs: [
        for (final type in _types)
          SwitcherTab(
            key: ValueKey('entry-tab-${type.name}'),
            label: switch (type) {
              EntryType.transaction => 'Spend',
              EntryType.income => 'Income',
              EntryType.item => 'Plan',
              EntryType.invest => 'Invest',
              _ => moving ? moves[_moveIndex(budget)].$2 : 'Move',
            },
            icon: switch (type) {
              EntryType.transaction => WebIcons.zap,
              EntryType.income => WebIcons.trendingUp,
              EntryType.item => WebIcons.plus,
              EntryType.invest => WebIcons.target,
              _ => WebIcons.arrowRightLeft,
            },
            steps: type == EntryType.transfer && moving ? moves.length : 0,
            step: _moveIndex(budget),
          ),
      ],
    );
  }

  /// Shows another form from its top, ready for the amount.
  void _switchForm(VoidCallback change) {
    if (_scroll.hasClients) _scroll.jumpTo(0);
    setState(() {
      change();
      _switched = true;
    });
    _amountFocus.requestFocus();
  }

  void _pickType(BudgetProvider budget, EntryType type) {
    _switchForm(() {
      if (type == EntryType.transfer) {
        final options = _moveOptions(budget);
        if (_activeType != type) {
          final ids = [for (final o in options) o.$1];
          _setMoveTarget(budget, _memory?.favouriteChoice('move', ids, 'account') ?? 'account');
        } else if (!_isEditing) {
          _setMoveTarget(budget, nextCycleValue(options, _moveTarget));
        }
      }
      _activeType = type;
      _placeAhead();
      _formError = null;
    });
  }

  String _titleForType(EntryType type) {
    switch (type) {
      case EntryType.transaction:
        return 'Spend';
      case EntryType.income:
        return 'Income';
      case EntryType.item:
        return 'Planned Bill';
      case EntryType.goal:
        return 'Purchase Goal';
      case EntryType.transfer:
        return 'Move';
      case EntryType.invest:
        return 'Investment';
    }
  }

  Future<void> _handleSubmit({bool again = false}) async {
    final budget = context.read<BudgetProvider>();
    _clearError();
    final amt = toMinorUnits(num.tryParse(_amountCtrl.text) ?? 0);
    final isRecurring = _activeType == EntryType.item && _itemType == 'recurring';
    final day = isRecurring ? (int.tryParse(_dayCtrl.text) ?? 1) : _selectedDate.day;
    final dateStr = _formatDateYmd(_selectedDate);
    final typedCategory = _categoryFor(budget);
    final name = resolveEntryName(_nameCtrl.text, typedCategory, _titleForType(_activeType));

    if (amt <= 0) {
      _showError('Enter an amount above zero.');
      return;
    }
    final dateError = _dateRuleError(dateStr, isRecurring);
    if (dateError != null) {
      _showError(dateError);
      return;
    }
    // Every spend and income carries a place (salary credits go through the salary flow)
    if (_needsPlace && !_isSalaryCredit && !widget.placeOptional && _place.isEmpty) {
      setState(() => _placeMissing = true);
      _showError('Add a place: type it, pick a recent one or use your location.');
      return;
    }

    setState(() => _submitting = true);

    try {
      final isWallet = _accountType == 'wallet';
      final cat = _categoryFor(budget);

      if (_activeType == EntryType.income) {
        if (_selectedAccountId == null) {
          _showError('Choose the account the money came into.');
          setState(() => _submitting = false);
          return;
        }

        if (_isSalaryCredit) {
          final w = _salaryWindow;
          if (w != null && !w.allows(dateStr)) {
            _showError(w.canLog
                ? 'The salary date must be between ${formatDisplayDate(w.opensOn, includeWeekday: false)} and today.'
                : w.message);
            setState(() => _submitting = false);
            return;
          }
          await budget.creditSalary(
            amount: amt,
            bankAccountId: _selectedAccountId,
            date: dateStr,
            late: w?.isLate ?? false,
            year: w?.year,
            month: w?.month,
            safetyFloor: _floorTouched && _floorCtrl.text.trim().isNotEmpty ? toMinorUnits(num.tryParse(_floorCtrl.text.trim()) ?? 0) : null,
          );
          if (!mounted) return;
          final messenger = ScaffoldMessenger.of(context);
          Navigator.pop(context);
          messenger.showSnackBar(const SnackBar(content: Text('Salary logged')));
          return;
        }
        final incNote = _nameCtrl.text.trim();
        final source = _sourceFor(budget);
        if (_isCustomSource && CategoryBook.isSalary(source)) {
          _showError(_offersSalary ? 'Choose Salary above.' : _salaryWindow!.message);
          setState(() => _submitting = false);
          return;
        }
        await _saveTx(budget, label: incNote.isNotEmpty ? incNote : '$source income', {
          'amount': amt,
          'isIncome': true,
          'tag': source,
          'category': source,
          'note': incNote,
          'description': incNote.isNotEmpty ? incNote : '$source Inflow',
          'date': dateStr,
          'day': _selectedDate.day,
          'type': 'income',
          'accountType': isWallet ? 'wallet' : 'bank',
          if (!isWallet) 'bankAccountId': _selectedAccountId,
          if (isWallet) 'walletId': _selectedAccountId,
          ..._place.toPayload(),
        });
      } else if (_activeType == EntryType.transaction) {
        // "Credit / Refund" is a refund: a negative spend (as on web and per the server),
        // not income, so it reduces spending in its category instead of inflating income
        final isRefund = _txType == 'income';
        // Refunds linked to one spend can't add up to more than was paid
        final linked = isRefund ? _linkedSpend(budget) : null;
        if (linked != null && amt > _refundRemaining(budget, linked)) {
          final left = _refundRemaining(budget, linked);
          final spendName = linked.name.isEmpty ? 'this spend' : linked.name;
          _showError(left > 0
              ? 'Only ${formatCurrency(left)} of $spendName is left to refund.'
              : '$spendName is already fully refunded.');
          setState(() => _submitting = false);
          return;
        }
        await _saveTx(budget, label: name, {
          'description': name,
          'amount': isRefund ? -amt : amt,
          'day': day,
          'date': dateStr,
          'type': 'expense',
          'isIncome': false,
          if (isRefund) 'isRefund': true,
          if (isRefund && _refundTargetId != null && !_isEditing) 'refundTargetTransactionId': _refundTargetId,
          'category': cat.isNotEmpty ? cat : 'Other',
          'tag': cat.isNotEmpty ? cat : 'Other',
          if (_selectedAccountId != null) ...{
            'accountId': _selectedAccountId,
            'accountType': _accountType == 'credit_card' ? 'credit_card' : (isWallet ? 'wallet' : 'bank'),
            if (!isWallet && _accountType != 'credit_card') 'bankAccountId': _selectedAccountId,
            if (isWallet) 'walletId': _selectedAccountId,
          },
          ..._place.toPayload(),
        });
      } else if (_activeType == EntryType.item) {
        await _saveItem(budget, {
          'name': name,
          'amount': amt,
          'day': day,
          'dayOfMonth': isRecurring ? day : null,
          'date': isRecurring ? null : dateStr,
          'type': _itemType,
          'category': cat.isNotEmpty ? cat : 'Other',
          'isFixed': isRecurring ? _isFixed : true,
          if (_selectedAccountId != null) ...{
            'accountType': isWallet ? 'wallet' : 'bank',
            if (!isWallet) 'bankAccountId': _selectedAccountId,
            if (isWallet) 'walletId': _selectedAccountId,
          },
        });

      } else if (_activeType == EntryType.goal) {
        await _saveGoal(budget, {
          'name': name,
          'targetAmount': amt,
          'priority': _goalPriority,
          'targetDate': _goalDate == null ? null : _formatDateYmd(_goalDate!),
        });
      } else if (_activeType == EntryType.transfer) {
        final toCard = _moveTarget == 'card';
        final srcId = _sourceAccountId;
        final dstId = toCard ? _cardId : _destAccountId;
        final isSrcWallet = _sourceAccountType == 'wallet';
        final isDstWallet = !toCard && _destAccountType == 'wallet';

        if (srcId == null || dstId == null || (!toCard && srcId == dstId && _sourceAccountType == _destAccountType)) {
          _showError(toCard ? 'Choose the account to pay from and the card to pay.' : 'Choose two different accounts.');
          setState(() => _submitting = false);
          return;
        }

        final transfer = _withReplaced({
          'sourceType': isSrcWallet ? 'wallet' : 'bank',
          'sourceBankAccountId': isSrcWallet ? null : srcId,
          'sourceWalletId': isSrcWallet ? srcId : null,
          'sourceAccountId': srcId,
          // Paying a card is a transfer into the card (ADR 0070)
          'destinationType': toCard ? 'credit_card' : (isDstWallet ? 'wallet' : 'bank'),
          'destinationAccountId': dstId,
          'destinationBankAccountId': toCard || isDstWallet ? null : dstId,
          'destinationWalletId': isDstWallet ? dstId : null,
          'amount': amt,
          'date': dateStr,
          'note': _nameCtrl.text.trim().isNotEmpty
              ? _nameCtrl.text.trim()
              // No description stays empty, as on web: the last category used isn't about a transfer
              : (toCard ? '${_selectedCard(budget)?.account.name ?? 'Card'} bill' : ''),
        });
        await (widget.onSubmit != null ? widget.onSubmit!(transfer) : budget.addTransfer(transfer));
      }


      Haptics.confirm();
      // Remember the account (and the category for this description) for next time
      final memory = _memory ?? await EntryMemory.load();
      // An edit teaches the category model too: that is how a wrong category is corrected
      if ((_activeType == EntryType.transaction && _txType != 'income') || _activeType == EntryType.item) {
        CategoryLearner.teach(_nameCtrl.text, cat);
      }
      if (_activeType == EntryType.income) CategoryLearner.teachIncome(_nameCtrl.text, _sourceFor(budget));
      if (_isEditing) {
        if (mounted) Navigator.pop(context);
        return;
      }
      if (_activeType == EntryType.income) await memory.rememberSourceUse(_sourceFor(budget));
      if (_activeType == EntryType.transfer) {
        await memory.rememberAccount('transfer', _sourceAccountType, _sourceAccountId);
      } else {
        await memory.rememberAccount(_activeType.name, _accountType, _selectedAccountId);
      }
      if ((_activeType == EntryType.transaction || _activeType == EntryType.item) && _nameCtrl.text.trim().isNotEmpty && cat.isNotEmpty) {
        await memory.rememberCategory(_nameCtrl.text, cat);
      }
      if (_activeType == EntryType.transaction || _activeType == EntryType.item) await memory.rememberCategoryUse(cat);
      if (_activeType == EntryType.item) {
        await memory.rememberChoice('repeat', _itemType);
        if (_itemType == 'recurring') await memory.rememberChoice('fixed', '$_isFixed');
      }
      if (_activeType == EntryType.transfer) await memory.rememberChoice('move', _moveTarget);

      if (!mounted) return;
      if (again && _canAddAnother) {
        // Keep the tab, date and account; clear what changes per entry
        setState(() {
          _sessionCount += 1;
          _sessionTotal += amt;
          _amountCtrl.clear();
          _nameCtrl.clear();
          _setPlace(EntryPlace.none);
          _customCategoryCtrl.clear();
          _isCustomCategory = false;
          _categoryTouched = false;
          _tagSuggested = false;
          _selectedCategory = _categories(budget).top.firstOrNull ?? 'Food';
          _customSourceCtrl.clear();
          _isCustomSource = false;
          _sourceTouched = false;
          _sourceSuggested = false;
          _startSource(budget);
        });
        _amountFocus.requestFocus();
      } else {
        Navigator.pop(context);
      }
    } catch (e) {
      _showError('Couldn\u2019t save this: $e');
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }
}
