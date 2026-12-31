import React, { useState } from 'react';
import { formatCurrency } from '@budget/engine';
import { BanknoteIcon, BuildingLibraryIcon, CreditCardIcon, EditIcon, MinusIcon, PlusIcon, TrendingUpIcon, UserIcon, WalletIcon } from './Icons.jsx';
import { RollingAmount } from './motion/RollingAmount.jsx';
import { Fold } from './motion/Fold.jsx';
import { IconActions } from './IconActions.jsx';
import { holdingTypeLabel } from './HoldingForm.jsx';
import { WealthMonths } from './WealthMonths.jsx';
import { Lines, Row, Section, dayOf } from './WealthRows.jsx';

/** How much the emergency fund holds of what it has to. Always there; opens to how its total is worked out. */
function EmergencyFund({ fund, money }) {
  const [open, setOpen] = useState(false);
  if (!fund) return <Section title="Emergency fund"><div className="acct-inset acct-empty"><span>Ready once your income is logged</span></div></Section>;
  const isShort = fund.needed > fund.monthly;
  return (
    <Section title="Emergency fund" total={money(fund.target)}>
      <div className="acct-inset">
        <button type="button" className="wealth-part" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="wealth-part-name tabular-nums">{money(fund.have)}</span>
          <span className="wealth-part-amount tabular-nums">{fund.left > 0 ? `${money(fund.left)} to go` : 'Full'}</span>
          <span className="wealth-part-share tabular-nums">{percent(fund)}</span>
          <span className={`acct-row-chev${open ? ' open' : ''}`} aria-hidden="true">›</span>
          <span className="wealth-track" aria-hidden="true"><span style={{ width: percent(fund) }} /></span>
          <span className="wealth-part-note tabular-nums">
            <span>{`${fund.monthsHeld} of ${fund.months} months`}</span>
            {fund.left > 0 && <span className={isShort ? 'is-off' : undefined}>{`${isShort ? 'Needs' : 'Save'} ${money(isShort ? fund.needed : fund.monthly)} a month`}</span>}
          </span>
        </button>
        <Fold open={open}><div className="wealth-inside"><Lines lines={fund.lines} money={money} /></div></Fold>
      </div>
    </Section>
  );
}
const percent = ({ have, target }) => `${Math.min(100, Math.floor((have / target) * 100))}%`;

