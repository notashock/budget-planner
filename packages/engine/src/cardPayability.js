/**
 * Card Payability (ADR 0070, 0109): where the money for a card's bills will come from.
 *
 * It answers one question: "When this bill is due, can free money pay it, does it eat
 * into the savings, or is it more than both?" The bill is what is already billed plus this
 * cycle's spend projected from your pace. The money is worked out for the due date
 * from the balance, income, expenses, everyday spending and savings (simulation/cards.js).
 *
 * Pure: no dates are read from the clock, all money is in minor units.
 */

const toInt = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? n : 0;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days from a to b ('YYYY-MM-DD'); negative when b is before a. */
export function daysBetween(a, b) {
  if (!a || !b) return 0;
  const [ay, am, ad] = String(a).split('-').map(Number);
  const [by, bm, bd] = String(b).split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / DAY_MS);
}

/** Whole rupees with Indian digit grouping, for the plain-language statement. */
function rupees(minor, symbol = '₹') {
  const major = Math.round(toInt(minor) / 100);
  return `${major < 0 ? '−' : ''}${symbol}${Math.abs(major).toLocaleString('en-IN')}`;
}

function shortDate(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return y ? `${d} ${months[(m || 1) - 1]}` : String(iso);
}

export const PAYABILITY_BANDS = [
  { key: 'comfortable', label: 'Comfortable', min: 85 },
  { key: 'on-track', label: 'On track', min: 65 },
  { key: 'tight', label: 'Uses savings', min: 40 },
  { key: 'over', label: 'Short', min: 0 }
];

/** Where the score sits for each answer. The worst of a card's bills speaks for the card. */
const ZONE = { free: [65, 100], savings: [40, 64], short: [0, 39] };
const STATUS_LABEL = { free: 'Covered', savings: 'Uses savings', short: 'Short' };

/**
 * Splits a payment over the money there is: free money first, then savings. What neither covers is short.
 * @param {{ amount: number, free: number, savings?: number }} p
 */
export function coverBill({ amount, free, savings = 0 }) {
  const bill = Math.max(0, toInt(amount));
  const fromFree = Math.min(bill, Math.max(0, toInt(free)));
  const fromSavings = Math.min(bill - fromFree, Math.max(0, toInt(savings)));
  const shortfall = bill - fromFree - fromSavings;
  return { fromFree, fromSavings, shortfall, status: shortfall > 0 ? 'short' : fromSavings > 0 ? 'savings' : 'free' };
}

/** 0-100. The status sets the zone (free 65+, savings 40-64, short under 40); how much is left sets the place in it. */
export function payabilityScore({ amount, free, savings = 0 }) {
  const bill = Math.max(0, toInt(amount));
  if (bill === 0) return 100;
  const { status, fromFree, fromSavings } = coverBill({ amount, free, savings });
  if (status === 'short') return ZONE.short[1] * ((fromFree + fromSavings) / bill);
  if (status === 'savings') return ZONE.savings[1] - 24 * (fromSavings / toInt(savings));
  const coverage = toInt(free) / bill;
  return Math.min(100, coverage >= 1.5 ? 85 + (coverage - 1.5) * 30 : 65 + (coverage - 1) * 40);
}

export function bandFor(score) {
  return PAYABILITY_BANDS.find((b) => score >= b.min) || PAYABILITY_BANDS[PAYABILITY_BANDS.length - 1];
}

/**
 * Projects this cycle's spend: what is already spent, plus the remaining days at
 * a daily rate that leans on the last bills' pace early in the cycle and on this
 * cycle's own later on, plus planned charges on the card before the cycle closes.
 *
 * @param {object} p
 * @param {number} p.unbilledSoFar - spend on the card since the last statement
 * @param {number} p.daysElapsed - days of this cycle so far (today included)
 * @param {number} p.daysRemaining - days left in the cycle after today
 * @param {Array<{newSpend:number, cycleDays:number}>} [p.history] - last confirmed cycles, newest first
 * @param {number} [p.plannedOnCard=0] - planned charges on the card before the cycle closes
 */
