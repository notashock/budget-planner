import React, { useEffect, useRef, useState } from 'react';
import { formatCurrencyWhole, formatDisplayDate, getSalaryReminder } from '@budget/engine';
import { AccountChips } from './AccountChips.jsx';
import { AnimatedModal } from './AnimatedModal.jsx';
import { DatePicker } from './DatePicker.jsx';
import { BanknoteIcon } from './Icons.jsx';
import { Button } from './ui/Button.jsx';
import { localTodayIso } from '../utils/localDate.js';

/** On Plan from three days before the predicted payday until the salary is logged (ADR 0099). */
export function SalaryReminder({ month, today = localTodayIso(), onLogSalary }) {
  const reminder = getSalaryReminder(month?.nextSalary, today);
  if (!reminder) return null;
  const amount = month.incomeAmount > 0 ? `${formatCurrencyWhole(month.incomeAmount, month.currencySymbol)} · ` : '';
  return (
    <section className={`salary-reminder ${reminder.isLate ? 'is-late' : ''}`} role="status" data-testid="salary-reminder">
      <BanknoteIcon size={20} />
      <div className="salary-reminder-text">
        <strong>{reminder.title}</strong>
        <span className="tabular-nums">{amount}{formatDisplayDate(month.nextSalary.expectedDate)}</span>
      </div>
      <Button size="sm" variant="primary" onClick={onLogSalary}>Log salary</Button>
    </section>
  );
}

const inMajor = (minor) => (minor ? String(minor / 100) : '');

/** Logs the next salary: this cycle ends the day before it and the next one starts. */
export function LogSalarySheet({ isOpen, onClose, bankAccounts = [], currencySymbol = '₹', loadSalaryWindow, onLog }) {
  const today = localTodayIso();
  const [salary, setSalary] = useState(null); // what the server says about it: dates, amount, account
  const [amount, setAmount] = useState('');
  const [accountId, setAccountId] = useState('');
  const [date, setDate] = useState(today);
  const [floor, setFloor] = useState('');
  const [floorTyped, setFloorTyped] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return undefined;
    let isCurrent = true;
    setSalary(null);
    setError('');
    setDate(localTodayIso());
    setFloorTyped(false);
    loadSalaryWindow().then((w) => {
      if (!isCurrent) return;
      if (!w?.period) return setError('There is no open month to log a salary in.');
      setSalary(w);
      setAmount(inMajor(w.amount));
      setFloor(inMajor(w.minimumBalance));
      const banks = bankAccounts.map((b) => String(b.id || b._id));
      setAccountId(banks.includes(String(w.accountId)) ? String(w.accountId) : banks[0] || '');
      return undefined;
    }).catch((err) => isCurrent && setError(err?.message || 'Could not load your salary details.'));
    return () => { isCurrent = false; };
    // Read once per opening: a refresh behind the sheet must not undo what was typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const save = async (event, requestClose) => {
    event.preventDefault();
    if (savingRef.current || !salary) return;
    const minor = Math.round(Number(amount || 0) * 100);
    if (!(minor > 0)) {
      setError('Enter the amount you received.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onLog(salary.period, {
        amount: minor,
        date,
        bankAccountId: accountId || undefined,
        // The user is logging a salary that is past its window, so it did come late
        ...(salary.state === 'late' ? { late: true } : {}),
        ...(floorTyped ? { safetyFloor: Math.round(Number(floor || 0) * 100) } : {})
      });
      requestClose();
    } catch (err) {
      setError(err?.message || 'Salary not logged. Please try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <AnimatedModal isOpen={isOpen} onClose={onClose} maxWidth="440px" dataTestId="log-salary-sheet" title="Log salary">
      {({ requestClose }) => (
        <form autoComplete="off" className="form-stack" onSubmit={(e) => save(e, requestClose)}>
          <div className="sheet-group" role="group" aria-label="Salary">
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="log-salary-amount">Amount ({currencySymbol})</label>
              <input autoComplete="off" id="log-salary-amount" type="number" inputMode="decimal" step="0.01" min="0"
                className="sheet-row-input tabular-nums" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="sheet-row sheet-row-stack">
              <span className="sheet-row-label">Paid into</span>
              <div className="sheet-row-value">
                <AccountChips
                  label="Salary account"
                  accountType="bank"
                  accountId={accountId}
                  onChange={(next) => setAccountId(next.accountId)}
                  bankAccounts={bankAccounts}
                  currencySymbol={currencySymbol}
                />
              </div>
            </div>
            <div className="sheet-row">
              <span className="sheet-row-label">Paid on</span>
              <div className="sheet-row-value">
                <DatePicker compact label="Paid on" value={date} minDate={salary?.opensOn} maxDate={today} required onChange={setDate} />
              </div>
            </div>
            <div className="sheet-row">
              <label className="sheet-row-label" htmlFor="log-salary-floor">Minimum balance ({currencySymbol})</label>
              <input autoComplete="off" id="log-salary-floor" type="number" inputMode="decimal" step="0.01" min="0"
                className="sheet-row-input tabular-nums" placeholder="0.00" value={floor}
                onChange={(e) => { setFloor(e.target.value); setFloorTyped(true); }} />
            </div>
          </div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <div className="sheet-actions">
            <button type="submit" className="btn-primary" disabled={saving || !salary}>{saving ? 'Saving…' : 'Log salary'}</button>
          </div>
        </form>
      )}
    </AnimatedModal>
  );
}
