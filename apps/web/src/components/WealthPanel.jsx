import React from 'react';
import { PLAN_RULES, formatCurrency } from '@budget/engine';
import { BanknoteIcon, BuildingLibraryIcon, CreditCardIcon, TrendingUpIcon, UserIcon, WalletIcon } from './Icons.jsx';
import { RollingAmount } from './motion/RollingAmount.jsx';
import { holdingTypeLabel } from './HoldingForm.jsx';

const percent = (n) => (n === null ? '–' : `${n < 0 ? '−' : ''}${Math.abs(n)}%`);

function Section({ title, total = null, children }) {
  return (
    <section className="acct-section" aria-label={title}>
      <div className="wealth-section-head">
        <h2 className="acct-section-title">{title}</h2>
        {total !== null && <span className="wealth-section-total tabular-nums">{total}</span>}
      </div>
      {children}
    </section>
  );
}

function Row({ Icon, tone = '', title, caption = null, amount, onClick = null }) {
  const inner = (
    <>
      <span className={`acct-row-icon ${tone}`} aria-hidden="true"><Icon size={16} /></span>
      <span className="acct-row-main">
        <span className="acct-row-title">{title}</span>
        {caption && <span className="acct-row-caption"><span className="acct-row-caption-text">{caption}</span></span>}
      </span>
      <span className="acct-row-balance tabular-nums">{amount}</span>
      <span className="acct-row-chev" aria-hidden="true">{onClick ? '›' : ''}</span>
    </>
  );
  return (
    <li>
      {onClick
        ? <button type="button" className="acct-row" onClick={onClick}>{inner}</button>
        : <div className="acct-row is-static">{inner}</div>}
    </li>
  );
}

/** What each step of the plan says: its name, the figures behind it, and how far along it is. */
function describeStep(step, money) {
  switch (step.kind) {
    case 'trim': return { title: `Trim ${step.name}`, caption: `${money(step.spends)} a month now` };
    case 'overdue': return { title: 'Cover what you owe', caption: `${money(step.owed)} short` };
    case 'reserve': return {
      title: 'Emergency fund',
      caption: `${step.monthsHeld ?? 0} of ${step.monthsWanted} months · ${money(step.have)} of ${money(step.target)}`,
      progress: step.target > 0 ? Math.min(1, step.have / step.target) : 1
    };
    case 'loan': return { title: `Pay off ${step.name}`, caption: `${step.rate}% · ${money(step.owed)} left` };
    case 'invest': return { title: 'Invest', caption: step.already > 0 ? `${money(step.already)} a month now` : null };
    default: return { title: 'Goals', caption: [`${step.count} to buy`, money(step.target), step.needed > step.monthly && `needs ${money(step.needed)} a month`].filter(Boolean).join(' · ') };
  }
}

function Steps({ steps, money }) {
  return (
    <Section title="Next steps">
      <ol className="acct-inset wealth-steps">
        {steps.map((step, i) => {
          const { title, caption, progress } = describeStep(step, money);
          return (
            <li key={`${step.kind}-${step.id || ''}`} className="wealth-step">
              <span className="wealth-step-number" aria-hidden="true">{i + 1}</span>
              <span className="acct-row-main">
                <span className="acct-row-title">{title}</span>
                {caption && <span className="wealth-step-caption tabular-nums">{caption}</span>}
              </span>
              <span className="wealth-step-amounts tabular-nums">
                {step.now > 0 && <span><strong>{money(step.now)}</strong> now</span>}
                {step.monthly > 0 && <span><strong>{step.kind === 'trim' ? '−' : ''}{money(step.monthly)}</strong> a month</span>}
              </span>
              {progress !== undefined && (
                <span className="wealth-track" aria-hidden="true"><span style={{ width: `${progress * 100}%` }} /></span>
              )}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

/** Needs, wants and savings of a usual month, each against the share it is measured by. */
function UsualMonth({ pattern, money }) {
  const parts = [
    { name: 'Needs', amount: pattern.needs, share: pattern.needsShare, mark: PLAN_RULES.needsShare },
    { name: 'Wants', amount: pattern.wants, share: pattern.wantsShare, mark: PLAN_RULES.wantsShare },
    { name: 'Saved', amount: pattern.saved, share: pattern.savedShare, mark: PLAN_RULES.savedShare }
  ];
  return (
    <Section title="Usual month" total={`${money(pattern.income)} in`}>
      <ul className="acct-inset">
        {parts.map(({ name, amount, share, mark }) => {
          const isOff = share !== null && (name === 'Saved' ? share < mark : share > mark);
          return (
            <li key={name} className="wealth-part">
              <span className="wealth-part-name">{name}</span>
              <span className="wealth-part-amount tabular-nums">{money(amount)}</span>
              <span className={`wealth-part-share tabular-nums${isOff ? ' is-off' : ''}`}>{percent(share)}</span>
              <span className="wealth-track" role="img" aria-label={`${percent(share)}, aim ${name === 'Saved' ? 'for at least' : 'for at most'} ${mark}%`}>
                <span style={{ width: `${Math.max(0, Math.min(100, share ?? 0))}%` }} />
                <i style={{ left: `${mark}%` }} />
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The balance sheet's figures and lists. `onAdd(kind)` and `onOpen(holding)` open the form; the savings lead to Plan, which shows the same two figures. */
export function WealthPanel({ wealth, currencySymbol = '₹', onAdd, onOpen, onOpenPlan = null, onOpenAccounts = null, children = null }) {
  const money = (v) => formatCurrency(v, currencySymbol, 100, { decimals: 0 });
  const { sheet, pattern, plan, accounts, cards, holdings } = wealth;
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
        {plan?.steps.length > 0 && <Steps steps={plan.steps} money={money} />}
        {pattern
          ? <UsualMonth pattern={pattern} money={money} />
          : <Section title="Next steps"><div className="acct-inset acct-empty"><span>Ready after your first full month</span></div></Section>}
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
              onClick={onOpenPlan}
            />
            <Row Icon={WalletIcon} title="Bills and spending" amount={money(sheet.everyday)} onClick={onOpenAccounts} />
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
              {sheet.lent > 0 && <Row Icon={UserIcon} title="Lent to people" amount={money(sheet.lent)} />}
            </ul>
          )}
        </Section>

        <Section title="You owe" total={money(sheet.owed)}>
          {sheet.owed === 0 && loans.length === 0 ? empty('Add a loan', 'loan') : (
            <ul className="acct-inset">
              {loans.map((h) => holdingRow(h, BuildingLibraryIcon))}
              {cards.map((c) => <Row key={c.id} Icon={CreditCardIcon} tone="credit" title={c.name} caption="Billed" amount={money(c.owed)} />)}
              {overdrawn.map((a) => <Row key={a.id} Icon={accountIcon(a)} title={a.name} caption="Overdrawn" amount={money(-a.balance)} />)}
              {sheet.held > 0 && <Row Icon={UserIcon} title="Held for people" amount={money(sheet.held)} />}
            </ul>
          )}
        </Section>
      </div>
    </>
  );
}
