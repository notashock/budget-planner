import 'package:flutter/material.dart';

import '../engine/currency.dart';
import '../models/wealth.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';
import 'acct_inset.dart';
import 'app_dock.dart' show tabRequest;
import 'springs.dart';
import 'web_icons.dart';

/// The Wealth tab's balance sheet (web's WealthPanel, ADR 0098). The server does the sums.
String _money(int minor) => formatCurrencyWhole(minor);

/// An [AcctSection] with its total at the right of the title.
class _Section extends StatelessWidget {
  const _Section({required this.title, this.total, required this.child});
  final String title;
  final String? total;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(4, 0, 4, 6),
          child: Row(children: [
            Expanded(child: Semantics(header: true, child: AcctLabel(title))),
            if (total != null) Text(total!, style: AppTypography.inter(fontSize: 13, fontWeight: FontWeight.w600, color: p.textSecondary)),
          ]),
        ),
        child,
      ]),
    );
  }
}

/// Net worth, over what is owned against what is owed.
class WealthHero extends StatelessWidget {
  const WealthHero(this.sheet, {super.key});
  final BalanceSheet sheet;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget side(String label, int amount) => Text.rich(
          TextSpan(text: '$label ', children: [
            TextSpan(text: _money(amount), style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
          ]),
          style: AppTypography.inter(fontSize: 12, color: p.textMuted),
        );
    Widget bar(int amount, Color color) => Expanded(
          // Flex counts in whole numbers and must stay small; a sliver still shows
          flex: (amount * 1000 / (sheet.owned + sheet.owed)).round().clamp(15, 1000),
          child: Container(height: 8, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(4))),
        );
    return Padding(
      padding: const EdgeInsets.only(bottom: 20),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const AcctLabel('Net worth'),
        const SizedBox(height: 4),
        RollingAmount(
          value: sheet.netWorth,
          format: formatCurrencyWhole,
          style: AppTypography.inter(fontSize: 32, fontWeight: FontWeight.w700, letterSpacing: -0.64, height: 1.1, color: p.text),
        ),
        if (sheet.owned + sheet.owed > 0) ...[
          const SizedBox(height: 10),
          ExcludeSemantics(
            child: Row(children: [
              if (sheet.owned > 0) bar(sheet.owned, p.accent),
              if (sheet.owned > 0 && sheet.owed > 0) const SizedBox(width: 3),
              if (sheet.owed > 0) bar(sheet.owed, p.bad),
            ]),
          ),
        ],
        const SizedBox(height: 6),
        Wrap(alignment: WrapAlignment.spaceBetween, spacing: 16, runSpacing: 4, children: [
          side('You own', sheet.owned),
          side('You owe', sheet.owed),
        ]),
      ]),
    );
  }
}

/// A thin bar filled to [value] (0 to 1), with a line at [mark].
class _Track extends StatelessWidget {
  const _Track({required this.value, this.mark});
  final double value;
  final double? mark;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget line(double width, Color color) =>
        Container(width: width, height: 6, decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)));
    return SizedBox(
      height: 12,
      child: LayoutBuilder(
        builder: (context, box) => Stack(alignment: Alignment.centerLeft, children: [
          line(box.maxWidth, p.surfaceSubtle),
          line(box.maxWidth * value.clamp(0, 1), p.accent),
          if (mark != null)
            Positioned(
              left: box.maxWidth * mark! - 2,
              child: Container(
                width: 4,
                height: 12,
                decoration: BoxDecoration(color: p.textMuted, border: Border.symmetric(vertical: BorderSide(color: p.surface))),
              ),
            ),
        ]),
      ),
    );
  }
}

class NextSteps extends StatelessWidget {
  const NextSteps(this.steps, {super.key});
  final List<PlanStep> steps;

  static String _number(double n) => n == n.roundToDouble() ? '${n.round()}' : '$n';

