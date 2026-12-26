import 'package:flutter/material.dart';
import 'switcher.dart';
import 'web_icons.dart';
import '../theme/app_menu.dart';
import '../theme/app_colors.dart';
import '../engine/engine.dart';
import '../models/account.dart';

/// Segmented Bank Account / Wallet Selector for Mobile Modals
class AccountSelector extends StatelessWidget {
  final String label;
  final String accountType; // 'bank' | 'wallet'
  final String? selectedAccountId;
  final List<Account> bankAccounts;
  final List<Account> wallets;
  final void Function(String newType, String? newAccountId) onChanged;
  final bool isRequired;
  /// Credit cards, offered only where spending can go on a card (ADR 0070)
  final List<Account> creditCards;

  const AccountSelector({
    super.key,
    this.label = 'Payment Account',
    required this.accountType,
    required this.selectedAccountId,
    required this.bankAccounts,
    required this.wallets,
    required this.onChanged,
    this.isRequired = false,
    this.creditCards = const [],
  });

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final isCard = accountType == 'credit_card';
    final isBank = accountType == 'bank';
    final isWallet = !isBank && !isCard;
    final hasBanks = bankAccounts.isNotEmpty;
    final hasWallets = wallets.isNotEmpty;

    final currentAccounts = isCard ? creditCards : (isBank ? bankAccounts : wallets);
    final validAccountId = currentAccounts.any((a) => a.id == selectedAccountId)
        ? selectedAccountId
        : (currentAccounts.isNotEmpty ? currentAccounts.first.id : null);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label + (isRequired ? ' *' : ''),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
          ),
        ),
        Switcher(
          semanticsLabel: label,
          index: isBank ? 0 : (isWallet ? 1 : 2),
          onTap: (i) => switch (i) {
            0 => onChanged('bank', hasBanks ? bankAccounts.first.id : null),
            1 => onChanged('wallet', hasWallets ? wallets.first.id : null),
            _ => onChanged('credit_card', creditCards.first.id),
          },
          tabs: [
            const SwitcherTab(label: 'Bank', icon: WebIcons.buildingLibrary),
            const SwitcherTab(label: 'Wallet', icon: WebIcons.wallet),
            if (creditCards.isNotEmpty || isCard) const SwitcherTab(label: 'Card', icon: WebIcons.creditCard),
          ],
        ),
        const SizedBox(height: 8),

        // Account Dropdown or Empty state
        if (isBank && !hasBanks)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
            ),
            child: Row(
              children: [
                Icon(Icons.account_balance_outlined, size: 16, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'No bank accounts configured',
                    style: TextStyle(fontSize: 12, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
                  ),
                ),
              ],
            ),
          )
        else if (isWallet && !hasWallets)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: isDark ? AppColors.darkSurfaceSubtle : AppColors.lightSurfaceSubtle,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: isDark ? AppColors.darkBorder : AppColors.lightBorder),
            ),
            child: Row(
              children: [
                Icon(Icons.account_balance_wallet_outlined, size: 16, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'No wallets configured',
                    style: TextStyle(fontSize: 12, color: isDark ? AppColors.darkTextMuted : AppColors.lightTextMuted),
                  ),
                ),
              ],
            ),
          )
        else
          AppSelectField<String?>(
            key: ValueKey('$accountType-$validAccountId'),
            value: validAccountId,
            decoration: InputDecoration(
              contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              prefixIcon: Icon(
                isCard ? Icons.credit_card : (isBank ? Icons.account_balance_outlined : Icons.account_balance_wallet_outlined),
                size: 16,
                color: isDark ? AppColors.darkTextSecondary : AppColors.lightTextSecondary,
              ),
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
            ),
            options: [
              for (final a in currentAccounts)
                AppSelectOption(
                  a.id,
                  a.name.isEmpty ? 'Account' : a.name,
                  tag: isBank ? (a.accountNumberMasked != null ? '••${a.accountNumberMasked}' : null) : a.walletType,
                  // Today's balance (or what a card owes); never the opening balance.
                  detail: isCard
                      ? (a.owed == null ? null : 'owes ${formatCurrency(a.owed!)}')
                      : (a.currentBalance == null ? null : formatCurrency(a.currentBalance!)),
                ),
            ],
            onChanged: (newId) => onChanged(accountType, newId),
          ),
      ],
    );
  }
}
