import React from 'react';
import { formatCurrency, formatDisplayDate } from '@budget/engine';
import { ChevronRightIcon } from '../Icons.jsx';
import { SearchableItemPicker } from '../SearchableItemPicker.jsx';
import { SPEND_CATEGORIES } from './entryConstants.js';

/** Links a spend to a planned bill, or a refund to the spend it gives back. */
export function SpendLinkSection({
  initialItem, bankAccounts, wallets, currencySymbol, creditCards, amount, setAccountType, setAccountId,
  description, setDescription, isRefund, setTag, matchedItemId, refundTargetId, setRefundTargetId,
  categoryTouched, setTagSuggested, showMoreSpendOptions, setShowMoreSpendOptions, refundTargets,
  refundTarget, refundPickerItems, eligiblePlannedItems, handleSelectMatchedItem
}) {
  return (
    <div className="entry-more-section">
      <button
        type="button"
        className="entry-more-toggle"
        data-testid="spend-more-toggle"
        aria-expanded={showMoreSpendOptions || isRefund || Boolean(matchedItemId)}
        onClick={() => setShowMoreSpendOptions((v) => !v)}
      >
        <span>
          {isRefund
            ? (refundTarget ? `Refunding: ${refundTarget.name}` : 'Link to a past spend')
            : matchedItemId
              ? 'Linked to planned bill'
              : 'More: Link to a planned bill'}
        </span>
        <ChevronRightIcon
          size={14}
          className={`entry-secondary-chevron ${(showMoreSpendOptions || isRefund || Boolean(matchedItemId)) ? 'is-open' : ''}`}
        />
      </button>

      {(showMoreSpendOptions || isRefund || Boolean(matchedItemId)) && (
        <div className="entry-more-body">
          {isRefund && initialItem ? (
            <p className="field-hint" data-testid="refund-link-readonly">
              {refundTarget
                ? <>Refund for <strong>{refundTarget.name}</strong> ({formatCurrency(refundTarget.paid, currencySymbol)}{refundTarget.date ? `, ${formatDisplayDate(refundTarget.date, false)}` : ''}).</>
                : (initialItem.refundTargetTransactionId ? 'Linked to an earlier spend.' : 'Not linked to a spend.')}
            </p>
          ) : isRefund ? (
            <SearchableItemPicker
              items={refundPickerItems}
              selectedId={refundTargetId}
              onSelect={(id) => {
                setRefundTargetId(id);
                const target = refundTargets.find((t) => t._id === id);
                if (!target) return;
                if (!categoryTouched && SPEND_CATEGORIES.includes(target.category)) {
                  setTag(target.category);
                  setTagSuggested(false);
                }
                const pools = { bank: bankAccounts, wallet: wallets, credit_card: creditCards };
                const found = Object.entries(pools).find(([, list]) => (list || []).some((a) => String(a._id || a.id) === String(target.accountId)));
                if (found) {
                  setAccountType(found[0]);
                  setAccountId(target.accountId);
                }
                if (!description.trim()) setDescription(`Refund: ${target.name}`);
              }}
              currencySymbol={currencySymbol}
              placeholder="Not linked to a spend"
              noneLabel="Not linked"
              searchPlaceholder="Search your spends..."
              emptyText="No spends match"
              showDate
              ariaLabel="Refund for"
            />
          ) : (
            <SearchableItemPicker
              items={eligiblePlannedItems}
              selectedId={matchedItemId}
              onSelect={handleSelectMatchedItem}
              currencySymbol={currencySymbol}
            />
          )}

          <span className={`field-hint ${isRefund ? 'is-positive' : ''}`} data-testid="link-hint">
            {isRefund
              ? (refundTarget
                  ? (Math.round(Math.abs(Number(amount) || 0) * 100) > refundTarget.remaining
                      ? (refundTarget.remaining < refundTarget.paid
                          ? `More than the ${formatCurrency(refundTarget.remaining, currencySymbol)} left to refund on ${refundTarget.name} (${formatCurrency(refundTarget.paid, currencySymbol)} paid).`
                          : `More than the ${formatCurrency(refundTarget.paid, currencySymbol)} you paid for ${refundTarget.name}.`)
                      : `Gives back money for ${refundTarget.name}: its net cost becomes ${formatCurrency(Math.max(0, refundTarget.remaining - Math.round(Math.abs(Number(amount) || 0) * 100)), currencySymbol)}.`)
                  : 'Adds this credit back to your spending money. Link the spend it refunds to keep its category right.')
              : (matchedItemId
                  ? 'Fulfills and replaces the planned item to prevent double-counting.'
                  : 'Logs as unexpected spending, reducing your safe-to-spend allowance.')}
          </span>
        </div>
      )}
    </div>
  );
}
