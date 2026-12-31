import React, { useState, useEffect, useRef } from 'react';
import { AccountChips } from '../components/AccountChips.jsx';
import { formatCurrency, formatDisplayDate } from '@budget/engine';
import { PlusIcon, AlertTriangleIcon, CheckCircleIcon, CalendarIcon } from '../components/Icons.jsx';
import { ScreenHeader } from '../components/ScreenHeader.jsx';
import { AnimatedModal } from '../components/AnimatedModal.jsx';
import { CycleButton } from '../components/ui/CycleButton.jsx';
import { DatePicker } from '../components/DatePicker.jsx';
import { localTodayIso } from '../utils/localDate.js';
import { GoalEditForm } from '../components/GoalEditForm.jsx';
import { ActionMenu } from '../components/ActionMenu.jsx';
import { recommendationNotes } from '../utils/recommendationNotes.js';
import { useBackLayer } from '../hooks/useBackLayer.js';
import { WealthPreview } from '../components/MonthPreview.jsx';
import { WealthPanel } from '../components/WealthPanel.jsx';
import { HoldingForm } from '../components/HoldingForm.jsx';
import { Button } from '../components/ui/Button.jsx';
import { useConfirm } from '../components/ui/ConfirmDialog.jsx';
import { api } from '../api.js';

const PAST = new Set(['completed', 'achieved', 'cancelled', 'dropped']);
const idOf = (g) => g._id || g.id;
/** A move as the entry sheet takes an entry to edit. */
const moveAsEntry = (move, holding) => ({
  id: move.ids[0], name: holding.name, amount: move.amount, date: move.date, note: move.note, accountId: move.accountId,
  holdingId: holding.id, holdingRole: { buy: 'buy', sell: 'back', payout: 'payout' }[move.action], isIncome: move.action === 'payout'
});
const priorityLabel = (p) => (p === 0 ? 'High' : p === 1 ? 'Medium' : 'Low');

/**
 * The Wealth tab (ADR 0098): the balance sheet as it is today, what to do next, and the goals.
 * A past month shows its goals alone.
 *
 * Goals (redesign §4.4): a "Ready to buy" shelf (fits this month without dropping below the
 * minimum), then Saving, Scheduled and Later lists. ＋ opens the new-goal sheet; a row opens
 * the goal's own page with its one action. The server checks each goal: against the month's plan,
 * or without a month (variable income, ADR 0082) against the money there is today.
 */
