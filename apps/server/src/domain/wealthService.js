import { and, asc, eq, inArray } from 'drizzle-orm';
import { HOLDING_KINDS, HOLDING_TYPES, buildBalanceSheet, getMoneyPattern, planMoney } from '@budget/engine';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { MAX_AMOUNT, moneyValue } from '../middleware/inputRules.js';
import { NotFoundError, ValidationError } from '../utils/errors.js';
import { todayIso } from '../utils/clock.js';
import { CardService } from './cardService.js';
import { PersonFundService } from './personFundService.js';
import { accountMinimums } from './minimumBalance.js';
import { settledByCategory } from './reportsExecution.js';

/**
 * The balance sheet and the money plan (ADR 0098). Nothing here moves money or writes entries:
 * holdings are figures the user types, and the plan is worked out again on every read.
 */

const MAX_NAME = 60;
const MAX_HOLDINGS = 100;
/** Goals still to be bought. A scheduled one is a planned payment already. */
const OPEN_GOALS = ['logged', 'active', 'evaluating', 'deferred'];

function amountOf(value, label) {
  const amount = Math.round(moneyValue(value));
  if (!Number.isFinite(amount) || amount < 0) throw new ValidationError(`${label} must be a number, zero or more`);
  if (amount > MAX_AMOUNT) throw new ValidationError(`${label} is too large`);
  return amount;
}

/** The columns a request sets. `kind` never changes once a holding exists. */
function readHolding(body = {}, existing = null) {
  const kind = existing?.kind ?? body.kind;
  if (!HOLDING_KINDS.includes(kind)) throw new ValidationError(`Kind must be one of: ${HOLDING_KINDS.join(', ')}`);
  const has = (field) => body[field] !== undefined;
  const out = existing ? {} : { kind };

  if (!existing || has('name')) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > MAX_NAME) throw new ValidationError(`A name has 1 to ${MAX_NAME} characters`);
    out.name = name;
  }
  if (!existing || has('type')) {
    const type = body.type ?? HOLDING_TYPES[kind][0];
    if (!HOLDING_TYPES[kind].includes(type)) throw new ValidationError(`Type must be one of: ${HOLDING_TYPES[kind].join(', ')}`);
    out.type = type;
  }
  if (!existing || has('value')) {
    out.value = amountOf(body.value, kind === 'loan' ? 'The amount owed' : 'The value');
    out.valuedOn = todayIso();
  }
  if (kind !== 'loan' && has('monthlyIncome')) out.monthlyIncome = amountOf(body.monthlyIncome || 0, 'The monthly income');
  if (kind === 'loan' && has('rate')) {
    const isEmpty = body.rate === null || body.rate === '';
    const rate = isEmpty ? null : Number(body.rate);
    if (rate !== null && !(rate >= 0 && rate <= 100)) throw new ValidationError('The interest rate must be between 0 and 100');
    out.rate = rate;
  }
  // The value typed today already has every investment logged so far in it
  if (kind === 'investment' && body.includesLogged === true) out.coversEntriesTo = todayIso();
  return out;
}

const describeHolding = ({ id, kind, type, name, value, valuedOn, monthlyIncome, rate, coversEntriesTo }) => ({
  id, kind, type, name, value, valuedOn, monthlyIncome, rate, includesLogged: Boolean(coversEntriesTo)
});

const ownHolding = (userId, id) => and(eq(s.holdings.id, id), eq(s.holdings.userId, userId));

async function loadHolding(userId, id) {
  const holding = isValidUuid(id) ? await db.query.holdings.findFirst({ where: ownHolding(userId, id) }) : null;
  if (!holding) throw new NotFoundError('Not found');
  return holding;
}

/** The minimum balance in force: the newest month's, else the user's default, else the accounts' own. */
async function currentMinimumBalance(userId, periods) {
  const today = todayIso();
  const [latest] = periods
    .filter((p) => !p.startDate || p.startDate <= today)
    .sort((a, b) => b.year - a.year || b.month - a.month);
  if (latest?.safetyFloor) return latest.safetyFloor;
  const settings = await db.query.settings.findFirst({ where: eq(s.settings.userId, userId), columns: { defaultSafetyFloor: true } });
  return settings?.defaultSafetyFloor || accountMinimums(userId);
}

export const WealthService = {
  async overview(userId) {
    const today = todayIso();
    const [allAccounts, holdings, periods, entries, funds, debtOn, goals] = await Promise.all([
      db.query.accounts.findMany({ where: and(eq(s.accounts.userId, userId), eq(s.accounts.isArchived, false)), orderBy: [asc(s.accounts.createdAt)] }),
      db.query.holdings.findMany({ where: eq(s.holdings.userId, userId), orderBy: [asc(s.holdings.createdAt)] }),
      db.query.months.findMany({
        columns: { id: true, year: true, month: true, startDate: true, endDate: true, safetyFloor: true },
        where: eq(s.months.userId, userId)
      }),
      settledByCategory(userId, null),
      PersonFundService.listFunds(userId),
      CardService.loadDebtByDate(userId),
      db.query.goals.findMany({
        columns: { id: true, name: true, targetAmount: true },
        where: and(eq(s.goals.userId, userId), inArray(s.goals.status, OPEN_GOALS))
      })
    ]);

    const cards = debtOn(today);
    const sheet = buildBalanceSheet({ accounts: allAccounts, cards, personFunds: funds.totals, holdings, entries });
    const pattern = getMoneyPattern({ entries, periods, today });
    const plan = planMoney({ pattern, sheet, minimumBalance: await currentMinimumBalance(userId, periods), holdings, goals });
    const nameOf = new Map(allAccounts.map((a) => [a.id, a.name]));
    return {
      sheet,
      pattern,
      plan,
      accounts: allAccounts
        .filter((a) => a.type !== 'credit_card')
        .map((a) => ({ id: a.id, name: a.name, type: a.type, balance: a.currentBalance })),
      cards: cards.filter((c) => c.billed > 0).map((c) => ({ id: c.id, name: nameOf.get(c.id) || 'Card', owed: c.billed })),
      holdings: holdings.map(describeHolding)
    };
  },

  async addHolding(userId, body) {
    const values = readHolding(body);
    const own = await db.$count(s.holdings, eq(s.holdings.userId, userId));
    if (own >= MAX_HOLDINGS) throw new ValidationError(`You can add up to ${MAX_HOLDINGS}`);
    await db.insert(s.holdings).values({ ...values, userId });
    return this.overview(userId);
  },

  async updateHolding(userId, id, body) {
    const existing = await loadHolding(userId, id);
    await db.update(s.holdings).set({ ...readHolding(body, existing), updatedAt: new Date() }).where(ownHolding(userId, id));
    return this.overview(userId);
  },

  async removeHolding(userId, id) {
    await loadHolding(userId, id);
    await db.delete(s.holdings).where(ownHolding(userId, id));
    return this.overview(userId);
  }
};