  static (String, String?) _describe(PlanStep s) => switch (s.kind) {
        'trim' => ('Trim ${s.name}', '${_money(s.amount)} a month now'),
        'overdue' => ('Cover what you owe', '${_money(s.amount)} short'),
        'reserve' => ('Emergency fund', '${_number(s.monthsHeld)} of ${s.monthsWanted} months · ${_money(s.amount)} of ${_money(s.target)}'),
        'loan' => ('Pay off ${s.name}', '${_number(s.rate)}% · ${_money(s.amount)} left'),
        'invest' => ('Invest', s.amount > 0 ? '${_money(s.amount)} a month now' : null),
        _ => ('Goals', '${s.count} to buy · ${_money(s.target)}${s.needed > s.monthly ? ' · needs ${_money(s.needed)} a month' : ''}'),
      };

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget amount(String value, String when) => Text.rich(
          TextSpan(children: [
            TextSpan(text: value, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: p.text)),
            TextSpan(text: ' $when'),
          ]),
          textAlign: TextAlign.end,
          style: AppTypography.inter(fontSize: 12, color: p.textMuted),
        );
    Widget row(int i, PlanStep s) {
      final (title, caption) = _describe(s);
      return Padding(
        key: ValueKey('step-${s.kind}-${s.name}'),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
        child: Row(children: [
          ExcludeSemantics(
            child: CircleAvatar(
              radius: 12,
              backgroundColor: p.accent.withValues(alpha: 0.1),
              child: Text('${i + 1}',
                  textScaler: TextScaler.noScaling, style: AppTypography.inter(fontSize: 12, fontWeight: FontWeight.w600, color: p.accent)),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(title, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
                    if (caption != null) ...[
                      const SizedBox(height: 2),
                      Text(caption, style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
                    ],
                  ]),
                ),
                const SizedBox(width: 12),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  if (s.now > 0) amount(_money(s.now), 'now'),
                  if (s.monthly > 0) amount('${s.kind == 'trim' ? '−' : ''}${_money(s.monthly)}', 'a month'),
                ]),
              ]),
              if (s.kind == 'reserve') ...[
                const SizedBox(height: 4),
                ExcludeSemantics(child: _Track(value: s.target > 0 ? s.amount / s.target : 1)),
              ],
            ]),
          ),
        ]),
      );
    }

    return _Section(title: 'Next steps', child: AcctInset(children: [for (final (i, s) in steps.indexed) row(i, s)]));
  }
}

/// Needs, wants and savings of a usual month, each against the share it is measured by
/// (the engine's PLAN_RULES: 50, 30 and 20 percent).
class UsualMonth extends StatelessWidget {
  const UsualMonth(this.pattern, {super.key});
  final MoneyPattern pattern;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    Widget part(String name, int amount, int? share, int mark, {bool atLeast = false}) {
      final isOff = share != null && (atLeast ? share < mark : share > mark);
      return Semantics(
        key: ValueKey('part-$name'),
        container: true,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(name, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text))),
              Text(_money(amount), style: AppTypography.inter(fontSize: 15, color: p.textSecondary)),
              const SizedBox(width: 12),
              ConstrainedBox(
                constraints: const BoxConstraints(minWidth: 44),
                child: Text(share == null ? '–' : '${share < 0 ? '−' : ''}${share.abs()}%',
                    textAlign: TextAlign.end, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w600, color: isOff ? p.badInk : p.text)),
              ),
            ]),
            const SizedBox(height: 4),
            Semantics(label: 'Aim for ${atLeast ? 'at least' : 'at most'} $mark%', child: _Track(value: (share ?? 0) / 100, mark: mark / 100)),
          ]),
        ),
      );
    }

    return _Section(
      title: 'Usual month',
      total: '${_money(pattern.income)} in',
      child: AcctInset(children: [
        part('Needs', pattern.needs, pattern.needsShare, 50),
        part('Wants', pattern.wants, pattern.wantsShare, 30),
        part('Saved', pattern.saved, pattern.savedShare, 20, atLeast: true),
      ]),
    );
  }
}

/// Savings, investments, assets and what is owed. [onAdd] and [onOpen] open the form.
class WealthLists extends StatelessWidget {
  const WealthLists(this.wealth, {super.key, required this.onAdd, required this.onOpen});
  final Wealth wealth;
  final ValueChanged<HoldingKind> onAdd;
  final ValueChanged<Holding> onOpen;