export function GoalsScreen({
  month,
  goals = [],
  simulation = null,
  bankAccounts = [],
  wallets = [],
  isReviewMode = false,
  // The month is over: it shows what the month added instead of today's balance sheet
  isPreview = isReviewMode,
  onOpenPlan,
  onOpenAccounts,
  // Opens the entry sheet: (mode, preset, item)
  onOpenEntry,
  // Rises when the entry sheet changed an investment or asset
  wealthVersion = 0,
  onCreateGoal,
  onConvertGoalToItem,
  onDeferGoal,
  onReactivateGoal,
  onDeleteGoal,
  onUpdateGoal
}) {
  const [editingGoal, setEditingGoal] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [showPast, setShowPast] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [goalName, setGoalName] = useState('');
  const [goalAmount, setGoalAmount] = useState('');
  const [priority, setPriority] = useState(0);
  const [wantedBy, setWantedBy] = useState('');
  const [goalError, setGoalError] = useState('');
  const [goalSubmitting, setGoalSubmitting] = useState(false);
  const goalSubmittingRef = useRef(false);
  const [actingGoalId, setActingGoalId] = useState(null);
  const actingGoalIdRef = useRef(null);

  const confirm = useConfirm();
  const [wealth, setWealth] = useState(null);
  const [wealthFailed, setWealthFailed] = useState(false);
  const [wealthRequest, setWealthRequest] = useState(0);
  // The open form: { kind, holding: the one being edited or null }
  const [form, setForm] = useState(null);
  // Entries and bills move balances and what Plan holds back, and goals are part of the plan
  const held = simulation?.safeVelocity;
  const wealthKey = [...bankAccounts, ...wallets].map((a) => a.currentBalance).concat(goals.map((g) => `${idOf(g)}${g.status}${g.targetAmount}${g.targetDate}`),
    simulation?.todayBalance, simulation?.safetyFloor, held?.committedUpcomingItems, held?.goalReserve, held?.heldReserve, held?.cardReserve).join(',');
  useEffect(() => {
    if (isPreview) return undefined;
    let live = true;
    setWealthFailed(false);
    api.getWealth()
      .then((page) => { if (live) setWealth(page); })
      .catch(() => { if (live) setWealthFailed(true); });
    return () => { live = false; };
  }, [isPreview, wealthKey, wealthRequest, wealthVersion]);

  const allAccounts = [...bankAccounts, ...wallets];
  const primaryBank = bankAccounts.find((b) => b.isPrimary) || bankAccounts[0];
  const defaultSourceKey = primaryBank ? `bank_${idOf(primaryBank)}` : (wallets[0] ? `wallet_${idOf(wallets[0])}` : '');
  const [fundingSourceKey, setFundingSourceKey] = useState(defaultSourceKey);

  useEffect(() => {
    if (!fundingSourceKey && defaultSourceKey) setFundingSourceKey(defaultSourceKey);
  }, [defaultSourceKey]);

  const currencySymbol = month?.currencySymbol || '₹';
  const money = (v) => formatCurrency(v, currencySymbol, 100, { decimals: 0 });

  const kindOf = (g) => {
    if (PAST.has(g.status)) return 'past';
    if (g.status === 'scheduled' || g.status === 'ready') return 'scheduled';
    if (g.status === 'deferred') return 'later';
    return g.recommendation?.feasible && g.recommendation?.recommendedDate ? 'ready' : 'saving';
  };
  const groups = { ready: [], saving: [], scheduled: [], later: [], past: [] };
  goals.forEach((g) => groups[kindOf(g)].push(g));
  const openGoal = openId ? goals.find((g) => String(idOf(g)) === String(openId)) : null;
  useBackLayer(Boolean(openGoal), () => setOpenId(null));

  const fundingName = (g) => {
    const fid = g.fundingAccountId || g.fundingBankAccountId?._id || g.fundingBankAccountId || g.fundingWalletId?._id || g.fundingWalletId;
    return allAccounts.find((a) => String(idOf(a)) === String(fid))?.name || null;
  };

  const captionFor = (g) => {
    const rec = g.recommendation;
    switch (kindOf(g)) {
      case 'ready': return !month ? 'Fits what you have now' : `${rec.status === 'tight' ? 'Tight' : 'Safe'} from ${formatDisplayDate(rec.recommendedDate, true)}`;
      case 'saving': return rec?.projectedFloorDeficit ? `${money(Math.abs(rec.projectedFloorDeficit))} short ${month ? 'this month' : 'right now'}` : `Doesn't fit ${month ? 'this month' : 'right now'}`;
      case 'scheduled': return month ? 'In this month’s plan' : 'Planned';
      case 'later': return g.deferredReason || 'Deferred to next month';
      default: return g.status === 'dropped' || g.status === 'cancelled' ? 'Dropped' : 'Bought';
    }
  };

  const handleAction = async (actionFn, goalId) => {
    if (actingGoalIdRef.current || !actionFn) return;
    actingGoalIdRef.current = goalId;
    setActingGoalId(goalId);
    try {
      await actionFn(goalId);
    } finally {
      actingGoalIdRef.current = null;
      setActingGoalId(null);
    }
  };

  const handleAddGoal = async (e, requestClose) => {
    e.preventDefault();
    if (goalSubmittingRef.current || !goalName.trim() || !goalAmount || isNaN(Number(goalAmount))) return;
    goalSubmittingRef.current = true;
    setGoalSubmitting(true);
    setGoalError('');
    try {
      const payload = { name: goalName.trim(), targetAmount: Math.round(Number(goalAmount) * 100), priority: Number(priority) || 0 };
      if (wantedBy) payload.targetDate = wantedBy;
      if (fundingSourceKey.startsWith('bank_')) {
        payload.fundingSourceType = 'bank';
        payload.fundingBankAccountId = fundingSourceKey.slice(5);
      } else if (fundingSourceKey.startsWith('wallet_')) {
        payload.fundingSourceType = 'wallet';
        payload.fundingWalletId = fundingSourceKey.slice(7);
      }
      await onCreateGoal?.(payload);
      setGoalName('');
      setGoalAmount('');
      setPriority(0);
      setWantedBy('');
      if (typeof requestClose === 'function') requestClose(); else setNewOpen(false);
    } catch (err) {
      setGoalError(err?.message || 'Could not save this goal. Please try again.');
    } finally {
      goalSubmittingRef.current = false;
      setGoalSubmitting(false);
    }
  };

  const openNewGoal = () => { setGoalError(''); setNewOpen(true); };

  const goalList = (title, list) => (list.length === 0 ? null : (
    <section className="acct-section" aria-label={title}>
      <h2 className="acct-section-title">{title}</h2>
      <ul className="acct-inset">
        {list.map((g) => (
          <li key={idOf(g)}>
            <button type="button" className={`acct-row goal-row goal-${kindOf(g)}`} onClick={() => setOpenId(idOf(g))}>
              <span className="acct-row-main">
                <span className="acct-row-title">{g.name}</span>
                <span className="acct-row-caption"><span className="acct-row-caption-text">{captionFor(g)}</span></span>
              </span>
              <span className="acct-row-balance tabular-nums">{money(g.targetAmount)}</span>
              <span className="acct-row-chev" aria-hidden="true">›</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  ));

  const renderGoalPage = (g) => {
    const kind = kindOf(g);
    const rec = g.recommendation;
    const id = idOf(g);
    const busy = actingGoalId === id;
    const notes = recommendationNotes(rec, { money, date: (d) => formatDisplayDate(d, true) });
    const primaryAction = isReviewMode ? null
      : kind === 'ready' ? { label: busy ? 'Scheduling…' : 'Schedule', fn: onConvertGoalToItem }
        : kind === 'saving' && month ? { label: busy ? 'Deferring…' : 'Defer to next month', fn: onDeferGoal }
          : kind === 'later' && onReactivateGoal ? { label: busy ? 'Reactivating…' : 'Reactivate', fn: onReactivateGoal }
            : null;
    const menu = [];
    if (onUpdateGoal) menu.push({ label: 'Edit goal', onClick: () => setEditingGoal(g) });
    if (onDeleteGoal) menu.push({ label: 'Delete', danger: true, onClick: () => { setOpenId(null); onDeleteGoal(id); } });
    return (
      <div className="acct-page" data-testid="goal-page">
        <button type="button" className="acct-back" onClick={() => setOpenId(null)}>‹ Wealth</button>
        <ScreenHeader
          title={g.name}
          actions={!isReviewMode && menu.length > 0 && <ActionMenu label={`More actions for ${g.name}`} items={menu} />}
        />
        <section className="acct-hero" aria-label="Price">
          <div className="acct-hero-value tabular-nums">{money(g.targetAmount)}</div>
          <p className="acct-hero-caption">{priorityLabel(g.priority)} priority</p>
        </section>

        <div className={`goal-verdict goal-verdict-${kind}`} role="note">
          {kind === 'ready' && <><CalendarIcon size={14} /><span>{month ? <>Fits this month. Safe to buy from <strong>{formatDisplayDate(rec.recommendedDate, true)}</strong></> : 'Fits what you have now'}{rec.savingsBuffer ? <>, keeping <strong className="tabular-nums">{money(rec.savingsBuffer)}</strong> spare</> : null}.</span></>}
          {kind === 'saving' && <><AlertTriangleIcon size={14} /><span>Doesn&rsquo;t fit {month ? 'this month' : 'right now'}{rec?.projectedFloorDeficit ? <>: it would take you <strong className="tabular-nums">{money(Math.abs(rec.projectedFloorDeficit))}</strong> below your minimum{rec.lowestDate ? ` on ${formatDisplayDate(rec.lowestDate, true)}` : ''}</> : null}.</span></>}
          {kind === 'scheduled' && <><CheckCircleIcon size={14} /><span>{month ? 'Scheduled in this month’s plan.' : 'Planned as a payment.'}</span></>}
          {kind === 'later' && <><AlertTriangleIcon size={14} /><span>{g.deferredReason || 'Deferred to next month.'}</span></>}
          {kind === 'past' && <><CheckCircleIcon size={14} /><span>{captionFor(g)}.</span></>}
        </div>

        {(kind === 'ready' || kind === 'saving') && notes.length > 0 && (
          <ul className="goal-notes" aria-label="Details">
            {notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}

        <ul className="acct-inset">
          <li className="acct-kv"><span>Pay from</span><span>{fundingName(g) || 'Primary account'}</span></li>
          {g.targetDate && <li className="acct-kv"><span>Wanted by</span><span className="tabular-nums">{formatDisplayDate(g.targetDate, true)}</span></li>}
        </ul>

        {primaryAction && (
          <button type="button" className="btn-primary goal-page-action" disabled={busy} onClick={() => handleAction(primaryAction.fn, id)}>
            {primaryAction.label}
          </button>
        )}
      </div>
    );
  };

  const hasCurrent = groups.ready.length + groups.saving.length + groups.scheduled.length + groups.later.length > 0;

  const goalLists = (
    <>
      {groups.ready.length > 0 && (
        <section className="acct-section" aria-label="Ready to buy">
          <h2 className="acct-section-title">Ready to buy</h2>
          <div className="goal-shelf">
            {groups.ready.map((g) => (
              <button type="button" key={idOf(g)} className="goal-shelf-card" onClick={() => setOpenId(idOf(g))}>
                <span className="goal-shelf-name">{g.name}</span>
                <span className="goal-shelf-amount tabular-nums">{money(g.targetAmount)}</span>
                <span className="goal-shelf-caption">{captionFor(g)}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {goalList('Saving for', groups.saving)}
      {goalList('Scheduled', groups.scheduled)}
      {goalList('Later', groups.later)}
      {showPast && goalList('Past goals', groups.past)}

      {!hasCurrent && !(showPast && groups.past.length) && (
        <div className="acct-inset acct-empty">
          {isPreview ? <span>No purchase goals this month</span> : (
            <button type="button" className="acct-empty-add" onClick={openNewGoal}>+ Add something you want to buy</button>
          )}
        </div>
      )}
    </>
  );

  const openInvest = (action, about = {}) => onOpenEntry?.('invest', { invest: { action, ...about } });
  // Already logged investments are given a value; the rest starts as money paid
  const addHolding = (kind) => (kind === 'loan' ? setForm({ kind, holding: null }) : openInvest(kind === 'investment' && logged > 0 ? 'own' : 'buy', { kind }));
  const logged = wealth?.sheet.loggedInvestments || 0;
  // Both answer with the whole page
  const saveHolding = async (values, requestClose) => {
    const { kind, holding } = form;
    setWealth(await (holding ? api.updateHolding(holding.id, values) : api.addHolding({ kind, ...values })));
    requestClose();
  };
  const deleteHolding = async (requestClose) => {
    const { holding } = form;
    if (!(await confirm({ title: `Delete ${holding.name}?`, confirmLabel: 'Delete', danger: true }))) return false;
    setWealth(await api.deleteHolding(holding.id));
    requestClose();
    return true;
  };

  return (
    <div className={`screen-content${!openGoal && (wealth || isPreview) ? ' acct-overview' : ''}`}>
      {openGoal ? renderGoalPage(openGoal) : (
        <>
          <ScreenHeader
            title="Wealth"
            actions={(
              <>
                {!isPreview && (
                  <ActionMenu
                    label="Add"
                    className="acct-add-menu"
                    tone="tinted"
                    triggerContent={<PlusIcon size={16} />}
                    items={[
                      { label: 'Goal', onClick: openNewGoal },
                      { label: 'Investment', onClick: () => openInvest('buy', { kind: 'investment' }) },
                      { label: 'Asset', onClick: () => openInvest('buy', { kind: 'asset' }) },
                      { label: 'Loan', onClick: () => setForm({ kind: 'loan', holding: null }) }
                    ]}
                  />
                )}
                {groups.past.length > 0 && (
                  <ActionMenu
                    label="Goal options"
                    items={[{ label: showPast ? 'Hide past goals' : 'Past goals', onClick: () => setShowPast((v) => !v) }]}
                  />
                )}
              </>
            )}
          />
          {isPreview && month ? (
            <WealthPreview year={month.year} month={month.month} currencySymbol={currencySymbol} version={simulation}>
              {goalLists}
            </WealthPreview>
          ) : wealth ? (
            <WealthPanel
              wealth={wealth}
              currencySymbol={currencySymbol}
              onAdd={addHolding}
              onMove={(action, holding) => openInvest(action, { holdingId: holding.id })}
              onOpenMove={(move, holding) => onOpenEntry?.('invest', null, moveAsEntry(move, holding))}
              onOpenPlan={onOpenPlan}
              onOpenAccounts={onOpenAccounts}
              onOpen={(holding) => setForm({ kind: holding.kind, holding })}
            >
              {goalLists}
            </WealthPanel>
          ) : (
            <>
              {wealthFailed && (
                <div className="acct-inset acct-empty wealth-failed" role="alert">
                  <span>Could not load your balance sheet.</span>
                  <Button size="sm" onClick={() => setWealthRequest((n) => n + 1)}>Retry</Button>
                </div>
              )}
              {goalLists}
            </>
          )}
        </>
      )}

      <AnimatedModal
        isOpen={Boolean(form)}
        onClose={() => setForm(null)}
        maxWidth="440px"
        dataTestId="holding-modal"
        title={form ? `${form.holding ? 'Edit' : 'Add'} ${form.kind}` : ''}
      >
        {({ requestClose }) => form && (
          <HoldingForm
            kind={form.kind}
            holding={form.holding}
            logged={logged}
            // Usually one investment holds what is logged
            includeLogged={form.holding ? form.holding.includesLogged : !wealth?.holdings.some((h) => h.includesLogged)}
            currencySymbol={currencySymbol}
            onSubmit={(values) => saveHolding(values, requestClose)}
            onDelete={() => deleteHolding(requestClose)}
          />
        )}
      </AnimatedModal>

      <AnimatedModal isOpen={newOpen} onClose={() => setNewOpen(false)} maxWidth="440px" dataTestId="goal-new-modal" title="New goal">
        {({ requestClose }) => (
          <form autoComplete="off" className="form-stack" onSubmit={(e) => handleAddGoal(e, requestClose)}>
            <div className="modal-amount-dock">
              <span className="modal-amount-prefix">{currencySymbol}</span>
              <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                id="goal-new-price"
                className="tabular-nums modal-amount-input entry-text"
                type="number"
                inputMode="decimal"
                min="0"
                step="0.01"
                required
                placeholder="0.00"
                aria-label={`Price (${currencySymbol})`}
                value={goalAmount}
                onChange={(e) => setGoalAmount(e.target.value)}
              />
            </div>
            <div className="sheet-group" role="group" aria-label="Details">
              <div className="sheet-row">
                <label className="sheet-row-label" htmlFor="goal-new-name">Goal</label>
                <input autoComplete="off" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" data-form-type="other"
                  id="goal-new-name"
                  className="sheet-row-input"
                  type="text"
                  required
                  maxLength={80}
                  placeholder="e.g. Headphones, laptop"
                  value={goalName}
                  onChange={(e) => setGoalName(e.target.value)}
                />
              </div>
              <div className="sheet-row">
                <span className="sheet-row-label">Priority</span>
                <div className="sheet-row-value">
                  <CycleButton
                    label="Priority"
                    options={[0, 1, 2].map((p) => ({ value: p, label: priorityLabel(p) }))}
                    value={priority}
                    onChange={setPriority}
                  />
                </div>
              </div>
              <div className="sheet-row">
                <span className="sheet-row-label">Wanted by</span>
                <div className="sheet-row-value">
                  <DatePicker compact label="Wanted by" value={wantedBy} onChange={setWantedBy} minDate={localTodayIso()} placeholder="No date" />
                </div>
              </div>
              {allAccounts.length > 0 && (
                <div className="sheet-row sheet-row-stack">
                  <span className="sheet-row-label">Pay from</span>
                  <div className="sheet-row-value">
                    <AccountChips
                      label="Pay from"
                      dataTestId="goal-new-account"
                      accountType={fundingSourceKey.startsWith('wallet_') ? 'wallet' : 'bank'}
                      accountId={fundingSourceKey.replace(/^(bank|wallet)_/, '')}
                      onChange={({ accountType: t, accountId: newId }) => setFundingSourceKey(`${t === 'wallet' ? 'wallet' : 'bank'}_${newId}`)}
                      bankAccounts={bankAccounts}
                      wallets={wallets}
                      currencySymbol={currencySymbol}
                    />
                  </div>
                </div>
              )}
            </div>
            {goalError && <div className="form-error" role="alert">{goalError}</div>}
            <div className="sheet-actions">
              <button type="submit" className="btn-primary" disabled={goalSubmitting || !goalName || !goalAmount}>
                {goalSubmitting ? 'Checking…' : 'Set purchase goal'}
              </button>
            </div>
          </form>
        )}
      </AnimatedModal>

      <AnimatedModal isOpen={Boolean(editingGoal)} onClose={() => setEditingGoal(null)} maxWidth="440px" dataTestId="goal-edit-modal" title="Edit goal">
        {editingGoal && (
          <GoalEditForm
            goal={editingGoal}
            bankAccounts={bankAccounts}
            wallets={wallets}
            currencySymbol={currencySymbol}
            onCancel={() => setEditingGoal(null)}
            onSubmit={async (updates) => {
              await onUpdateGoal(idOf(editingGoal), updates);
              setEditingGoal(null);
            }}
          />
        )}
      </AnimatedModal>
    </div>
  );
}
