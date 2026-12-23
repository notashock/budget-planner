import 'package:flutter_test/flutter_test.dart';

import 'helpers/fixture_budget.dart';

void main() {
  test('an archived account is named on entries but never offered', () async {
    final budget = await FixtureBudget().load(edit: (f) {
      (f['month_detail'] as Map)['archivedAccounts'] = [
        {'id': 'old', 'name': 'Travel cash', 'type': 'wallet', 'isArchived': true},
      ];
    });
    expect(budget.accountNamesById['old'], 'Travel cash');
    expect(budget.accountForEntry('old')?.name, 'Travel cash');
    expect(budget.accountById('old'), isNull);
    expect(budget.walletModels.map((w) => w.id), isNot(contains('old')));
  });

  test('without a month, archived accounts stay out of the lists', () async {
    final fb = FixtureBudget()..monthMissing = true;
    final budget = await fb.load(edit: (f) {
      f['accounts_wallet'] = [
        ...f['accounts_wallet'] as List,
        {'id': 'old', 'name': 'Travel cash', 'type': 'wallet', 'isArchived': true},
      ];
    });
    expect(budget.accountNamesById['old'], 'Travel cash');
    expect(budget.walletModels.map((w) => w.id), isNot(contains('old')));
  });
}
