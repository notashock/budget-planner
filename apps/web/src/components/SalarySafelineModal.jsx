import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AccountChips } from './AccountChips.jsx';
import { DatePicker } from './DatePicker.jsx';
import { Switch } from './ui/Switch.jsx';
import { ShieldAlertIcon, LockIcon } from './Icons.jsx';
import { formatCurrency, formatDisplayDate, getSalaryWindowStatus } from '@budget/engine';
import { AnimatedModal } from './AnimatedModal.jsx';

function localTodayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * "Salary schedule" for a variable-income user, who has no month yet: the salary they
 * start to receive opens their first one, from the last payday.
 */
function SalarySetupForm({ bankAccounts, wallets, currencySymbol, onSetUp, onDone }) {
  const today = localTodayIso();
  const first = bankAccounts.find((b) => b.isPrimary) || wallets.find((w) => w.isPrimary) || bankAccounts[0] || wallets[0];
  const [account, setAccount] = useState({
    accountType: first && wallets.includes(first) ? 'wallet' : 'bank',
    accountId: first?._id || first?.id || ''
  });
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  // The income entry that may already be this salary, while the user is asked
  const [maybeLogged, setMaybeLogged] = useState(null);
  useEffect(() => { setMaybeLogged(null); }, [amount, paidOn, account]);
  const chosen = [...bankAccounts, ...wallets].find((a) => String(a._id || a.id) === String(account.accountId));
  const balanceDate = chosen?.openingBalanceDate;
  // An older payday would only open a month that is already over
  const [y, m, d] = today.split('-').map(Number);
  const lastDay = new Date(y, m - 1, 0);
  const minDate = `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, lastDay.getDate())).padStart(2, '0')}`;

  const save = async (loggedSalaryId) => {
    if (saving) return;
    const minor = Math.round(Number(amount || 0) * 100);
    if (!(minor > 0)) {
      setError('Enter your monthly salary.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSetUp({ amount: minor, accountId: account.accountId, paidOn, loggedSalaryId });
      onDone();
    } catch (err) {
      if (err?.code === 'SALARY_MAY_BE_LOGGED' && err.details?.entry) setMaybeLogged(err.details.entry);
      else setError(err?.message || 'Failed to save your salary.');
      setSaving(false);
    }
  };

  return (
    <form autoComplete="off" className="form-stack" onSubmit={(e) => { e.preventDefault(); if (!maybeLogged) save(); }} data-testid="salary-setup-form">
      <p className="acct-form-note">Get a fixed monthly salary? Set it up here and your plan runs from payday to payday.</p>
      <div>
        <div className="sheet-group" role="group" aria-label="Salary">
          <div className="sheet-row sheet-row-stack">
            <span className="sheet-row-label">Paid into</span>
            <div className="sheet-row-value">
              {account.accountId ? (
                <AccountChips
                  label="Salary account"
                  accountType={account.accountType}
                  accountId={account.accountId}
                  onChange={setAccount}
                  bankAccounts={bankAccounts}
                  wallets={wallets}
                  currencySymbol={currencySymbol}
                />
              ) : <p className="hl-hint">Add an account first.</p>}
            </div>
          </div>
          <div className="sheet-row">
            <label className="sheet-row-label" htmlFor="salary-setup-amount">Monthly salary ({currencySymbol})</label>
            <input autoComplete="off" id="salary-setup-amount" type="number" inputMode="decimal" step="0.01"
              className="sheet-row-input tabular-nums" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="sheet-row">
            <span className="sheet-row-label">Last paid on</span>
            <div className="sheet-row-value">
              <DatePicker compact label="Last paid on" value={paidOn} minDate={minDate} maxDate={today} required onChange={setPaidOn} />
            </div>
          </div>
        </div>
        <p className="acct-form-note">
          {balanceDate && paidOn < balanceDate
            ? `${chosen.name}’s starting balance is from ${formatDisplayDate(balanceDate, false)}, so it already holds this salary. It is not logged again, and your first month starts on that date.`
            : 'This salary is logged as income on that day, and your first month starts from it.'}
        </p>
      </div>
      {error && <div className="form-error" role="alert">{error}</div>}
      {maybeLogged ? (
        <>
          <p role="alert">
            You already logged {formatCurrency(maybeLogged.amount, currencySymbol)} as “{maybeLogged.name}” on {formatDisplayDate(maybeLogged.date, false)}. Is that this salary?
          </p>
          <div className="sheet-actions">
            <button type="button" className="btn-primary" disabled={saving} onClick={() => save(maybeLogged.id)}>Yes, use that entry</button>
            <button type="button" className="btn-subtle" disabled={saving} onClick={() => save(null)}>No, add this salary too</button>
          </div>
        </>
      ) : (
        <div className="sheet-actions">
          <button type="submit" className="btn-primary" disabled={saving || !account.accountId}>
            {saving ? 'Saving…' : 'Save salary schedule'}
          </button>
        </div>
      )}
    </form>
  );
}

export function SalarySafelineModal({
  isOpen,
  onClose,
  month,
  bankAccounts = [],
  currencySymbol = '₹',
  onSave,
  onSetUp = null,
  loadSalaryWindow = null,
  wallets = [],
  currentDate
}) {
  const [salaryBankAccountId, setSalaryBankAccountId] = useState('');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [safetyFloor, setSafetyFloor] = useState('');
  const [floorDirty, setFloorDirty] = useState(false);
  // Its minimumBalance is what logging the salary now raises the minimum balance to (ADR 0084)
  const [salaryWindow, setSalaryWindow] = useState(null);
  const [salaryCreditedDate, setSalaryCreditedDate] = useState('');
  const [isSalaryCredited, setIsSalaryCredited] = useState(false);
  const [dateDirty, setDateDirty] = useState(false);
  const [creditedDirty, setCreditedDirty] = useState(false);
      const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (isOpen && month) {
      loadingRef.current = false;
      const primaryBank = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0];
      const rawBankId = month.salaryBankAccountId?._id || month.salaryBankAccountId || '';
      const matchingBank = bankAccounts.find((b) => String(b._id || b.id) === String(rawBankId));
      const activeBankId = matchingBank ? (matchingBank._id || matchingBank.id) : (primaryBank?._id || primaryBank?.id || '');
      setSalaryBankAccountId(activeBankId);
      setIncomeAmount(month.incomeAmount ? (month.incomeAmount / 100).toString() : '0');
      setSafetyFloor(month.safetyFloor !== undefined ? (month.safetyFloor / 100).toString() : '0');
      const defaultDate = month.salaryCreditedDate || month.incomeCreditDate || (
        `${month.year}-${String(month.month).padStart(2, '0')}-${String(Math.max(1, Math.min(31, month.incomeCreditDay || 1))).padStart(2, '0')}`
      );
      setSalaryCreditedDate(defaultDate);
      setIsSalaryCredited(Boolean(month.isSalaryCredited));
      setDateDirty(false);
      setCreditedDirty(false);
      setFloorDirty(false);
                  setError(null);
    }
  }, [isOpen, month, bankAccounts]);

  const periodKey = month ? `${month.year}-${month.month}` : null;
  useEffect(() => {
    setSalaryWindow(null);
    if (!isOpen || !periodKey || !loadSalaryWindow) return undefined;
    let isCurrent = true;
    loadSalaryWindow()
      .then((w) => {
        if (isCurrent && w?.period && `${w.period.year}-${w.period.month}` === periodKey) setSalaryWindow(w);
      })
      .catch(() => {}); // The server raises it on saving all the same
    return () => { isCurrent = false; };
  }, [isOpen, periodKey, loadSalaryWindow]);

  // Moving the date of the salary already in logs nothing new
  const isLoggingSalary = creditedDirty && isSalaryCredited
    && (!month?.isSalaryCredited || (dateDirty && salaryCreditedDate >= salaryWindow?.opensOn));
  const raisedFloor = isLoggingSalary ? salaryWindow?.minimumBalance ?? null : null;
  const floorValue = !floorDirty && raisedFloor !== null ? (raisedFloor / 100).toString() : safetyFloor;

  const salaryLockStatus = useMemo(() => {
    return month ? getSalaryWindowStatus(month, currentDate) : { isLocked: false };
  }, [month, currentDate]);

  if (!month) {
    if (!onSetUp) return null;
    return (
      <AnimatedModal isOpen={isOpen} onClose={onClose} maxWidth="440px" dataTestId="salary-setup-modal" title="Salary schedule">
        <SalarySetupForm
          bankAccounts={bankAccounts}
          wallets={wallets}
          currencySymbol={currencySymbol}
          onSetUp={onSetUp}
          onDone={onClose}
        />
      </AnimatedModal>
    );
  }

  const maxDate = month ? (() => {
    const lastD = new Date(month.year, month.month, 0).getDate();
    return `${month.year}-${String(month.month).padStart(2, '0')}-${String(lastD).padStart(2, '0')}`;
  })() : undefined;

  const handleSubmit = async (e, requestClose) => {
    e.preventDefault();
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(null);

    try {
      const parsedSafetyFloor = Math.round(Number(floorValue || 0) * 100);

      let payload;
      if (salaryLockStatus.isLocked) {
        payload = {
          safetyFloor: parsedSafetyFloor
        };
      } else {
        const parsedIncome = Math.round(Number(incomeAmount || 0) * 100);
        const selectedBankId = salaryBankAccountId
          ? (typeof salaryBankAccountId === 'object' ? (salaryBankAccountId._id || salaryBankAccountId.id) : String(salaryBankAccountId))
          : null;

        payload = {
          salaryBankAccountId: selectedBankId || null,
          incomeAmount: parsedIncome,
          safetyFloor: parsedSafetyFloor
        };
        if (dateDirty) {
          payload.salaryCreditedDate = salaryCreditedDate;
          payload.incomeCreditDate = salaryCreditedDate;
        }
        if (creditedDirty) {
          payload.isSalaryCredited = isSalaryCredited;
          if (floorDirty) payload.isSafetyFloorChosen = true;
        }
      }

      await onSave(payload);
      if (typeof onClose === 'function') {
        onClose();
      }
      if (typeof requestClose === 'function') {
        requestClose();
      }
    } catch (err) {
      setError(err.message || 'Failed to update salary details.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  };

  return (
    <AnimatedModal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="440px"
      dataTestId="salary-safeline-modal"
      title="Salary schedule"
    >
      {({ requestClose }) => (
        <form autoComplete="off" className="form-stack" onSubmit={(e) => handleSubmit(e, requestClose)}>
          {salaryLockStatus.isLocked && (
            <div className="sheet-note" data-testid="salary-lock-banner">
              <LockIcon size={16} />
              <span><strong>Salary logging locked:</strong> {String(salaryLockStatus.reason || '').replace(/\.?$/, '.')} Your minimum balance can still be changed.</span>
            </div>
          )}

          {salaryLockStatus.isMidMonthSetup && !salaryLockStatus.isLocked && (
            <div className="sheet-note is-warn" data-testid="mid-month-warning-banner">
              <ShieldAlertIcon size={16} />
              <span><strong>Notice:</strong> Because today is outside the 10-day salary window, this initial salary setup will lock immediately upon saving until next month-end.</span>
            </div>
          )}

          <div>
            <div className="sheet-group" role="group" aria-label="Salary">
              <div className="sheet-row sheet-row-stack">
                <span className="sheet-row-label">Paid into</span>
                <div className="sheet-row-value">
                  {bankAccounts.length === 0 ? (
                    <p className="hl-hint">Add a bank account first.</p>
                  ) : (
                    <AccountChips
                      label="Salary account"
                      accountType="bank"
                      accountId={salaryBankAccountId}
                      onChange={({ accountId: newId }) => setSalaryBankAccountId(newId)}
                      bankAccounts={bankAccounts}
                      currencySymbol={currencySymbol}
                      disabled={salaryLockStatus.isLocked}
                    />
                  )}
                </div>
              </div>
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="salary-amount-input">Monthly salary ({currencySymbol})</label>
                <input autoComplete="off"
                  id="salary-amount-input"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  required
                  className="sheet-row-input tabular-nums"
                  placeholder="0.00"
                  value={incomeAmount}
                  onChange={(e) => setIncomeAmount(e.target.value)}
                  disabled={salaryLockStatus.isLocked}
                />
              </div>
              <div className="sheet-row">
                <span className="sheet-row-label">Salary date</span>
                <div className="sheet-row-value">
                  <DatePicker
                    compact
                    id="salary-credit-date-input"
                    label="Salary date"
                    value={salaryCreditedDate}
                    maxDate={maxDate}
                    disabled={salaryLockStatus.isLocked}
                    required
                    onChange={(value) => {
                      setSalaryCreditedDate(value);
                      setDateDirty(true);
                      if (value) {
                        setIsSalaryCredited(true);
                        setCreditedDirty(true);
                      }
                    }}
                  />
                </div>
              </div>
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="salary-credited-checkbox">Already credited this month</label>
                <div className="sheet-row-value">
                  <Switch
                    id="salary-credited-checkbox"
                    label="Already credited this month"
                    checked={isSalaryCredited}
                    disabled={salaryLockStatus.isLocked}
                    onChange={(on) => {
                      setIsSalaryCredited(on);
                      setCreditedDirty(true);
                    }}
                  />
                </div>
              </div>
            </div>
            <p className="acct-form-note">The day your salary arrives. It can be at the end of the previous month.</p>
          </div>

          <div>
            <div className="sheet-group" role="group" aria-label="Minimum balance">
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="safeline-floor-input">Minimum balance ({currencySymbol})</label>
                <input autoComplete="off"
                  id="safeline-floor-input"
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  required
                  className="sheet-row-input tabular-nums"
                  placeholder="0.00"
                  value={floorValue}
                  onChange={(e) => {
                    setSafetyFloor(e.target.value);
                    setFloorDirty(true);
                  }}
                />
              </div>
            </div>
            <p className="acct-form-note">The plan warns you before your money drops below this.</p>
          </div>

          {error && <div className="form-error" role="alert">{error}</div>}

          <div className="sheet-actions">
            <button
              type="submit"
              className="btn-primary"
              disabled={loading || (!salaryLockStatus.isLocked && bankAccounts.length === 0)}
            >
              {loading ? 'Saving…' : (salaryLockStatus.isLocked ? 'Update minimum balance' : 'Save salary schedule')}
            </button>
          </div>
        </form>
      )}
    </AnimatedModal>
  );
}