  @override
  Widget build(BuildContext context) {
    final sheet = wealth.sheet;
    final investments = wealth.of(HoldingKind.investment);
    final assets = wealth.of(HoldingKind.asset);
    final loans = wealth.of(HoldingKind.loan);

    Widget holding(Holding h, WebIconData icon) => _Row(
          key: ValueKey('holding-${h.id}'),
          icon: icon,
          title: h.name,
          caption: [
            holdingTypeLabel(h.type),
            if (h.monthlyIncome > 0) 'pays ${_money(h.monthlyIncome)} a month',
            if (h.rate != null) '${NextSteps._number(h.rate!)}%',
          ].join(' · '),
          amount: _money(h.value),
          onTap: () => onOpen(h),
        );
    Widget overdrawn(({String id, String name, bool isBank, int balance}) a) => _Row(
          key: ValueKey('wealth-account-${a.id}'),
          icon: a.isBank ? WebIcons.buildingLibrary : WebIcons.wallet,
          title: a.name,
          caption: 'Overdrawn',
          amount: _money(a.balance.abs()),
        );
    Widget section(String title, int total, List<Widget> rows, {String? add, HoldingKind? kind}) => _Section(
          title: title,
          total: _money(total),
          child: rows.isEmpty && kind != null ? AcctEmpty(label: add!, onAdd: () => onAdd(kind)) : AcctInset(children: rows),
        );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      section('In accounts', sheet.inAccounts, [
        _Row(
          key: const ValueKey('wealth-savings'),
          icon: WebIcons.banknote,
          title: 'Savings',
          caption: sheet.goalSavings > 0
              ? '${_money(sheet.minimumBalance)} minimum · ${_money(sheet.goalSavings)} goals'
              : 'Minimum balance',
          amount: _money(sheet.savings),
          onTap: () => tabRequest.value = 'Plan',
        ),
        _Row(
          key: const ValueKey('wealth-everyday'),
          icon: WebIcons.wallet,
          title: 'Bills and spending',
          amount: _money(sheet.everyday),
          onTap: () => tabRequest.value = 'Accounts',
        ),
      ]),
      section(
          'Investments',
          sheet.investments,
          [
            for (final h in investments) holding(h, WebIcons.trendingUp),
            if (sheet.loggedInvestments > 0)
              _Row(
                key: const ValueKey('wealth-logged'),
                icon: WebIcons.trendingUp,
                title: 'Logged in Transactions',
                amount: _money(sheet.loggedInvestments),
                onTap: () => onAdd(HoldingKind.investment),
              ),
          ],
          add: 'Add an investment',
          kind: HoldingKind.investment),
      section(
          'Assets',
          sheet.assets + sheet.lent,
          [
            for (final h in assets) holding(h, WebIcons.banknote),
            if (sheet.lent > 0) _Row(icon: WebIcons.user, title: 'Lent to people', amount: _money(sheet.lent)),
          ],
          add: 'Add an asset',
          kind: HoldingKind.asset),
      section(
          'You owe',
          sheet.owed,
          [
            for (final h in loans) holding(h, WebIcons.buildingLibrary),
            for (final c in wealth.cards)
              _Row(key: ValueKey('wealth-card-${c.id}'), icon: WebIcons.creditCard, title: c.name, caption: 'Billed', amount: _money(c.owed)),
            for (final a in wealth.accounts) if (a.balance < 0) overdrawn(a),
            if (sheet.held > 0) _Row(icon: WebIcons.user, title: 'Held for people', amount: _money(sheet.held)),
          ],
          add: 'Add a loan',
          kind: HoldingKind.loan),
    ]);
  }
}

/// Like an [AcctRow], but the caption and the tap are optional.
class _Row extends StatelessWidget {
  const _Row({super.key, required this.icon, required this.title, this.caption, required this.amount, this.onTap});
  final WebIconData icon;
  final String title;
  final String? caption;
  final String amount;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = context.palette;
    final row = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      child: Row(children: [
        Container(
          width: 32,
          height: 32,
          alignment: Alignment.center,
          decoration: BoxDecoration(color: p.surfaceSubtle, borderRadius: BorderRadius.circular(9)),
          child: WebIcon(icon, size: 16, color: p.textSecondary),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title,
                maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.inter(fontSize: 15, fontWeight: FontWeight.w500, color: p.text)),
            if (caption != null) ...[
              const SizedBox(height: 2),
              Text(caption!, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppTypography.inter(fontSize: 12, height: 1.5, color: p.textMuted)),
            ],
          ]),
        ),
        const SizedBox(width: 12),
        Text(amount, style: AppTypography.inter(fontSize: 14, fontWeight: FontWeight.w600, color: p.text)),
        SizedBox(
          width: 24,
          child: onTap == null
              ? null
              : Text('›', textAlign: TextAlign.end, semanticsLabel: '', style: TextStyle(fontSize: 18, height: 1, color: p.textMuted)),
        ),
      ]),
    );
    return onTap == null ? MergeSemantics(child: row) : InkWell(onTap: onTap, child: row);
  }
}
