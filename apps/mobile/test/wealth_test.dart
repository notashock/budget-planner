import 'dart:convert';

import 'package:budget_mobile/modals/invest_form.dart';
import 'package:budget_mobile/models/wealth.dart';
import 'package:budget_mobile/providers/budget_provider.dart';
import 'package:budget_mobile/screens/goals_screen.dart';
import 'package:budget_mobile/widgets/app_dock.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';

import 'helpers/fixture_budget.dart';

/// The Wealth tab: balance sheet, next steps and holdings (ADR 0098).
void main() {
  const path = '/api/v1/wealth';

  Map<String, dynamic> recorded() => Map<String, dynamic>.from(fixture('wealth') as Map);

  /// The recorded page, with a card step and a loan step next to its own.
  Map<String, dynamic> withSteps() {
    final page = recorded(), plan = page['plan'] as Map;
    return page
      ..['plan'] = {
        ...plan,
        'steps': [
          {'kind': 'cards', 'title': 'Spend less on cards', 'why': 'Cards take 31% of your income, you keep 10%', 'monthly': 300000, 'lines': []},
          ...plan['steps'] as List,
          {
            'kind': 'loan',
            'title': 'Pay off Laptop loan',
            'why': '14.5% interest a year',
            'monthly': 1600000,
            'lines': [
              {'label': 'Done in', 'text': '3 months'},
            ],
          },
        ],
      };
  }

  Future<FixtureBudget> open(WidgetTester tester, {Object? page, double width = 393}) async {
    tester.view
      ..physicalSize = Size(width, 5000)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final fb = FixtureBudget();
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(() => fb.load(edit: (f) => f[path] = page ?? withSteps()));
    await tester.pumpWidget(ChangeNotifierProvider<BudgetProvider>.value(
      value: fb.budget,
      child: const MaterialApp(home: Scaffold(body: Column(children: [GoalsHeaderActions(), Expanded(child: GoalsScreen())]))),
    ));
    await tester.pumpAndSettle();
    return fb;
  }

  /// The entry sheet's save; writes run on the provider's own queue, outside the test's clock.
  Future<void> save(WidgetTester tester) async {
    await tester.tap(find.byKey(const ValueKey('hl-submit')));
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 200)));
    await tester.pumpAndSettle();
  }

  List<http.Request> loads(FixtureBudget fb) => [for (final r in fb.requests) if (r.method == 'GET' && r.url.path == path) r];

  test('the recorded page parses', () {
    final w = Wealth.fromJson(recorded());
    expect(w.sheet.netWorth, w.sheet.owned - w.sheet.owed);
    expect(w.pattern!.income, 8000000);
    expect(w.steps.map((s) => s.kind), ['trim', 'reserve']);
    final fund = w.emergencyFund!;
    expect((fund.have, fund.target, fund.months, fund.monthsHeld), (3837000, 20400000, 3, 0.5));
    expect(fund.have + fund.left, fund.target);
    expect(fund.lines.last, (label: 'Done in', amount: null, text: '11 months', note: null, date: null, on: null));
    expect(w.shownMonth!.key, '2026-11');
    expect(w.months.map((m) => m.key), ['2026-09', '2026-10', '2026-11']);
    expect(w.months.last.before!.isSameDays, isTrue);
    expect(w.everyday.fold(0, (sum, l) => sum + l.amount!), w.sheet.everyday);
    expect(w.held.single.label, 'Ravi');
    expect(w.of(HoldingKind.loan).single.rate, 14.5);
  });

  test('before the first whole month there is no pattern and no steps', () {
    final w = Wealth.fromJson(recorded()..['pattern'] = null..['plan'] = null..['emergencyFund'] = null);
    expect(w.emergencyFund, isNull);
    expect(w.pattern, isNull);
    expect(w.steps, isEmpty);
  });

  testWidgets('shows net worth, the steps, the last month and every group', (tester) async {
    await open(tester);
    for (final text in ['₹2,46,870', 'EMERGENCY FUND', '₹2,04,000', '18%', '0.5 of 3 months', 'Save ₹16,000 a month', 'Spend less on cards', '₹3,000 less a month', 'Spend less on Shopping', 'Pay off Laptop loan', '14.5% interest a year', '₹16,000 a month to use', 'Nov · ₹15,000 in', '16%', '25%', '59%', 'Index fund', 'Scooter', 'Lent to people', 'Amex', 'Held for people']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(find.text('Headphones'), findsOneWidget);
    expect(find.text('Overdrawn'), findsNothing);
    expect(find.text('Build an emergency fund'), findsNothing, reason: 'it has its own place');
  });

  testWidgets('savings and money for bills open in place, with a way to their tab', (tester) async {
    final asked = <String>[];
    void listen() {
      if (tabRequest.value != null) asked.add(tabRequest.value!);
    }

    tabRequest.addListener(listen);
    addTearDown(() {
      tabRequest.removeListener(listen);
      tabRequest.value = null;
    });
    await open(tester);
    expect(find.text('₹76,370 free to spend'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-everyday')));
    await tester.pumpAndSettle();
    for (final text in ['Bills to pay', 'Card bills', 'Free to spend']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    expect(asked, isEmpty);
    await tester.tap(find.byKey(const ValueKey('wealth-savings')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('see-Savings')));
    await tester.tap(find.byKey(const ValueKey('see-For bills and spending')));
    expect(asked, ['Plan', 'Accounts']);
  });

  testWidgets('held money names the person, and opens to the note and the date', (tester) async {
    final page = recorded();
    page['details'] = {
      ...page['details'] as Map,
      'held': [
        {'label': 'Ravi', 'amount': 200000, 'note': 'Trip money', 'date': '2099-01-10'},
      ],
    };
    await open(tester, page: page);
    expect(find.text('Ravi'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-held')));
    await tester.pumpAndSettle();
    expect(find.text('Trip money · by 10 Jan 2099'), findsOneWidget);
  });

  testWidgets('a step opens to its figures', (tester) async {
    await open(tester);
    expect(find.text('Done in'), findsNothing);
    await tester.tap(find.text('Pay off Laptop loan'));
    await tester.pumpAndSettle();
    expect(find.text('Done in'), findsOneWidget);
    expect(find.text('3 months'), findsOneWidget);
  });

  testWidgets('one month is shown, set against the one before it', (tester) async {
    await open(tester);
    expect(find.text('Usual'), findsNothing);
    expect(find.text('₹42,000 by 21 Oct (−₹39,550)'), findsOneWidget);
    await open(tester, page: withSteps()..['shownMonth'] = '2026-10');
    expect(find.text('Oct · ₹80,000 in'), findsOneWidget);
    expect(find.text('₹30,000 in Sep (+₹12,000)'), findsOneWidget);
    expect(find.text('₹32,000 in Sep (same)'), findsOneWidget);
  });

  testWidgets('the emergency fund is always there, with how its total is worked out inside', (tester) async {
    await open(tester);
    expect(find.text('A month to cover'), findsNothing);
    await tester.tap(find.byKey(const ValueKey('emergency-fund')));
    await tester.pumpAndSettle();
    expect(find.text('A month to cover'), findsOneWidget);
    final page = recorded();
    await open(tester, page: page..['emergencyFund'] = {...page['emergencyFund'] as Map, 'monthly': 0});
    expect(find.text('Needs ₹8,000 a month'), findsOneWidget);
    await open(tester, page: recorded()..['emergencyFund'] = null);
    expect(find.text('Ready once your income is logged'), findsOneWidget);
  });

  testWidgets('logged investments open to their transactions, and to the entry sheet only from inside', (tester) async {
    final page = recorded();
    page['sheet'] = {...page['sheet'] as Map, 'loggedInvestments': 500000};
    page['details'] = {
      ...page['details'] as Map,
      'logged': [
        {'label': 'Index SIP', 'amount': 500000, 'on': '2020-09-04'},
      ],
    };
    await open(tester, page: page);
    expect(find.text('Index SIP'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('wealth-logged')));
    await tester.pumpAndSettle();
    expect(find.text('Index SIP'), findsNWidgets(2));
    expect(find.text('4 Sep 2020'), findsOneWidget);
    expect(find.byType(InvestForm), findsNothing);
    await tester.tap(find.byTooltip('Update value'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('invest-logged')), findsOneWidget);
    expect(tester.widget<Switch>(find.byKey(const ValueKey('invest-logged'))).value, isTrue);
  });

  testWidgets('needs, wants and saved open to their entries by category', (tester) async {
    Map<String, dynamic> entry(String name, String? part, String category, int amount) =>
        {'id': name, 'date': '2026-10-10', 'name': name, 'category': category, 'amount': amount, 'part': part};
    final fb = await open(tester);
    const entries = '/api/v1/reports/breakdown/2026/11/entries';
    fb.fixtures[entries] = 'broken';
    await tester.tap(find.byKey(const ValueKey('part-Needs')));
    await tester.pumpAndSettle();
    expect(find.text('Could not load entries.'), findsOneWidget);
    fb.fixtures[entries] = [
      entry('Rent', 'need', 'Utilities', -3000000),
      entry('Rice', 'need', 'Food', -1200000),
      entry('Clothes', 'want', 'Shopping', -3200000),
      entry('Salary', 'income', 'Salary', 8000000),
      entry('Moved', null, 'Transfer', -100),
    ];
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Food'), findsOneWidget);
    expect(find.text('Shopping'), findsNothing);
    await tester.tap(find.text('Utilities'));
    await tester.pumpAndSettle();
    expect(find.text('Rent'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('part-Saved')));
    await tester.pumpAndSettle();
    expect(find.text('Income: Salary'), findsOneWidget);
    expect(find.text('Rent'), findsNothing);
  });

  testWidgets('fits a narrow phone with large text', (tester) async {
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await open(tester, width: 320);
    for (final key in ['wealth-everyday', 'wealth-held', 'step-Pay off Laptop loan', 'part-Saved']) {
      await tester.ensureVisible(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(ValueKey(key)));
      await tester.pumpAndSettle();
    }
    expect(tester.takeException(), isNull);
  });

  testWidgets('an overdrawn account is owed, not saved', (tester) async {
    final page = recorded();
    page['accounts'] = [
      {'id': 'a', 'name': 'Main', 'type': 'bank', 'balance': -120000},
    ];
    await open(tester, page: page);
    expect(find.text('Overdrawn'), findsOneWidget);
    expect(find.text('Main'), findsOneWidget);
    expect(find.text('₹1,200'), findsOneWidget);
  });

  testWidgets('a loan is added from the + menu, and the page loads again', (tester) async {
    final fb = await open(tester);
    expect(loads(fb), hasLength(1));
    await tester.tap(find.byKey(const ValueKey('wealth-add')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Loan'));
    await tester.pumpAndSettle();
    expect(find.text('Add loan'), findsOneWidget);
    ElevatedButton save() => tester.widget(find.byKey(const ValueKey('holding-save')));
    expect(save().onPressed, isNull, reason: 'needs an amount and a name');

    await tester.enterText(find.byKey(const ValueKey('holding-value')), '2500.50');
    await tester.enterText(find.byKey(const ValueKey('holding-name')), ' Bike loan ');
    await tester.enterText(find.byKey(const ValueKey('holding-rate')), '11');
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('holding-save')));
    await tester.pumpAndSettle();

    final sent = fb.requests.singleWhere((r) => r.method == 'POST');
    expect(sent.url.path, '$path/holdings');
    expect(jsonDecode(sent.body), {'kind': 'loan', 'name': 'Bike loan', 'type': 'home', 'value': 250050, 'rate': 11});
    expect(find.text('Add loan'), findsNothing);
    expect(loads(fb), hasLength(2));
  });

  testWidgets('an investment opens filled in, is changed, and can say it holds what was logged', (tester) async {
    final page = recorded();
    page['sheet'] = {...page['sheet'] as Map, 'loggedInvestments': 500000};
    final fb = await open(tester, page: page);
    expect(find.text('Logged in Transactions'), findsOneWidget);
    await tester.tap(find.text('Index fund'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Edit'));
    await tester.pumpAndSettle();
    expect(find.text('Edit investment'), findsOneWidget);
    expect(find.text('120000'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('holding-logged')));
    await tester.pump();
    await tester.tap(find.byKey(const ValueKey('holding-save')));
    await tester.pumpAndSettle();
    final sent = fb.requests.singleWhere((r) => r.method == 'PATCH');
    expect(jsonDecode(sent.body), {'name': 'Index fund', 'type': 'mutual_fund', 'value': 12000000, 'monthlyIncome': 50000, 'putIn': null, 'includesLogged': true});
  });

  /// The recorded page with one investment that was bought and partly sold, and one that is gone.
  Map<String, dynamic> withMoves() {
    final page = recorded();
    final [first, ...rest] = [for (final h in page['holdings'] as List) Map<String, dynamic>.from(h as Map)];
    return page
      ..['holdings'] = [
        {
          ...first, 'value': 1200000, 'putIn': 1500000, 'inIt': 1000000, 'gotBack': 600000, 'paid': 5000, 'gain': 305000,
          'moves': [
            {'id': 's1', 'ids': ['s1', 's2'], 'action': 'sell', 'amount': 600000, 'gain': 100000, 'date': '2020-09-04', 'accountId': null, 'note': 'Half', 'closes': false},
          ],
        },
        ...rest,
      ]
      ..['pastHoldings'] = [
        {'id': 'old', 'kind': 'asset', 'type': 'jewellery', 'name': 'Gold chain', 'value': 0, 'monthlyIncome': 0, 'putIn': 900000, 'inIt': 0, 'gotBack': 800000, 'paid': 0, 'gain': -100000, 'isClosed': true, 'moves': []},
      ];
  }

  testWidgets('an investment opens to what it cost, gave back and gained; what was sold is kept apart', (tester) async {
    await open(tester, page: withMoves());
    await tester.tap(find.text('Index fund'));
    await tester.pumpAndSettle();
    for (final text in ['Put in', 'Taken out', 'Paid you', 'Gain', 'Half · 4 Sep 2020', 'SOLD']) {
      expect(find.text(text), findsOneWidget, reason: text);
    }
    await tester.tap(find.text('Gold chain'));
    await tester.pumpAndSettle();
    expect(find.text('Loss'), findsOneWidget);
    expect(find.byKey(const ValueKey('holding-sell-old')), findsNothing);
  });

  testWidgets('money is taken out through the entry sheet, telling the gain', (tester) async {
    final fb = await open(tester, page: withMoves());
    await tester.tap(find.text('Index fund'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Take out'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('invest-amount')), '6000');
    await tester.pumpAndSettle();
    expect(tester.widget<Text>(find.byKey(const ValueKey('invest-gain'))).data, '₹1,000');
    await tester.tap(find.byKey(const ValueKey('invest-fill')));
    await tester.pumpAndSettle();
    expect(tester.widget<Text>(find.byKey(const ValueKey('invest-gain'))).data, '₹2,000');
    await save(tester);
    final sent = fb.requests.singleWhere((r) => r.method == 'POST');
    expect(sent.url.path, '$path/moves');
    expect(jsonDecode(sent.body), allOf(containsPair('action', 'sell'), containsPair('amount', 1200000), containsPair('closes', true)));
    expect(find.byType(InvestForm), findsNothing);
    expect(loads(fb).length, greaterThan(1), reason: 'the page is read again');
  });

  testWidgets('a sale opens whole from its entry and is changed in place', (tester) async {
    final fb = await open(tester, page: withMoves());
    await tester.tap(find.text('Index fund'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('holding-move-s1')));
    await tester.pumpAndSettle();
    expect(find.text('Editing investment'), findsOneWidget);
    expect(find.text('6000'), findsOneWidget);
    expect(find.text('Bought'), findsNothing);
    await tester.enterText(find.byKey(const ValueKey('invest-amount')), '7200');
    await tester.pumpAndSettle();
    await save(tester);
    final sent = fb.requests.singleWhere((r) => r.method == 'PATCH');
    expect(sent.url.path, '$path/moves/s1');
    expect(jsonDecode(sent.body), allOf(containsPair('amount', 720000), containsPair('date', '2020-09-04'), containsPair('note', 'Half')));
  });

  testWidgets('an asset is bought from the + menu', (tester) async {
    final fb = await open(tester);
    await tester.tap(find.byKey(const ValueKey('wealth-add')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Asset'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const ValueKey('invest-amount')), '900');
    await tester.tap(find.byKey(const ValueKey('invest-holding-new')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('hl-submit')));
    await tester.pumpAndSettle();
    expect(find.text('Give it a name.'), findsOneWidget);
    await tester.enterText(find.byKey(const ValueKey('invest-name')), 'Flat');
    await tester.pump();
    await save(tester);
    final sent = jsonDecode(fb.requests.singleWhere((r) => r.method == 'POST').body) as Map;
    expect(sent['holding'], {'kind': 'asset', 'type': 'property', 'name': 'Flat'});
    expect(sent['amount'], 90000);
  });

  testWidgets('deleting asks first; a refused change keeps the form open', (tester) async {
    final fb = await open(tester);
    fb.onWrite = (_) async => http.Response(jsonEncode({'status': 'error', 'error': {'code': 'X', 'message': 'Not now'}}), 422);
    await tester.tap(find.text('Scooter'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Edit'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('holding-delete')));
    await tester.pumpAndSettle();
    expect(fb.writes, isEmpty);
    await tester.tap(find.text('Delete').last);
    await tester.pumpAndSettle();
    expect(fb.writes.single, startsWith('DELETE $path/holdings/'));
    expect(find.text('Not now'), findsOneWidget);
  });

  testWidgets('a page that does not load leaves the goals and offers a retry', (tester) async {
    final fb = await open(tester, page: 'broken');
    expect(find.text('Could not load your balance sheet.'), findsOneWidget);
    expect(find.text('Headphones'), findsOneWidget);
    fb.fixtures[path] = recorded();
    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('₹2,46,870'), findsOneWidget);
    expect(find.text('Could not load your balance sheet.'), findsNothing);
  });
}
