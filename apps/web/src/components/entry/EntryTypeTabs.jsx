import React from 'react';
import { SwitcherTrack } from '../ui/Switcher.jsx';
import { nextOption } from '../ui/CycleButton.jsx';
import { ZapIcon, PlusIcon, ArrowRightLeftIcon, TargetIcon, TrendingUpIcon, LockIcon } from '../Icons.jsx';
import { isMonthlyPlan } from './entryConstants.js';

/** The tabs' order. */
export const ENTRY_TABS = ['log', 'income', 'plan', 'transfer', 'invest'];

/** What kind of entry this is: tabs for a new one, a fixed label while editing. */
export function EntryTypeTabs({
  initialItem, mode, isRefund, moveTarget, moveOptions, currentMoveOption, handleSwitchMode, handleMoveTab
}) {
  return (
    <div
      className="modal-header-row entry-row"
    >
      {initialItem ? (
        <div className="entry-row-2">
          <div
            role="button"
            aria-label={mode === 'income' ? 'Income' : (mode === 'log' ? 'Spending' : (mode === 'transfer' ? 'Transfer' : (mode === 'invest' ? 'Invest' : 'Plan Transaction')))}
            data-active="true"
            className={`entry-edit-type is-${mode}`}
          >
            {mode === 'log' && <ZapIcon size={14} />}
            {mode === 'income' && <TrendingUpIcon size={14} />}
            {mode === 'plan' && <PlusIcon size={14} />}
            {mode === 'transfer' && <ArrowRightLeftIcon size={14} />}
            {mode === 'invest' && <TargetIcon size={14} />}
            <span>
              {mode === 'log' && (isRefund ? 'Editing refund' : 'Editing spend')}
              {mode === 'income' && (initialItem.origin === 'salary' ? 'Editing salary' : 'Editing income')}
              {mode === 'plan' && (isMonthlyPlan(initialItem) ? 'Editing repeating plan' : 'Editing planned payment')}
              {mode === 'transfer' && 'Editing transfer'}
              {mode === 'invest' && 'Editing investment'}
            </span>
            <span className="entry-note"
              title="To change the type, delete this entry and add a new one"
            >
              <LockIcon size={11} /> Type can't change
            </span>
          </div>
        </div>
      ) : (
        // A press leaves the focus, and so a phone's keyboard, on the amount
        <SwitcherTrack count={ENTRY_TABS.length} at={ENTRY_TABS.indexOf(mode)} onMouseDown={(e) => e.preventDefault()}>
          <button
            type="button"
            className={`switcher-tab ${mode === 'log' ? 'active' : ''}`}
            data-active={mode === 'log' ? 'true' : 'false'}
            onClick={() => handleSwitchMode('log')}
            aria-label="Spending"
            title="Log Spending"
          >
            <ZapIcon size={14} />
            <span>Spend</span>
          </button>
          <button
            type="button"
            className={`switcher-tab ${mode === 'income' ? 'active' : ''}`}
            data-active={mode === 'income' ? 'true' : 'false'}
            onClick={() => handleSwitchMode('income')}
            aria-label="Income"
            title="Log Income"
          >
            <TrendingUpIcon size={14} />
            <span>Income</span>
          </button>
          <button
            type="button"
            className={`switcher-tab ${mode === 'plan' ? 'active' : ''}`}
            data-active={mode === 'plan' ? 'true' : 'false'}
            onClick={() => handleSwitchMode('plan')}
            aria-label="Plan Transaction"
            title="Plan Transaction"
          >
            <PlusIcon size={14} />
            <span>Plan</span>
          </button>
          <button
            type="button"
            className={`switcher-tab ${mode === 'transfer' ? 'active' : ''} move-cycle-tab`}
            data-active={mode === 'transfer' ? 'true' : 'false'}
            data-move-target={mode === 'transfer' ? moveTarget : undefined}
            onClick={handleMoveTab}
            aria-label={mode === 'transfer' ? `Move: ${currentMoveOption.label}` : 'Move'}
            title={mode === 'transfer' && moveOptions.length > 1
              ? `Tap again for ${nextOption(moveOptions, moveTarget).label}`
              : 'Move money: between your accounts, to a card, or to a person'}
          >
            <span className="move-cycle-main">
              <ArrowRightLeftIcon size={14} />
              <span key={mode === 'transfer' ? moveTarget : 'move'}>{mode === 'transfer' ? currentMoveOption.label : 'Move'}</span>
            </span>
            {mode === 'transfer' && moveOptions.length > 1 && (
              <span className="ui-cycle-dots" aria-hidden="true">
                {moveOptions.map((o) => <span key={o.value} className={o.value === moveTarget ? 'is-on' : ''} />)}
              </span>
            )}
          </button>
          <button
            type="button"
            className={`switcher-tab ${mode === 'invest' ? 'active' : ''}`}
            data-active={mode === 'invest' ? 'true' : 'false'}
            onClick={() => handleSwitchMode('invest')}
            aria-label="Invest"
            title="Investments and assets"
          >
            <TargetIcon size={14} />
            <span>Invest</span>
          </button>
        </SwitcherTrack>
      )}

    </div>
  );
}
