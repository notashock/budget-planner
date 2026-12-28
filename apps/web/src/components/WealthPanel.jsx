import React, { useState } from 'react';
import { formatCurrency } from '@budget/engine';
import { BanknoteIcon, BuildingLibraryIcon, CreditCardIcon, TrendingUpIcon, UserIcon, WalletIcon } from './Icons.jsx';
import { RollingAmount } from './motion/RollingAmount.jsx';
import { Fold } from './motion/Fold.jsx';
import { holdingTypeLabel } from './HoldingForm.jsx';
import { WealthMonths } from './WealthMonths.jsx';
import { Lines, Row, Section } from './WealthRows.jsx';

/** What to do first, with the reason. A step opens to the figures it comes from. */
function Steps({ plan, money }) {
  const [open, setOpen] = useState(null);
  return (
    <Section title="Next steps" total={plan.monthly > 0 ? `${money(plan.monthly)} a month to use` : null}>
      <ol className="acct-inset">
        {plan.steps.map((step, i) => {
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
                  {step.monthly > 0 && <span><strong>{money(step.monthly)}</strong> {step.kind === 'trim' ? 'less a month' : 'a month'}</span>}
                </span>
                <span className={`acct-row-chev${isOpen ? ' open' : ''}`} aria-hidden="true">›</span>
                {step.kind === 'reserve' && (
                  <span className="wealth-track" aria-hidden="true"><span style={{ width: `${step.target > 0 ? Math.min(100, (step.have / step.target) * 100) : 100}%` }} /></span>
                )}
              </button>
              <Fold open={isOpen}><div className="wealth-inside"><Lines lines={step.lines} money={money} /></div></Fold>
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

const namesOf = (people) => people.map((p) => p.label).join(', ');

/** The balance sheet's figures and lists. `onAdd(kind)` and `onOpen(holding)` open the form; rows the app works out itself open in place to what they are made of. */
export function WealthPanel({ wealth, currencySymbol = '₹', onAdd, onOpen, onOpenPlan = null, onOpenAccounts = null, children = null }) {
  const money = (v) => formatCurrency(v, currencySymbol, 100, { decimals: 0 });
  const { sheet, pattern, months, plan, details, accounts, cards, holdings } = wealth;
  const of = (kind) => holdings.filter((h) => h.kind === kind);
  const loans = of('loan');
  const overdrawn = accounts.filter((a) => a.balance < 0);
  const accountIcon = (a) => (a.type === 'bank' ? BuildingLibraryIcon : WalletIcon);
  const holdingRow = (h, Icon) => (
    <Row
      key={h.id}
      Icon={Icon}
      title={h.name}
      caption={[holdingTypeLabel(h.type), h.monthlyIncome > 0 && `pays ${money(h.monthlyIncome)} a month`, h.rate !== null && `${h.rate}%`].filter(Boolean).join(' · ')}
      amount={money(h.value)}
      onClick={() => onOpen(h)}
    />
  );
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
        {plan?.steps.length > 0 && <Steps plan={plan} money={money} />}
        {!pattern && <Section title="Next steps"><div className="acct-inset acct-empty"><span>Ready after your first full month</span></div></Section>}
        <WealthMonths months={months} pattern={pattern} currencySymbol={currencySymbol} money={money} />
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
                <Row Icon={TrendingUpIcon} title="Logged in Transactions" amount={money(sheet.loggedInvestments)} onClick={() => onAdd('investment')} />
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
