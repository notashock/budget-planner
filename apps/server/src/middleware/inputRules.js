import { ValidationError } from '../utils/errors.js';

// Checks the values of every write in one place, before any handler sees them. A field is
// checked by its name, which means the same thing on every route. Handlers still decide
// what is required; an absent, null or empty field passes here.

/** The largest single amount, in minor units: 100 crore rupees. */
export const MAX_AMOUNT = 100_00_00_000 * 100;
const MAX_AMOUNT_TEXT = '100 crore (1,000,000,000)';

const DATE_FIELDS = [
  'date', 'plannedDate', 'actualDate', 'scheduledDate', 'targetDate', 'effectiveDate', 'startDate', 'endDate',
  'incomeCreditDate', 'salaryCreditedDate', 'openingBalanceDate'
];
const MONEY_FIELDS = [
  'amount', 'actualAmount', 'plannedAmount', 'targetAmount', 'incomeAmount', 'openingBalance', 'currentOutstanding',
  'openingOutstanding', 'minimumBalance', 'safetyFloor', 'unplannedAllowance', 'creditLimit', 'statementAmount',
  'minimumDue', 'defaultIncomeAmount', 'defaultSafetyFloor', 'defaultUnplannedAllowance'
];
const TEXT_FIELDS = {
  name: 200, title: 200, personName: 200, institution: 200, category: 100, tag: 100, note: 2000, description: 2000,
  email: 320, password: 1000
};

const ENTRY_STATUSES = ['planned', 'successful', 'cancelled', 'scheduled'];
const ENTRY_ORIGINS = ['spot', 'planned', 'goal', 'salary', 'transfer', 'held_in', 'held_return', 'lent_out', 'lent_repaid'];
const GOAL_STATUSES = ['logged', 'active', 'scheduled', 'deferred', 'achieved', 'dropped'];
const ACCOUNT_TYPES = ['bank', 'wallet', 'cash', 'credit_card'];

const isAbsent = (v) => v === undefined || v === null || v === '';

/** A real calendar day written YYYY-MM-DD (a time after it is allowed), 2000 to 2100. */
export function isRealDate(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(value.trim());
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const d = new Date(Date.UTC(year, month - 1, day));
  return year >= 2000 && year <= 2100 && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** The number in a money value: a number, or text such as "₹1,200". NaN when there is none. */
export function moneyValue(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  const clean = value.replace(/[₹$€£,\s]/g, '');
  return clean === '' ? NaN : Number(clean);
}

function assertOneOf(value, allowed, label) {
  if (!isAbsent(value) && !allowed.includes(value)) throw new ValidationError(`${label} must be one of: ${allowed.join(', ')}`);
}

/** Throws a ValidationError naming the first bad field. `path` is the request path under /api. */
export function assertInputRules(method, path, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return;

  for (const field of DATE_FIELDS) {
    if (!isAbsent(body[field]) && !isRealDate(body[field])) {
      throw new ValidationError(`${field} must be a real date, written YYYY-MM-DD`);
    }
  }
  for (const field of MONEY_FIELDS) {
    if (isAbsent(body[field])) continue;
    const value = moneyValue(body[field]);
    if (!Number.isFinite(value)) throw new ValidationError(`${field} must be a number`);
    if (Math.abs(value) > MAX_AMOUNT) throw new ValidationError(`That amount is too large. The most it can be is ${MAX_AMOUNT_TEXT}.`);
  }
  for (const [field, max] of Object.entries(TEXT_FIELDS)) {
    if (isAbsent(body[field])) continue;
    if (typeof body[field] !== 'string') throw new ValidationError(`${field} must be text`);
    if (body[field].length > max) throw new ValidationError(`${field} can have at most ${max} characters`);
  }

  if (/\/pay$/.test(path)) {
    const paid = body.amount ?? body.actualAmount;
    if (!isAbsent(paid) && !(Math.round(moneyValue(paid)) > 0)) throw new ValidationError('The amount paid must be more than zero');
    return;
  }

  const isGoal = /\/goals(\/[^/]+)?$/.test(path);
  if (isGoal) {
    if (!isAbsent(body.targetAmount) && !(Math.round(moneyValue(body.targetAmount)) > 0)) {
      throw new ValidationError('A goal needs a target of more than zero');
    }
    assertOneOf(body.status, GOAL_STATUSES, 'Goal status');
  } else if (/\/(transactions|items)(\/[^/]+)?$/.test(path) && !path.endsWith('/classify')) {
    if (!isAbsent(body.amount) && Math.round(moneyValue(body.amount)) === 0) throw new ValidationError('The amount must be more than zero');
    assertOneOf(body.status, ENTRY_STATUSES, 'Status');
    assertOneOf(body.origin, ENTRY_ORIGINS, 'Origin');
  } else if (/\/accounts$/.test(path) && method === 'POST') {
    assertOneOf(body.type, ACCOUNT_TYPES, 'Account type');
  }

  // Months are named in the body only when one is created
  if (/\/(months|periods)$/.test(path)) assertMonthKey(body.year, body.month);
}

/** A year and month that can exist. Absent values pass: the handler asks for them. */
export function assertMonthKey(year, month) {
  const ok = (v, min, max) => isAbsent(v) || (Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max);
  if (!ok(year, 2000, 2100) || !ok(month, 1, 12)) throw new ValidationError('That month does not exist');
}

const WRITES = new Set(['POST', 'PUT', 'PATCH']);

export function inputRules(req, res, next) {
  if (!WRITES.has(req.method)) return next();
  try {
    assertInputRules(req.method, req.path.replace(/\/+$/, ''), req.body);
    return next();
  } catch (err) {
    return next(err);
  }
}
