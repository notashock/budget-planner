import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../engine/daily_brief.dart';
import '../models/salary_window.dart' show expectedSalaryDate;
import '../models/simulation.dart';
import '../services/notification_service.dart';
import 'budget_provider.dart';

/// The morning summary, bill and salary reminders: the switches and the morning
/// time (Settings > Notifications), and setting them again whenever the current
/// month's plan loads, so they carry the latest safe-to-spend and bills.
class NotificationProvider extends ChangeNotifier {
  NotificationProvider({NotificationService? service, DateTime Function()? clock})
      : _service = service ?? NotificationService(),
        _clock = clock ?? DateTime.now;

  static const _keyMorning = 'budget_notify_morning';
  static const _keyBills = 'budget_notify_bills';
  static const _keySalary = 'budget_notify_salary';
  static const _keyMorningMinutes = 'budget_notify_morning_minutes';
  static const _keyAsked = 'budget_notify_asked';

  final NotificationService _service;
  final DateTime Function() _clock;

  bool get isSupported => NotificationService.isSupported;
  bool morningOn = true;
  bool billsOn = true;
  bool salaryOn = true;
  int morningMinutes = 8 * 60;

  /// Android's own switch for this app; false until checked.
  bool systemAllowed = true;

  BudgetProvider? _budget;
  SimulationResult? _scheduledFrom;
  Timer? _debounce;

  BriefSettings get settings => BriefSettings(morningOn: morningOn, billsOn: billsOn, salaryOn: salaryOn, morningMinutes: morningMinutes);

  Future<void> init() async {
    if (!isSupported) return;
    final prefs = await SharedPreferences.getInstance();
    morningOn = prefs.getBool(_keyMorning) ?? true;
    billsOn = prefs.getBool(_keyBills) ?? true;
    salaryOn = prefs.getBool(_keySalary) ?? true;
    morningMinutes = prefs.getInt(_keyMorningMinutes) ?? 8 * 60;
    notifyListeners();
  }

  /// Follows [budget]: every new plan for the current cycle sets the notifications again.
  void attach(BudgetProvider budget) {
    _budget?.removeListener(_onBudget);
    _budget = budget;
    budget.addListener(_onBudget);
  }

  @override
  void dispose() {
    _budget?.removeListener(_onBudget);
    _debounce?.cancel();
    super.dispose();
  }

  void _onBudget() {
    final b = _budget;
    if (b == null || !isSupported) return;
    // Signed out: nothing of the last user's should keep showing.
    if (b.simulation == null && b.monthInfo == null && b.lastLoadedAt == null) {
      if (_scheduledFrom != null) {
        _scheduledFrom = null;
        _debounce?.cancel();
        _service.cancelAll();
      }
      return;
    }
    if (identical(b.simulation, _scheduledFrom)) return;
    _debounce?.cancel();
    _debounce = Timer(const Duration(seconds: 2), () => reschedule());
  }

  /// Sets the notifications from the loaded plan, when it is the current cycle.
  Future<void> reschedule({bool askPermission = true}) async {
    final b = _budget;
    if (b == null || !isSupported) return;
    final sim = b.simulation;
    final month = b.monthInfo;
    if (sim == null || month == null) return;
    final now = _clock();
    final period = currentPeriod(month.raw, month.year, month.month);
    final today = _iso(now);
    // Another month is on screen: keep what the current cycle set.
    if (month.isClosed || today.compareTo(period.start) < 0 || today.compareTo(period.end) > 0) return;
    _scheduledFrom = sim;

    if (!morningOn && !billsOn && !salaryOn) return _service.cancelAll();
    if (askPermission) await _askOnce();

    await _service.replaceAll([
      ...planBriefs(
        sim: sim,
        now: now,
        periodEnd: period.end,
        currencySymbol: month.currencySymbol,
        settings: settings,
        showSafeSpend: b.userSettings['incomeMode'] != 'irregular',
        month: month.raw,
      ),
      ...salaryBriefs(
        expectedDate: expectedSalaryDate(month.raw),
        now: now,
        amount: month.incomeAmount,
        currencySymbol: month.currencySymbol,
        settings: settings,
      ),
    ]);
  }

  Future<void> _askOnce() async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getBool(_keyAsked) ?? false) return;
    await prefs.setBool(_keyAsked, true);
    systemAllowed = await _service.requestPermission();
    notifyListeners();
  }

  /// Checks Android's switch for this app (Settings shows a hint when off).
  Future<void> refreshSystemAllowed() async {
    if (!isSupported) return;
    final ok = await _service.enabled();
    if (ok != systemAllowed) {
      systemAllowed = ok;
      notifyListeners();
    }
  }

  /// Asks Android again (from Settings).
  Future<void> requestPermission() async {
    systemAllowed = await _service.requestPermission();
    notifyListeners();
    if (systemAllowed) await reschedule(askPermission: false);
  }

  Future<void> setMorning(bool on) => _save(() => morningOn = on, (p) => p.setBool(_keyMorning, on));
  Future<void> setBills(bool on) => _save(() => billsOn = on, (p) => p.setBool(_keyBills, on));
  Future<void> setSalary(bool on) => _save(() => salaryOn = on, (p) => p.setBool(_keySalary, on));
  Future<void> setMorningMinutes(int minutes) =>
      _save(() => morningMinutes = minutes, (p) => p.setInt(_keyMorningMinutes, minutes));

  Future<void> _save(void Function() apply, Future<bool> Function(SharedPreferences) persist) async {
    apply();
    notifyListeners();
    await persist(await SharedPreferences.getInstance());
    _scheduledFrom = null;
    await reschedule();
  }
}

String _iso(DateTime d) => '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// The cycle's first and last day (yyyy-mm-dd), as the Plan screen reads them.
({String start, String end}) currentPeriod(Map<String, dynamic> raw, int year, int month) {
  String day(Object? v, String fallback) {
    final s = v?.toString() ?? '';
    return s.length >= 10 ? s.substring(0, 10) : fallback;
  }

  final start = day(raw['startDate'], _iso(DateTime(year, month, 1)));
  final end = day(raw['endDate'], _iso(DateTime(year, month + 1, 0)));
  return (start: start, end: end);
}