export function projectCycleSpend({ unbilledSoFar = 0, daysElapsed = 1, daysRemaining = 0, history = [], plannedOnCard = 0 }) {
  const spent = Math.max(0, toInt(unbilledSoFar));
  const elapsed = Math.max(1, daysElapsed);
  const past = (history || []).slice(0, 3).filter((h) => toInt(h.cycleDays) > 0);
  const historicalRate = past.length > 0
    ? past.reduce((sum, h) => sum + Math.max(0, toInt(h.newSpend)) / toInt(h.cycleDays), 0) / past.length
    : null;
  // Without past bills, the first days' spending is spread over a week
  const currentRate = spent / (historicalRate === null ? Math.max(7, elapsed) : elapsed);
  const weight = elapsed / (elapsed + Math.max(0, toInt(daysRemaining)));
  const rate = historicalRate === null ? currentRate : weight * currentRate + (1 - weight) * historicalRate;
  const remaining = Math.max(0, toInt(daysRemaining));
  const projected = spent + Math.round(rate * remaining) + Math.max(0, toInt(plannedOnCard));
  return { projected, rate: Math.round(rate), currentRate: Math.round(currentRate), historicalRate: historicalRate === null ? null : Math.round(historicalRate) };
}

/**
 * Scores one card (or all cards together).
 *
 * @param {object} p
 * @param {number} p.billedUnpaid - confirmed bill not yet paid
 * @param {number} p.unbilledSoFar - spend since the last statement
 * @param {number} p.projectedCycleSpend - from projectCycleSpend()
 * @param {number} p.capacity - free money on the due date, savings already kept out of it
 * @param {number} [p.savings=0] - the savings there on that date
 * @param {Array<{kind:string, amount:number, dueDate:string|null, free:number, savings:number}>} [p.bills] -
 *   each bill with the money on its own due date; left out, everything is judged on `dueDate`
 * @param {number} p.daysRemaining - days left in the cycle
 * @param {number} [p.plannedOnCard=0]
 * @param {number} [p.creditLimit=0]
 * @param {number} [p.outstanding=0] - owed on the card today
 * @param {Array<{amount:number, paidInFull?:boolean, paidLate?:boolean}>} [p.history]
 * @param {string} [p.dueDate]
 * @param {string} [p.currencySymbol='₹']
 */
export function scoreCardPayability({
  billedUnpaid = 0,
  unbilledSoFar = 0,
  projectedCycleSpend = 0,
  capacity = 0,
  savings = 0,
  bills = null,
  daysRemaining = 0,
  plannedOnCard = 0,
  creditLimit = 0,
  outstanding = 0,
  history = [],
  dueDate = null,
  currencySymbol = '₹'
}) {
  const billed = Math.max(0, toInt(billedUnpaid));
  // The next bill is this cycle's spend; compare it with the last bill
  const nextBill = Math.max(0, toInt(projectedCycleSpend));
  const projectedBill = billed + nextBill;
  const cap = toInt(capacity);
  const kept = Math.max(0, toInt(savings));

  const checks = (bills || [{ kind: 'next', amount: projectedBill, dueDate, free: cap, savings: kept }])
    .filter((b) => toInt(b.amount) > 0)
    .map((b) => ({ ...b, ...coverBill(b), score: payabilityScore(b) }));
  const worst = checks.reduce((low, c) => (!low || c.score < low.score ? c : low), null);
  const status = worst ? worst.status : 'free';

  // Habits move the score inside its zone, never across: they don't change what the money can pay
  const past = (history || []).slice(0, 3);
  const latePayments = past.filter((h) => h.paidLate || h.paidInFull === false).length;
  const limit = Math.max(0, toInt(creditLimit));
  const owed = Math.max(0, toInt(outstanding));
  const utilization = limit > 0 ? owed / limit : null;
  const marksDown = 5 * latePayments + (utilization > 0.8 ? 10 : utilization > 0.5 ? 5 : 0);
  const [low, high] = ZONE[status];
  const score = Math.round(Math.max(low, Math.min(high, (worst ? worst.score : 100) - marksDown)));
  const band = bandFor(score);

  // What can still go on the card: until savings are touched, and until they are gone
  const remaining = Math.max(0, toInt(daysRemaining));
  const committed = billed + Math.max(0, toInt(unbilledSoFar)) + Math.max(0, toInt(plannedOnCard));
  const limitLeft = limit > 0 ? Math.max(0, limit - owed) : Infinity;
  const leftBeforeSavings = Math.min(limitLeft, Math.max(0, cap - committed));
  const leftWithSavings = Math.min(limitLeft, Math.max(0, Math.max(0, cap) + kept - committed));
  const safeCardSpendPerDay = remaining > 0 ? Math.floor(leftBeforeSavings / remaining) : 0;

  const previousBill = past.length > 0 ? Math.max(0, toInt(past[0].amount)) : null;
  const averageBill = past.length > 0
    ? Math.round(past.reduce((sum, h) => sum + Math.max(0, toInt(h.amount)), 0) / past.length)
    : null;

  return {
    score,
    band: band.key,
    bandLabel: STATUS_LABEL[status],
    status,
    bills: checks.map(({ kind, amount, dueDate: due, fromFree, fromSavings, shortfall, status: state }) => (
      { kind, amount: toInt(amount), dueDate: due || null, fromFree, fromSavings, shortfall, status: state }
    )),
    projectedBill,
    capacity: cap,
    savings: kept,
    coverage: projectedBill > 0 ? Math.round((Math.max(0, cap) / projectedBill) * 100) / 100 : null,
    shortfall: worst ? worst.shortfall : 0,
    leftBeforeSavings,
    leftWithSavings,
    safeCardSpendPerDay,
    daysRemaining: remaining,
    latePayments,
    utilization: utilization === null ? null : Math.round(utilization * 1000) / 1000,
    trend: {
      previousBill,
      averageBill,
      nextBill,
      changeFromPrevious: previousBill === null ? null : nextBill - previousBill
    },
    // For app versions that show one line of text: the same figures, no advice
    statement: worst
      ? [`${worst.kind === 'billed' ? 'Bill' : 'Next bill'} ${rupees(worst.amount, currencySymbol)}${worst.dueDate ? `, ${shortDate(worst.dueDate)}` : ''}`, sourcesLine(worst, currencySymbol)].join(' · ')
      : 'No bill'
  };
}

