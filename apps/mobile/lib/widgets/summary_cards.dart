import 'package:flutter/material.dart';

import '../engine/net_position.dart';
import '../engine/currency.dart';
import '../models/simulation.dart';
import '../theme/app_colors.dart';
import '../theme/app_palette.dart';
import '../theme/app_typography.dart';

/// Rebuild of SafeVelocityCard matching apps/web/src/components/SummaryCards.jsx
class SafeVelocityCard extends StatelessWidget {
  final SafeVelocity safeVelocity;
  final String currencySymbol;

  const SafeVelocityCard({
    super.key,
    required this.safeVelocity,
    this.currencySymbol = kDefaultCurrencySymbol,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bg = isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final text = isDark ? AppColors.darkText : AppColors.lightText;
    final textSecondary = isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary;
    final textMuted = isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted;

    Color badgeColor;
    Color badgeBg;
    String badgeLabel;

    switch (safeVelocity.status.toLowerCase()) {
      case 'critical':
      case 'breached':
        badgeColor = context.palette.badInk;
        badgeBg = context.palette.badSubtle;
        badgeLabel = 'critical';
        break;
      case 'tight':
        badgeColor = context.palette.warnInk;
        badgeBg = context.palette.warnSubtle;
        badgeLabel = 'tight';
        break;
      default:
        badgeColor = context.palette.goodInk;
        badgeBg = context.palette.goodSubtle;
        badgeLabel = 'healthy';
        break;
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border, width: 1),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Top Row: Label + Status Badge + Days Left Pill
          SizedBox(width: double.infinity, child: Wrap(
  spacing: 8,
  runSpacing: 4,
  crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              Wrap(
  spacing: 8,
  runSpacing: 4,
  crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Text(
                    'Dynamic Safe Velocity',
                    style: AppTypography.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: textSecondary,
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: badgeBg,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: badgeColor.withAlpha(80), width: 1),
                    ),
                    child: Text(
                      badgeLabel,
                      style: AppTypography.inter(
                        fontSize: 10,
                        fontWeight: FontWeight.w700,
                        color: badgeColor,
                      ),
                    ),
                  ),
                ],
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: border, width: 1),
                ),
                child: Text(
                  '${safeVelocity.remainingDays} days left',
                  style: AppTypography.inter(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: textSecondary,
                  ),
                ),
              ),
            ],
          )),
          const SizedBox(height: 12),

          // Hero Row: Large Tabular Amount + / day suffix
          Row(
            crossAxisAlignment: CrossAxisAlignment.baseline,
            textBaseline: TextBaseline.alphabetic,
            children: [
              Text(
                formatCurrencyWhole(safeVelocity.safeDailyAmount, symbol: currencySymbol),
                style: AppTypography.hero(color: text),
              ),
              const SizedBox(width: 6),
              Text(
                '/ day',
                style: AppTypography.inter(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: textMuted,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),

          // Divider
          Divider(color: border, height: 1, thickness: 1),
          const SizedBox(height: 10),

          // Footer Row: Committed bills + Burn pace
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              RichText(
                text: TextSpan(
                  style: AppTypography.inter(fontSize: 11.5, color: textMuted),
                  children: [
                    const TextSpan(text: 'Committed bills: '),
                    TextSpan(
                      text: formatCurrencyWhole(safeVelocity.committedUpcomingItems, symbol: currencySymbol),
                      style: AppTypography.mono(fontSize: 11.5, fontWeight: FontWeight.w700, color: text),
                    ),
                  ],
                ),
              ),
              RichText(
                text: TextSpan(
                  style: AppTypography.inter(fontSize: 11.5, color: textMuted),
                  children: [
                    const TextSpan(text: 'Burn pace: '),
                    TextSpan(
                      text: '${formatCurrencyWhole(safeVelocity.burnRatePerDay, symbol: currencySymbol)}/day',
                      style: AppTypography.mono(fontSize: 11.5, fontWeight: FontWeight.w700, color: text),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

/// Rebuild of DetailedKpiGrid (2x2 Bento grid) matching apps/web/src/components/SummaryCards.jsx
class DetailedKpiGrid extends StatelessWidget {
  final int incomeAmount;
  final int incomeCreditDay;
  final bool isSalaryCredited;
  final String? salaryCreditedDate;
  final int totalExpenses;

  /// The entries behind the totals, to split paid from planned.
  final List<TimelineEvent> events;
  final int lowestBalance;
  final String lowestDate;
  final int safetyFloor;
  final String currencySymbol;

  const DetailedKpiGrid({
    super.key,
    required this.incomeAmount,
    required this.incomeCreditDay,
    this.isSalaryCredited = false,
    this.salaryCreditedDate,
    required this.totalExpenses,
    required this.events,
    required this.lowestBalance,
    required this.lowestDate,
    required this.safetyFloor,
    this.currencySymbol = kDefaultCurrencySymbol,
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final isBreached = lowestBalance < safetyFloor;
    String money(int v) => formatCurrencyWhole(v, symbol: currencySymbol);
    final split = splitPaidAndPlanned(events);
    final invested = investedAmount(events);
    final position = getNetPosition(incomeAmount, totalExpenses, invested: invested);
    final net = position.net, rate = position.savingsRate;
    String percent(double v) => '${(v * 100).round()}%';
    final gap = (lowestBalance - safetyFloor).abs();

    return Column(
      children: [
        // Row 1: Income and Expenses
        IntrinsicHeight(child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: _buildKpiCard(
                context,
                title: 'Monthly income',
                badgeText: isSalaryCredited ? 'Credited' : null,
                badgeIcon: isSalaryCredited ? Icons.check_circle_rounded : null,
                badgeColor: context.palette.goodInk,
                amount: formatCurrencyWhole(incomeAmount, symbol: currencySymbol),
                subtext: isSalaryCredited && salaryCreditedDate != null
                    ? 'Credited on ${formatDisplayDate(salaryCreditedDate, includeWeekday: false)}'
                    : 'Credited on day $incomeCreditDay',
                isDark: isDark,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _buildKpiCard(
                context,
                title: 'Total expenses',
                amount: formatCurrencyWhole(totalExpenses, symbol: currencySymbol),
                subtext: split.paid + split.planned > 0
                    ? '${money(split.paid)} paid · ${money(split.planned)} planned'
                    : 'Nothing planned yet',
                isDark: isDark,
              ),
            ),
          ],
        )),
        const SizedBox(height: 8),

        // Row 2: what the month leaves, and its lowest balance
        IntrinsicHeight(child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              child: _buildKpiCard(
                context,
                title: 'Projected net',
                amount: '${net > 0 ? '+' : ''}${money(net)}',
                amountColor: net < 0 ? context.palette.badInk : context.palette.goodInk,
                subtext: rate == null
                    ? 'No income recorded'
                    : invested > 0
                        ? '${money(position.savedAndInvested)} saved & invested · ${percent(rate < 0 ? 0 : rate)} of income'
                        : net >= 0
                            ? '${percent(rate)} of income saved'
                            : 'Spending ${percent(rate.abs())} more than income',
                isDark: isDark,
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: _buildKpiCard(
                context,
                title: 'Lowest balance',
                badgeText: isBreached ? 'Below minimum' : null,
                badgeIcon: isBreached ? Icons.warning_amber_rounded : null,
                badgeColor: context.palette.badInk,
                amount: formatCurrencyWhole(lowestBalance, symbol: currencySymbol),
                amountColor: isBreached ? context.palette.badInk : null,
                subtext: [
                  lowestDate.isNotEmpty ? formatDisplayDate(lowestDate, includeWeekday: true) : 'No date',
                  if (safetyFloor > 0) '${money(gap)} ${isBreached ? 'under' : 'above'} minimum',
                ].join(' · '),
                isDark: isDark,
                isBreached: isBreached,
              ),
            ),
          ],
        )),
      ],
    );
  }

  Widget _buildKpiCard(
    BuildContext context, {
    required String title,
    String? badgeText,
    IconData? badgeIcon,
    Color? badgeColor,
    required String amount,
    Color? amountColor,
    required String subtext,
    required bool isDark,
    bool isBreached = false,
  }) {
    final bg = isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final border = isBreached
        ? context.palette.bad.withAlpha(120)
        : (isDark ? AppColors.darkBorder : AppColors.lightBorder);
    final text = isDark ? AppColors.darkText : AppColors.lightText;
    final textMuted = isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border, width: isBreached ? 1.5 : 1),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: double.infinity, child: Wrap(
  spacing: 8,
  runSpacing: 4,
  crossAxisAlignment: WrapCrossAlignment.center,
            alignment: WrapAlignment.spaceBetween,
            children: [
              Text(
                title,
                style: AppTypography.inter(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w500,
                  color: textMuted,
                ),
              ),
              if (badgeText != null && badgeColor != null)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                  decoration: BoxDecoration(
                    color: badgeColor.withAlpha(25),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: badgeColor.withAlpha(80), width: 1),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      if (badgeIcon != null) ...[
                        Icon(badgeIcon, size: 9, color: badgeColor),
                        const SizedBox(width: 3),
                      ],
                      Text(
                        badgeText,
                        style: AppTypography.inter(
                          fontSize: 9.5,
                          fontWeight: FontWeight.w700,
                          color: badgeColor,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          )),
          const SizedBox(height: 6),
          Text(
            amount,
            style: AppTypography.mono(
              fontSize: 15.5,
              fontWeight: FontWeight.w700,
              color: amountColor ?? text,
            ),
          ),
          const SizedBox(height: 5),
          Text(
            subtext,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: AppTypography.inter(
              fontSize: 11,
              fontWeight: FontWeight.w400,
              color: textMuted,
            ),
          ),
        ],
      ),
    );
  }
}
