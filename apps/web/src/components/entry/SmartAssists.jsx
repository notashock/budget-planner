import React from 'react';
import { formatCurrency, formatDisplayDate } from '@budget/engine';
import { SparklesIcon, AlertTriangleIcon } from '../Icons.jsx';
import { detectDuplicateSalary, detectPersonHint } from '../../utils/entryAssists.js';

/** One hint at a time while typing: a matching bill, a salary logged twice, or a person's money. */
export function SmartAssists({
  currencySymbol, month, onOpenSalarySchedule, mode, setMode, amount, description, isRefund, matchedItemId,
  setConfirmDiscard, personFunds, dismissedAssists, setDismissedAssists, setPersonPreset, setMoveTarget,
  candidateMatch, triggerExit, handleSelectMatchedItem
}) {
  const minor = Math.round(Math.abs(Number(amount) || 0) * 100);
  if (mode === 'log' && candidateMatch && !matchedItemId && !dismissedAssists.bill) {
    return (
      <div className="assist-banner" data-testid="assist-bill">
        <SparklesIcon size={14} />
        <span>
          Paying <strong>{candidateMatch.name || candidateMatch.title}</strong>
          {' '}({formatCurrency(Math.abs(candidateMatch.plannedAmount ?? candidateMatch.amount ?? 0), currencySymbol)})?
        </span>
        <div className="assist-actions">
          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, bill: true }))}>No</button>
          <button type="button" className="btn-primary" onClick={() => handleSelectMatchedItem(candidateMatch._id || candidateMatch.id)}>
            Yes, settle it
          </button>
        </div>
      </div>
    );
  }
  const salary = mode === 'income' && !dismissedAssists.salary
    ? detectDuplicateSalary({ description, amount: minor, month })
    : null;
  if (salary) {
    return (
      <div className="assist-banner tone-warn" data-testid="assist-salary">
        <AlertTriangleIcon size={14} />
        <span>
          Your <strong>{formatCurrency(salary.amount, currencySymbol)}</strong> salary
          {salary.date ? ` on ${formatDisplayDate(salary.date, false)}` : ''} is already in the plan. Logging it here counts it twice.
        </span>
        <div className="assist-actions">
          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, salary: true }))}>
            It's extra income
          </button>
          {onOpenSalarySchedule && (
            <button type="button" className="btn-primary" onClick={() => { setConfirmDiscard(false); triggerExit(() => onOpenSalarySchedule()); }}>
              Update salary instead
            </button>
          )}
        </div>
      </div>
    );
  }
  const flow = mode === 'income' || (mode === 'log' && isRefund) ? 'in' : 'out';
  const hint = (mode === 'log' || mode === 'income') && !dismissedAssists.person
    ? detectPersonHint({ description, flow, funds: personFunds })
    : null;
  if (hint) {
    const who = hint.personName || 'someone';
    const question = {
      hold: `Is this ${who === 'someone' ? "someone's" : `${who}'s`} money to keep?`,
      repaid: `Is ${who} paying back money you lent?`,
      lend: `Lending this to ${who}?`,
      return: `Giving back ${who === 'someone' ? "someone's" : `${who}'s`} money?`
    }[hint.action];
    return (
      <div className="assist-banner" data-testid="assist-person">
        <SparklesIcon size={14} />
        <span>{question} It wouldn't count as {flow === 'in' ? 'income' : 'spending'}.</span>
        <div className="assist-actions">
          <button type="button" className="btn-subtle" onClick={() => setDismissedAssists((d) => ({ ...d, person: true }))}>No</button>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              setPersonPreset({ action: hint.action, fundId: hint.fund?.id || '', personName: hint.fund ? '' : hint.personName });
              setMode('transfer');
              setMoveTarget('person');
            }}
          >
            Track as {hint.action === 'hold' || hint.action === 'return' ? 'held' : 'lent'}
          </button>
        </div>
      </div>
    );
  }
  return null;
}