/** "Free money ₹900 · Savings ₹100", leaving out what is zero. */
function sourcesLine({ fromFree, fromSavings, shortfall }, symbol) {
  return [['Free money', fromFree], ['Savings', fromSavings], ['Short', shortfall]]
    .filter(([, v]) => v > 0)
    .map(([label, v]) => `${label} ${rupees(v, symbol)}`)
    .join(' · ');
}

/** The bill owed on a card: the one the user generated. A draft waiting to be generated is unbilled (ADR 0104). */
export function owedBill(card) {
  if (card.generatedBill !== undefined) return card.generatedBill;
  return card.openBill?.isDraft ? null : card.openBill || null;
}

/**
 * Splits what is owed on a card into the part already billed (a bill to set aside
 * for) and the part that will only be on the next bill (ADR 0083). A payment
 * already planned is set aside too; it is the same money as the bill, counted once.
 */
export function splitCardDebt({ owed = 0, billed = 0, plannedPayments = 0 }) {
  const total = Math.max(0, toInt(owed));
  const planned = Math.max(0, toInt(plannedPayments));
  const onBill = billed === Infinity ? total : Math.min(total, Math.max(0, toInt(billed)));
  return {
    billed: Math.max(onBill, planned),
    unbilled: Math.max(0, total - Math.max(onBill, planned))
  };
}

/**
 * Could the unbilled card spending be paid off today, and what would that cost?
 * Free money goes first, then this month's goal savings, then the minimum balance, which is
 * the month's savings (ADR 0084). Bills and held money are never used. Nothing is reserved
 * or moved: this is only a notice.
 *
 * @param {object} p
 * @param {number} p.unbilled - owed on cards but not billed yet
 * @param {number} p.spare - today's balance less bills, held money, card bills and the minimum balance
 * @param {number} [p.goalSavings=0] - this month's goal savings, still inside `spare`
 * @param {number} [p.minimumBalance=0] - the month's minimum balance, not in `spare`
 * @param {string} [p.dueDate] - when the bill these swipes land on is due
 * @returns {object|null} status: 'free' | 'savings' | 'partial' | 'none'; null with nothing unbilled
 */
export function unbilledPayoff({ unbilled = 0, spare = 0, goalSavings = 0, minimumBalance = 0, dueDate = null, currencySymbol = '₹' }) {
  const amount = Math.max(0, toInt(unbilled));
  if (amount === 0) return null;
  const available = Math.max(0, toInt(spare));
  const savings = Math.min(available, Math.max(0, toInt(goalSavings)));
  const free = available - savings;
  const fromFree = Math.min(amount, free);
  const fromSavings = Math.min(amount - fromFree, savings);
  // Below the minimum already, only what is really there can be used
  const kept = Math.min(Math.max(0, toInt(minimumBalance)), Math.max(0, toInt(spare) + toInt(minimumBalance)));
  const fromMinimum = Math.min(amount - fromFree - fromSavings, kept);
  const shortfall = amount - fromFree - fromSavings - fromMinimum;
  const status = shortfall === 0 ? (fromSavings + fromMinimum > 0 ? 'savings' : 'free') : (shortfall < amount ? 'partial' : 'none');
  // For app versions that show one line of text
  const message = sourcesLine({ fromFree, fromSavings: fromSavings + fromMinimum, shortfall }, currencySymbol);
  return {
    amount, status, fromFree, fromSavings, fromMinimum, shortfall,
    freeAfter: free - fromFree, savingsAfter: savings - fromSavings, minimumAfter: kept - fromMinimum,
    dueDate, message
  };
}
