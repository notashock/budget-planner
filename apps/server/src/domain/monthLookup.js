import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { ValidationError } from '../utils/errors.js';

/** A user's month by the year and month it is filed under. */
export function findMonth(userId, year, monthNum) {
  return db.query.months.findFirst({
    where: and(eq(s.months.userId, userId), eq(s.months.year, year), eq(s.months.month, monthNum))
  });
}

/** Callers must already know that the id belongs to the user. */
export function findMonthById(monthId) {
  return db.query.months.findFirst({ where: eq(s.months.id, monthId) });
}

/** Closed months are read-only. */
export function assertNotClosed(month, what) {
  if (month?.isClosed) {
    throw new ValidationError(`Cannot ${what} in a closed review period. Review periods are strictly read-only.`);
  }
}
