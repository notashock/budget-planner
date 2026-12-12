import 'package:budget_mobile/providers/auth_provider.dart';
import 'package:budget_mobile/providers/user_scope.dart';
import 'package:budget_mobile/services/entry_memory.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'helpers/fixture_budget.dart';

/// Signed-in state a test can switch, without the server.
class _FakeAuth extends AuthProvider {
  Map<String, dynamic>? _who;
  @override
  bool get isAuthenticated => _who != null;
  @override
  Map<String, dynamic>? get user => _who;
  void signInAs(String id) {
    _who = {'id': id, 'email': '$id@example.com'};
    notifyListeners();
  }

  void signOut() {
    _who = null;
    notifyListeners();
  }
}

// Reported from a phone test: after one user signed out and another signed in,
// the first user's credit cards were still listed.
void main() {
  setUp(() => EntryMemory.resetForTest());

  test('signing out clears the loaded month, accounts and cards', () async {
    final budget = await FixtureBudget().load();
    expect(budget.simulatedCards, isNotEmpty, reason: 'the fixture user has cards');
    expect(budget.transactions, isNotEmpty);

    budget.clearForSignOut();

    expect(budget.simulatedCards, isEmpty);
    expect(budget.creditCards, isEmpty);
    expect(budget.transactions, isEmpty);
    expect(budget.bankAccountModels, isEmpty);
    expect(budget.goalModels, isEmpty);
    expect(budget.activeMonth, isNull);
    expect(budget.simulation, isNull);
  });

  test('a month with no card list shows no cards, not the last list', () async {
    final f = FixtureBudget();
    final budget = await f.load();
    expect(budget.simulatedCards, isNotEmpty);

    // The next user's month carries no cards at all
    (f.fixtures['month_detail'] as Map<String, dynamic>)
      ..remove('creditCards')
      ..remove('simulation');
    await budget.refresh();

    expect(budget.simulatedCards, isEmpty);
  });

  test('a user with no month yet does not see the last user\'s cards', () async {
    final f = FixtureBudget();
    final budget = await f.load();
    expect(budget.simulatedCards, isNotEmpty);

    f.monthMissing = true;
    await budget.refresh();

    expect(budget.monthMissing, isTrue);
    expect(budget.simulatedCards, isEmpty);
  });

  test('another user signing in clears the last user\'s data and entry defaults', () async {
    final budget = await FixtureBudget().load();
    final auth = _FakeAuth()..signInAs('user-a');
    final stop = bindUserScope(auth, budget);
    final memory = await EntryMemory.load();
    await memory.rememberAccount('transaction', 'bank', 'account-of-a');
    expect(budget.simulatedCards, isNotEmpty);

    auth.signOut();
    await pumpEventQueue();

    expect(budget.simulatedCards, isEmpty);
    expect(budget.bankAccountModels, isEmpty);
    expect((await EntryMemory.load()).accountFor('transaction'), isNull);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('bp.entryMemory.v1'), isNull);
    stop();
  });
}