/** What to do first, with the reason. A step opens to the figures it comes from. */
function Steps({ plan, money }) {
  const [open, setOpen] = useState(null);
  // The emergency fund has its own place
  const steps = plan.steps.filter((s) => s.kind !== 'reserve');
  if (steps.length === 0) return null;
  return (
    <Section title="Next steps" total={plan.monthly > 0 ? `${money(plan.monthly)} a month to use` : null}>
      <ol className="acct-inset">
        {steps.map((step, i) => {
          const id = `${step.kind}-${step.id || ''}`;
          const isOpen = open === id;
          return (
            <li key={id}>
              <button type="button" className="wealth-step" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)}>
                <span className="wealth-step-number" aria-hidden="true">{i + 1}</span>
                <span className="acct-row-main">
                  <span className="wealth-step-title">{step.title}</span>
                  <span className="wealth-step-caption tabular-nums">{step.why}</span>
                </span>
                <span className="wealth-step-amounts tabular-nums">
                  {step.now > 0 && <span><strong>{money(step.now)}</strong> now</span>}
                  {step.monthly > 0 && <span><strong>{money(step.monthly)}</strong> {['trim', 'cards'].includes(step.kind) ? 'less a month' : 'a month'}</span>}
                </span>
                <span className={`acct-row-chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
              </button>
              <Fold open={isOpen}><div className="wealth-inside"><Lines lines={step.lines} money={money} /></div></Fold>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

const ACTION_LABELS = { buy: 'Bought', sell: 'Sold', payout: 'Paid you' };

/** What went into an investment or asset, what came back, and the entries behind it. */
function HoldingDetails({ holding: h, money, onMove, onOpenMove, onEdit }) {
  const [all, setAll] = useState(false);
  const moves = all ? h.moves : h.moves.slice(0, 5);
  const totals = [
    h.putIn !== null && { label: 'Put in', amount: h.putIn },
    h.gotBack > 0 && { label: 'Taken out', amount: h.gotBack },
    h.paid > 0 && { label: 'Paid you', amount: h.paid },
    h.gain !== null && h.gain !== 0 && { label: h.gain > 0 ? 'Gain' : 'Loss', amount: Math.abs(h.gain) }
  ].filter(Boolean);
  return (
    <>
      {totals.length > 0 && <Lines lines={totals} money={money} />}
      {moves.length > 0 && <h4 className="wealth-moves-title">Entries</h4>}
      {moves.length > 0 && (
        <ul className="wealth-lines wealth-moves" aria-label={`Entries of ${h.name}`}>
          {moves.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => onOpenMove(m, h)}>
                <span>{ACTION_LABELS[m.action]}<small>{[dayOf(m.date), m.note].filter(Boolean).join(' · ')}</small></span>
                <strong className="tabular-nums">{money(m.amount)}</strong>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="wealth-links">
        {h.moves.length > moves.length && <button type="button" className="wealth-link" onClick={() => setAll(true)}>All {h.moves.length}</button>}
        <IconActions actions={[
          ...(h.isClosed ? [] : [
            { label: 'Add money', icon: PlusIcon, onClick: () => onMove('buy', h) },
            { label: 'Take out', icon: MinusIcon, onClick: () => onMove('sell', h) },
            { label: 'Paid me', icon: BanknoteIcon, onClick: () => onMove('payout', h) }
          ]),
          { label: 'Edit', icon: EditIcon, onClick: () => onEdit(h) }
        ]} />
      </div>
    </>
  );
}

const namesOf = (lines) => [...new Set(lines.map((l) => l.label))].join(', ');

/** The balance sheet's figures and lists. `onAdd(kind)` and `onOpen(holding)` open the form, `onMove(action, holding)` and `onOpenMove(move, holding)` the entry sheet; rows the app works out itself open in place to what they are made of. */
export function WealthPanel({ wealth, currencySymbol = '₹', onAdd, onOpen, onMove, onOpenMove, onOpenPlan = null, onOpenAccounts = null, children = null }) {
  const money = (v) => formatCurrency(v, currencySymbol, 100, { decimals: 0 });
  const { sheet, pattern, months, shownMonth, plan, emergencyFund, details, accounts, cards, holdings, pastHoldings = [] } = wealth;
  const of = (kind) => holdings.filter((h) => h.kind === kind);
  const loans = of('loan');
  const overdrawn = accounts.filter((a) => a.balance < 0);
  const accountIcon = (a) => (a.type === 'bank' ? BuildingLibraryIcon : WalletIcon);
  const gainOf = (h) => (h.gain ? `${h.gain > 0 ? '+' : '−'}${money(Math.abs(h.gain))}` : null);
  const holdingRow = (h, Icon) => (h.kind !== 'loan' ? (
    <Row
      key={h.id}
      Icon={Icon}
      title={h.name}
      caption={[holdingTypeLabel(h.type), gainOf(h), h.monthlyIncome > 0 && `pays ${money(h.monthlyIncome)} a month`].filter(Boolean).join(' · ')}
      amount={money(h.isClosed ? h.gotBack : h.value)}
    >
      <HoldingDetails holding={h} money={money} onMove={onMove} onOpenMove={onOpenMove} onEdit={onOpen} />
    </Row>
  ) : (
    <Row
      key={h.id}
      Icon={Icon}
      title={h.name}
      caption={[holdingTypeLabel(h.type), h.rate !== null && `${h.rate}%`].filter(Boolean).join(' · ')}
      amount={money(h.value)}
      onClick={() => onOpen(h)}
    />
  ));
  const empty = (label, kind) => (
    <div className="acct-inset acct-empty">
      <button type="button" className="acct-empty-add" onClick={() => onAdd(kind)}>+ {label}</button>
    </div>
  );
  const investments = of('investment');
  const assets = of('asset');
  const total = sheet.owned + sheet.owed;

  return (
    <>
      <section className="acct-hero" aria-label="Net worth">
        <div className="acct-hero-label">Net worth</div>
        <div className="acct-hero-value tabular-nums" data-testid="wealth-net-worth"><RollingAmount value={sheet.netWorth} format={money} /></div>
        {total > 0 && (
          <span className="wealth-balance" aria-hidden="true">
            {sheet.owned > 0 && <span style={{ flexGrow: sheet.owned }} />}
            {sheet.owed > 0 && <span className="is-owed" style={{ flexGrow: sheet.owed }} />}
          </span>
        )}
        <div className="wealth-sides">
          <span>You own <strong className="tabular-nums">{money(sheet.owned)}</strong></span>
          <span>You owe <strong className="tabular-nums">{money(sheet.owed)}</strong></span>
        </div>
      </section>

      <div className="acct-col">
        <EmergencyFund fund={emergencyFund} money={money} />
        {plan && <Steps plan={plan} money={money} />}
        {!pattern && <Section title="Next steps"><div className="acct-inset acct-empty"><span>Ready after your first full month</span></div></Section>}
        <WealthMonths months={months} shownMonth={shownMonth} currencySymbol={currencySymbol} money={money} />
        {children}
      </div>

      <div className="acct-col">
        <Section title="In accounts" total={money(sheet.inAccounts)}>
          <ul className="acct-inset">
            <Row
              Icon={BanknoteIcon}
              title="Savings"
              caption={sheet.goalSavings > 0
                ? `${money(sheet.minimumBalance)} minimum · ${money(sheet.goalSavings)} goals`
                : 'Minimum balance'}
              amount={money(sheet.savings)}
            >
              <Lines lines={details.savings} money={money} link="See Plan" onLink={onOpenPlan} />
            </Row>
            <Row Icon={WalletIcon} title="For bills and spending" caption={`${money(details.everyday[details.everyday.length - 1].amount)} free to spend`} amount={money(sheet.everyday)}>
              <Lines lines={details.everyday} money={money} link="See accounts" onLink={onOpenAccounts} />
            </Row>
          </ul>
        </Section>

        <Section title="Investments" total={money(sheet.investments)}>
          {investments.length + sheet.loggedInvestments === 0 ? empty('Add an investment', 'investment') : (
            <ul className="acct-inset">
              {investments.map((h) => holdingRow(h, TrendingUpIcon))}
              {sheet.loggedInvestments > 0 && (
                <Row Icon={TrendingUpIcon} title="Logged in Transactions" caption={namesOf(details.logged)} amount={money(sheet.loggedInvestments)}>
                  <Lines lines={details.logged} money={money} />
                  <div className="wealth-links"><IconActions actions={[{ label: 'Update value', icon: EditIcon, onClick: () => onAdd('investment') }]} /></div>
                </Row>
              )}
            </ul>
          )}
        </Section>

        <Section title="Assets" total={money(sheet.assets + sheet.lent)}>
          {assets.length === 0 && sheet.lent === 0 ? empty('Add an asset', 'asset') : (
            <ul className="acct-inset">
              {assets.map((h) => holdingRow(h, BanknoteIcon))}
              {sheet.lent > 0 && (
                <Row Icon={UserIcon} title="Lent to people" caption={namesOf(details.lent)} amount={money(sheet.lent)}>
                  <Lines lines={details.lent} money={money} link="See accounts" onLink={onOpenAccounts} />
                </Row>
              )}
            </ul>
          )}
        </Section>

        {pastHoldings.length > 0 && (
          <Section title="Sold">
            <ul className="acct-inset">{pastHoldings.map((h) => holdingRow(h, h.kind === 'asset' ? BanknoteIcon : TrendingUpIcon))}</ul>
          </Section>
        )}

        <Section title="You owe" total={money(sheet.owed)}>
          {sheet.owed === 0 && loans.length === 0 ? empty('Add a loan', 'loan') : (
            <ul className="acct-inset">
              {loans.map((h) => holdingRow(h, BuildingLibraryIcon))}
              {cards.map((c) => <Row key={c.id} Icon={CreditCardIcon} tone="credit" title={c.name} caption="Billed" amount={money(c.owed)} />)}
              {overdrawn.map((a) => <Row key={a.id} Icon={accountIcon(a)} title={a.name} caption="Overdrawn" amount={money(-a.balance)} />)}
              {sheet.held > 0 && (
                <Row Icon={UserIcon} title="Held for people" caption={namesOf(details.held)} amount={money(sheet.held)}>
                  <Lines lines={details.held} money={money} link="See accounts" onLink={onOpenAccounts} />
                </Row>
              )}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
