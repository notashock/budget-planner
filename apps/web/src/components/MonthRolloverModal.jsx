import React, { useState } from 'react';
import {
  BuildingLibraryIcon,
  WalletIcon
} from './Icons.jsx';
import { formatCurrency } from '@budget/engine';
import { AnimatedModal } from './AnimatedModal.jsx';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

export function MonthRolloverModal({
  isOpen,
  onClose,
  month,
  bankAccounts = [],
  wallets = [],
  currencySymbol = '₹',
  onConfirmRollover
}) {
  const [carryBalance, setCarryBalance] = useState(true);
  const [rolloverUnpaid, setRolloverUnpaid] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  if (!month) return null;

  const currentMonthNum = Number(month.month);
  const currentYear = Number(month.year);
  let nextMonthNum = currentMonthNum + 1;
  let nextYear = currentYear;
  if (nextMonthNum > 12) {
    nextMonthNum = 1;
    nextYear += 1;
  }
  const currentMonthName = MONTH_NAMES[currentMonthNum - 1] || `Month ${currentMonthNum}`;
  const nextMonthName = MONTH_NAMES[nextMonthNum - 1] || `Month ${nextMonthNum}`;
  const targetLabel = `${nextMonthName} ${nextYear}`;

  const allAccounts = [
    ...bankAccounts.map((b) => ({ ...b, accountCategory: 'bank' })),
    ...wallets.map((w) => ({ ...w, accountCategory: 'wallet' }))
  ];

  const handleSubmit = async (e, requestClose) => {
    e?.preventDefault?.();
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      await onConfirmRollover?.(carryBalance, rolloverUnpaid);
      if (typeof requestClose === 'function') {
        requestClose();
      }
      onClose?.();
    } catch (err) {
      setError(err.message || 'Failed to roll over into next month');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AnimatedModal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="480px"
      dataTestId="month-rollover-modal"
      title={`Start ${targetLabel}`}
    >
      {({ requestClose }) => (
        <form autoComplete="off" onSubmit={(e) => handleSubmit(e, requestClose)}>
          <p style={{ margin: '0 0 16px', fontSize: 'var(--fs-sm)', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            Advance your budget from <strong>{currentMonthName} {currentYear}</strong> to <strong>{targetLabel}</strong>.
            Your account ending balances will safely transition as opening balances.
          </p>

          {/* Account Opening Balance Preview */}
          <div
            style={{
              background: 'var(--surface-subtle)',
              border: '1px solid var(--border)',
              borderRadius: 'var(--radius-md)',
              padding: '12px',
              marginBottom: '16px'
            }}
          >
            <div
              style={{
                fontSize: 'var(--fs-2xs)',
                fontWeight: 700,
                color: 'var(--text-muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                marginBottom: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <span>Opening Balances Preview</span>
              <span style={{ fontSize: 'var(--fs-2xs)', fontWeight: 500, color: 'var(--text-secondary)' }}>
                {carryBalance ? 'Carrying Ending Balances' : 'Resetting to Zero'}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '160px', overflowY: 'auto' }}>
              {allAccounts.length === 0 ? (
                <div style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)', textAlign: 'center', padding: '8px' }}>
                  No accounts linked yet
                </div>
              ) : (
                allAccounts.map((acc) => {
                  const closing = month.closingBalances?.[acc._id || acc.id]?.closingBalance;
                  const balance = carryBalance
                    ? (closing !== undefined ? closing : (acc.currentBalance ?? acc.openingBalance ?? 0))
                    : 0;
                  const Icon = acc.accountCategory === 'bank' ? BuildingLibraryIcon : WalletIcon;

                  return (
                    <div
                      key={acc._id || acc.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: 'var(--fs-sm)'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Icon size={13} color="var(--text-muted)" />
                        <span style={{ color: 'var(--text)' }}>{acc.name}</span>
                      </div>
                      <span style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: 'var(--text)' }}>
                        {formatCurrency(balance, currencySymbol)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Rollover Options */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                fontSize: 'var(--fs-sm)',
                color: 'var(--text)',
                cursor: 'pointer'
              }}
            >
              <input autoComplete="off"
                type="checkbox"
                data-testid="rollover-unpaid-checkbox"
                checked={rolloverUnpaid}
                onChange={(e) => setRolloverUnpaid(e.target.checked)}
                style={{ marginTop: '2px' }}
              />
              <div>
                <strong>Roll over unpaid planned items</strong>
                <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                  Moves one-time payments you haven't made yet into {targetLabel}.
                </div>
              </div>
            </label>

            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '8px',
                fontSize: 'var(--fs-sm)',
                color: 'var(--text)',
                cursor: 'pointer'
              }}
            >
              <input autoComplete="off"
                type="checkbox"
                data-testid="carry-balance-checkbox"
                checked={carryBalance}
                onChange={(e) => setCarryBalance(e.target.checked)}
                style={{ marginTop: '2px' }}
              />
              <div>
                <strong>Carry forward ending account balances</strong>
                <div style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                  Snapshots closing balances as new opening balances for {targetLabel}.
                </div>
              </div>
            </label>
          </div>

          {error && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius)',
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.25)',
                color: 'var(--bad-ink)',
                fontSize: 'var(--fs-xs)',
                marginBottom: '16px'
              }}
            >
              {error}
            </div>
          )}

          <div className="sheet-actions">
            <button
              type="submit"
              className="btn btn-primary"
              data-testid="confirm-rollover-btn"
              disabled={loading}
            >
              <span>{loading ? 'Starting Month...' : `Confirm & Start ${targetLabel}`}</span>
            </button>
          </div>
        </form>
      )}
    </AnimatedModal>
  );
}
