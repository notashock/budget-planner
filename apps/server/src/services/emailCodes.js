import crypto from 'crypto';
import { and, eq, gt, lt, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';

export const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;

// Keyed with the server's secret: six digits alone could be looked up from their hash
const hashOf = (key, code) => crypto.createHmac('sha256', config.jwtSecret).update(`email-code:${key}:${code}`).digest('hex');

/**
 * A new six-digit code for `key`, in place of any earlier one.
 * @param {string} key - what the code is for, e.g. "signup:me@example.com"
 * @param {string} email - the address it goes to, handed back by takeCode
 */
export async function createCode(key, email) {
  const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
  const values = {
    email,
    codeHash: hashOf(key, code),
    attempts: 0,
    expiresAt: new Date(Date.now() + CODE_MINUTES * 60 * 1000)
  };
  await db.insert(s.emailCodes).values({ key, ...values })
    .onConflictDoUpdate({ target: s.emailCodes.key, set: values });
  return code;
}

/**
 * Checks a typed code and uses it up. The try is counted before the comparison, in
 * one statement, so guesses sent at the same moment can't share a try.
 * @returns {Promise<string|null>} the address the code was sent to, or null
 */
export async function takeCode(key, code) {
  const [row] = await db.update(s.emailCodes)
    .set({ attempts: sql`${s.emailCodes.attempts} + 1` })
    .where(and(eq(s.emailCodes.key, key), lt(s.emailCodes.attempts, MAX_ATTEMPTS), gt(s.emailCodes.expiresAt, new Date())))
    .returning();
  if (!row) return null;
  const typed = Buffer.from(hashOf(key, String(code ?? '').trim()));
  if (!crypto.timingSafeEqual(typed, Buffer.from(row.codeHash))) return null;
  // Only one of two equal requests gets to delete the row
  const [used] = await db.delete(s.emailCodes)
    .where(and(eq(s.emailCodes.key, key), eq(s.emailCodes.codeHash, row.codeHash)))
    .returning();
  return used ? used.email : null;
}

export async function dropExpiredCodes() {
  await db.delete(s.emailCodes).where(lt(s.emailCodes.expiresAt, new Date()));
}
