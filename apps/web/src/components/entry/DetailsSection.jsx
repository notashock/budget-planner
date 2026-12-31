import React from 'react';
import { SparklesIcon, CalendarIcon } from '../Icons.jsx';
import { DatePicker } from '../DatePicker.jsx';
import { AccountChips } from '../AccountChips.jsx';
import { PlaceField } from '../PlaceField.jsx';
import { PLACE_REQUIRED } from './entryConstants.js';

/** What for, which account, when and where. */
export function DetailsSection({
  onOpenAddBank, initialItem, bankAccounts, wallets, currencySymbol, month, simulation, accountSimulations,
  creditCards, mode, todayStr, yesterdayStr, accountType, setAccountType, accountId, setAccountId,
  description, date, setDate, place, setPlace, placeChips, itemType, dayOfMonth, setDayOfMonth, isPaid,
  recommending, recNotes, setRecNotes, formError, setFormError, planMinDate, triggerExit,
  handleDescriptionChange, handleRecommendDate, hasZeroAccounts, accountRowLabel
}) {
  return (
    <div className="sheet-group" role="group" aria-label="Details">
      <div className="sheet-row">
        <label className="sheet-row-label" htmlFor="entry-what-for">
          {mode === 'plan' ? 'Name' : mode === 'transfer' ? 'Note' : 'What for'}
        </label>
        <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
          id="entry-what-for"
          type="text"
          className="sheet-row-input"
          required={mode === 'plan'}
          placeholder={
            mode === 'log'
              ? 'Grocery, metro, coffee…'
              : mode === 'income'
              ? 'Salary payout…'
              : mode === 'plan'
              ? 'Rent, electricity…'
              : 'Optional note'
          }
          value={description}
          onChange={(e) => handleDescriptionChange(e.target.value)}
        />
      </div>

      <div className="sheet-row sheet-row-stack">
        <span className="sheet-row-label">{accountRowLabel}</span>
        <div className="sheet-row-value">
          {hasZeroAccounts ? (
            <div className="entry-box-4">
              <div className="entry-note-3">Bank Account Required</div>
              <div className="entry-note-4">
                You must register a bank account before recording transactions.
              </div>
              <button
                type="button"
                className="btn-primary entry-btn-4"
                onClick={() => {
                  triggerExit(() => {
                    onOpenAddBank?.();
                  });
                }}
              >
                + Add Bank Account
              </button>
            </div>
          ) : (
            <AccountChips
              label={accountRowLabel}
              dataTestId="entry-account-chips"
              accountType={accountType}
              accountId={accountId}
              onChange={({ accountType: newType, accountId: newId }) => {
                setAccountType(newType);
                setAccountId(newId);
              }}
              bankAccounts={bankAccounts}
              wallets={wallets}
              creditCards={mode === 'log' || mode === 'plan' ? creditCards : []}
              currencySymbol={currencySymbol}
              simulation={simulation}
              accountSimulations={accountSimulations}
            />
          )}
        </div>
      </div>

      <div className="sheet-row sheet-row-stack">
        <span className="sheet-row-label">
          When
          {mode === 'plan' && !isPaid && itemType !== 'recurring' && (
            <button
              type="button"
              className="sparkle-action-link entry-btn-3"
              style={{ marginLeft: 8 }}
              onClick={handleRecommendDate}
              disabled={recommending}
              title="Recommend best safe date that keeps you above your minimum balance"
            >
              <SparklesIcon size={11} className={recommending ? 'sparkle-spin-icon' : ''} />
              <span>{recommending ? 'Finding a date…' : 'Pick a safe date'}</span>
            </button>
          )}
        </span>
        <div className="sheet-row-value">
          {mode === 'plan' && itemType === 'recurring' ? (
            <div className="modal-day-stepper-dock" title="Day of month (1 - 31)">
              <CalendarIcon size={14} color="var(--text-secondary)" />
              <span>Day</span>
              <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                type="number"
                inputMode="numeric"
                min="1"
                max="31"
                required
                value={dayOfMonth}
                onChange={(e) => setDayOfMonth(Math.max(1, Math.min(31, parseInt(e.target.value, 10) || 1)))}
              />
            </div>
          ) : (
            <div className="entry-when-row">
              {mode !== 'plan' && (
                <div className="entry-pill-strip">
                  <button
                    type="button"
                    className={`entry-choice-pill ${date === todayStr ? 'is-selected' : ''}`}
                    onClick={() => setDate(todayStr)}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    className={`entry-choice-pill ${date === yesterdayStr ? 'is-selected' : ''}`}
                    onClick={() => setDate(yesterdayStr)}
                  >
                    Yesterday
                  </button>
                </div>
              )}
              <DatePicker
                compact
                value={date}
                onChange={(d) => { setDate(d); setRecNotes([]); }}
                placeholder="Pick date"
                month={month}
                required={mode !== 'plan'}
                minDate={mode === 'plan' ? planMinDate : null}
                maxDate={mode === 'plan' ? null : todayStr}
              />
            </div>
          )}
        </div>
        {mode === 'plan' && recNotes.length > 0 && (
          <ul className="entry-rec-notes" aria-label="About this date">
            {recNotes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
      </div>

      {(mode === 'log' || mode === 'income') && (
        <div className="sheet-row sheet-row-stack">
          <label className="sheet-row-label" htmlFor="entry-place">Place</label>
          <div className="sheet-row-value">
            <PlaceField
              value={place}
              onChange={(v) => { setPlace(v); if (formError === PLACE_REQUIRED && v?.name?.trim()) setFormError(''); }}
              recent={placeChips}
              prefetch={!initialItem}
              required
              missing={formError === PLACE_REQUIRED ? PLACE_REQUIRED : ''}
            />
          </div>
        </div>
      )}
    </div>
  );
}
