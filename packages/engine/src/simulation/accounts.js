import { normalizeId, toPlainObj } from './shared.js';

/**
 * Credit cards (ADR 0070) never hold liquid cash: a swipe is spending on the swipe day but
 * moves no cash; paying the bill moves cash from a bank to the card.
 */
export function readCards({ settings }) {
  const creditCards = (Array.isArray(settings.creditCards) ? settings.creditCards : [])
    .map((c) => ({ ...c, id: normalizeId(c.id || c._id) }))
    .filter((c) => c.id);
  const cardIdSet = new Set(creditCards.map((c) => c.id));
  const isCardId = (id) => Boolean(id) && cardIdSet.has(String(id));

  return { creditCards, isCardId };
}

/**
 * The cash accounts with their openings and minimum balances, and the money that opened
 * the period without an account.
 */
export function readAccounts({
  settings, accounts, openingBalance, salaryBankAccountId, rawSafetyFloor, isCardId
}) {
  // Accounts normalization
  let rawAccounts = [];
  if (Array.isArray(accounts) && accounts.length > 0) {
    rawAccounts = accounts.map(toPlainObj);
  } else if (Array.isArray(settings.accounts)) {
    rawAccounts = settings.accounts.map(toPlainObj);
  } else if (settings.accounts && (Array.isArray(settings.accounts.bankAccounts) || Array.isArray(settings.accounts.wallets))) {
    const rawBanks = (settings.accounts.bankAccounts || []).map(toPlainObj);
    const rawWallets = (settings.accounts.wallets || []).map(toPlainObj);
    rawAccounts = [
      ...rawBanks.map((b) => ({ ...b, type: 'bank' })),
      ...rawWallets.map((w) => ({ ...w, type: 'wallet' }))
    ];
  }

  // Cards are tracked separately, never as cash accounts
  rawAccounts = rawAccounts.filter((a) => a && a.type !== 'credit_card' && !isCardId(normalizeId(a._id) || normalizeId(a.id)));

  const accountOpeningMap = {};
  const acctOpenings = Array.isArray(settings.accountOpeningBalances)
    ? settings.accountOpeningBalances
    : [];
  acctOpenings.forEach((entry) => {
    const aId = normalizeId(entry?.accountId);
    if (aId) {
      accountOpeningMap[aId] = Math.round(Number(entry.amount) || 0);
    }
  });

  let sumAccountsOpening = 0;
  const normalizedAccounts = rawAccounts.map((acc) => {
    const canonicalId = normalizeId(acc._id) || normalizeId(acc.id) || '';
    const altId = normalizeId(acc.id) || normalizeId(acc._id) || '';
    const mappedOpening = accountOpeningMap[canonicalId] !== undefined
      ? accountOpeningMap[canonicalId]
      : (altId && accountOpeningMap[altId] !== undefined
          ? accountOpeningMap[altId]
          : Math.round(Number(acc.openingBalance) || 0));
    sumAccountsOpening += mappedOpening;

    return {
      id: canonicalId,
      altId: altId !== canonicalId ? altId : null,
      type: acc.type || (acc.walletType ? 'wallet' : 'bank'),
      name: acc.name || 'Account',
      institution: acc.institution || '',
      accountType: acc.accountType || '',
      accountNumberMasked: acc.accountNumberMasked || '',
      openingBalance: mappedOpening,
      minimumBalance: Math.round(Number(acc.minimumBalance) || 0),
      isPrimary: Boolean(acc.isPrimary),
      isArchived: Boolean(acc.isArchived)
    };
  });

  const sumAccountsMinimumBalance = normalizedAccounts.reduce(
    (sum, a) => sum + (Math.round(Number(a.minimumBalance)) || 0),
    0
  );
  // Keep an explicit cycle safetyFloor scoped to that cycle; only fall back to
  // account minimums when the cycle has no floor configured (0).
  const safetyFloor = (rawSafetyFloor || 0) > 0
    ? rawSafetyFloor
    : (sumAccountsMinimumBalance || 0);

  const primaryBank = normalizedAccounts.find((a) => a.type === 'bank' && a.isPrimary) ||
                      normalizedAccounts.find((a) => a.type === 'bank') ||
                      normalizedAccounts[0] || null;
  const primaryBankId = primaryBank ? primaryBank.id : null;
  const designatedSalaryBankId = salaryBankAccountId || primaryBankId;

  const effectiveOpeningBalance = normalizedAccounts.length > 0
    ? (sumAccountsOpening + Math.max(0, openingBalance - sumAccountsOpening))
    : openingBalance;

  const unassignedOpening = normalizedAccounts.length > 0
    ? Math.max(0, openingBalance - sumAccountsOpening)
    : openingBalance;

  return {
    normalizedAccounts, safetyFloor, primaryBankId, designatedSalaryBankId, effectiveOpeningBalance,
    unassignedOpening
  };
}
