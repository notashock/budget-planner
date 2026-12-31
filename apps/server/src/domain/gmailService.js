import crypto from 'crypto';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { SENDERS } from '../capture/parser.js';
import { detectionFromEmail } from '../capture/emailAlert.js';
import * as gmail from '../services/gmailApi.js';
import { signToken, verifyToken } from '../utils/jwt.js';
import { safeError } from '../utils/safeError.js';
import { AppError, ValidationError } from '../utils/errors.js';
import { DetectionService } from './detectionService.js';

// Bank emails -> Detected Transactions (ADR 0105). Off until the user connects Gmail, read-only,
// and it only looks at messages from known banks that arrived after connecting.

const STATE_DAYS = 10 / (24 * 60); // ten minutes to finish Google's screens
const CHECK_GAP_MS = 30_000;
// Gmail can list a message a little after its own timestamp. Looking back again is
// harmless: the fingerprint keeps a message from being stored twice.
const OVERLAP_MS = 60 * 60_000;
const SYNC_BUDGET_MS = 20_000;
const CRON_BUDGET_MS = 60_000;
const PARALLEL_READS = 5;

const isAvailable = () => Boolean(config.google.clientId && config.google.clientSecret);

function assertAvailable() {
  if (!isAvailable()) throw new AppError('Email capture is not set up on this server', 503, 'GMAIL_NOT_CONFIGURED');
}

// The stored token opens the user's mail, so a copy of the database alone must not be enough.
// The user id is bound in: a value moved to another user's row can't be opened.
const tokenKey = () => Buffer.from(crypto.hkdfSync('sha256', config.jwtSecret, '', 'gmail-refresh-token', 32));

export function sealToken(userId, token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv).setAAD(Buffer.from(userId));
  const sealed = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
}

export function openToken(userId, stored) {
  const raw = Buffer.from(stored, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', tokenKey(), raw.subarray(0, 12), { authTagLength: 16 })
    .setAAD(Buffer.from(userId))
    .setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

const rowOf = async (userId) => (await db.select().from(s.gmailConnections).where(eq(s.gmailConnections.userId, userId)))[0] || null;

const describe = (row) => ({
  available: isAvailable(),
  connected: Boolean(row),
  email: row?.email || null,
  // Google stopped accepting the permission: connecting again fixes it
  needsReconnect: row?.status === 'broken',
  lastCheckedAt: row?.lastCheckedAt?.toISOString() || null
});

/** Addresses to search for: every known bank, minus the ones the user turned down. */
async function bankSearch(userId, since) {
  const ignored = await db.select({ code: s.userBanks.bankCode }).from(s.userBanks)
    .where(and(eq(s.userBanks.userId, userId), eq(s.userBanks.status, 'ignored')));
  const off = new Set(ignored.map((b) => b.code));
  const domains = SENDERS.banks.filter((b) => !off.has(b.code)).flatMap((b) => b.emailDomains);
  return domains.length ? `from:(${domains.join(' OR ')}) after:${Math.floor(since.getTime() / 1000)}` : null;
}

export const GmailService = {
  async status(userId) {
    return describe(await rowOf(userId));
  },

  /** Where to send the user to give read-only access. `from`: 'web' or 'app'. */
  async start(userId, { from, redirectUri }) {
    assertAvailable();
    const user = await db.query.users.findFirst({ where: eq(s.users.id, userId) });
    const state = signToken({ scope: 'gmail', userId, from: from === 'app' ? 'app' : 'web', redirectUri }, config.jwtSecret, STATE_DAYS);
    return { url: gmail.consentUrl({ state, redirectUri, loginHint: user?.googleEmail }) };
  },

  readState(state) {
    const decoded = verifyToken(String(state || ''), config.jwtSecret);
    return decoded?.scope === 'gmail' ? decoded : null;
  },

  /**
   * Google sent the user back with a code. The signed-in user must be the one who started:
   * otherwise a link made by someone else could hand them this person's mailbox.
   */
  async finish(userId, { code, state } = {}) {
    assertAvailable();
    const started = this.readState(state);
    if (!started || started.userId !== userId) throw new ValidationError('This Gmail sign-in has expired. Connect again.');
    if (!code) throw new ValidationError('Gmail was not connected.');

    let tokens;
    let email;
    try {
      tokens = await gmail.exchangeCode(String(code), started.redirectUri);
      // Google lets people untick the permission and still continue
      if (!String(tokens.scope || '').split(' ').includes(gmail.GMAIL_SCOPE)) throw new ValidationError('Gmail was not connected: the permission to read email was not given.');
      if (!tokens.refresh_token) throw new ValidationError('Google did not finish the sign-in. Connect again.');
      email = await gmail.mailboxAddress(tokens.access_token);
    } catch (err) {
      if (err instanceof ValidationError) throw err;
      console.warn('[Gmail] Connect failed:', err.message);
      throw new AppError('Google did not answer as expected. Try again.', 502, 'GMAIL_UNAVAILABLE');
    }

    const before = await rowOf(userId);
    // The same mailbox again (a reconnect) carries on where it stopped; a new one starts now
    const now = new Date();
    const { connectedAt, checkedUntil } = before?.email === email ? before : { connectedAt: now, checkedUntil: now };
    const values = { email, refreshTokenEnc: sealToken(userId, tokens.refresh_token), status: 'active', connectedAt, checkedUntil, lastCheckedAt: null };
    const [row] = await db.insert(s.gmailConnections).values({ userId, ...values })
      .onConflictDoUpdate({ target: s.gmailConnections.userId, set: values })
      .returning();
    return describe(row);
  },

  async disconnect(userId) {
    const [row] = await db.delete(s.gmailConnections).where(eq(s.gmailConnections.userId, userId)).returning();
    if (row) {
      try {
        await gmail.revokeToken(openToken(userId, row.refreshTokenEnc));
      } catch (err) {
        // Already revoked, or Google is down: the token is gone from here either way
        console.warn('[Gmail] Revoke failed:', err.message);
      }
    }
    return describe(null);
  },

  /** Reads bank emails that arrived since the last check. Safe to call often. */
  async sync(userId) {
    const now = new Date();
    if (!isAvailable()) return { ...describe(null), added: 0 };
    // Claimed in one statement, so two open screens don't read the same mail at once
    const [row] = await db.update(s.gmailConnections)
      .set({ lastCheckedAt: now })
      .where(and(
        eq(s.gmailConnections.userId, userId),
        eq(s.gmailConnections.status, 'active'),
        or(isNull(s.gmailConnections.lastCheckedAt), lt(s.gmailConnections.lastCheckedAt, new Date(now.getTime() - CHECK_GAP_MS)))
      ))
      .returning();
    if (!row) return { ...(await this.status(userId)), added: 0 };

    // Still the same connection: it may be replaced or removed while this runs
    const sameRow = and(eq(s.gmailConnections.userId, userId), eq(s.gmailConnections.refreshTokenEnc, row.refreshTokenEnc));
    let added = 0;
    let checkedUntil = row.checkedUntil;
    try {
      const token = await gmail.accessTokenFrom(openToken(userId, row.refreshTokenEnc));
      const since = new Date(Math.max(row.checkedUntil.getTime() - OVERLAP_MS, row.connectedAt.getTime()));
      const query = await bankSearch(userId, since);
      const ids = query ? (await gmail.searchMessages(token, query)).reverse() : []; // oldest first
      let done = 0;
      while (done < ids.length && Date.now() - now.getTime() < SYNC_BUDGET_MS) {
        const messages = await Promise.all(ids.slice(done, done + PARALLEL_READS).map((id) => gmail.readMessage(token, id).catch((err) => {
          if (err.status === 404) return null; // deleted since the search
          throw err;
        })));
        for (const message of messages) {
          // `after:` works in whole seconds: the exact moment is checked here
          if (!message || Number(message.internalDate) < row.connectedAt.getTime()) continue;
          added += await this.store(userId, message);
          checkedUntil = new Date(Math.max(checkedUntil.getTime(), Number(message.internalDate)));
        }
        done += messages.length;
      }
      if (done >= ids.length) checkedUntil = now;
    } catch (err) {
      const revoked = err.revoked || err.code === 'ERR_OSSL_BAD_DECRYPT' || /unable to authenticate data/i.test(err.message);
      console.warn('[Gmail] Check failed:', safeError(err)?.message || safeError(err));
      await db.update(s.gmailConnections).set({ checkedUntil, ...(revoked ? { status: 'broken' } : {}) }).where(sameRow);
      if (!revoked) throw new AppError('Could not check your email. Try again.', 502, 'GMAIL_UNAVAILABLE');
      return { ...(await this.status(userId)), added };
    }
    await db.update(s.gmailConnections).set({ checkedUntil }).where(sameRow);
    return { ...(await this.status(userId)), added };
  },

  /** Stores one message if it is a payment. Returns how many new ones wait for the user (0 or 1). */
  async store(userId, message) {
    const found = detectionFromEmail(message);
    if (!found) return 0;
    try {
      const { detections: [d] } = await DetectionService.ingest(userId, { detections: [found] });
      return !d.duplicate && d.status === 'pending' ? 1 : 0;
    } catch (err) {
      if (!(err instanceof ValidationError)) throw err;
      return 0; // a misread email must not stop the ones after it
    }
  },

  /** The daily job: everyone's mail, longest unchecked first. */
  async syncAll() {
    if (!isAvailable()) return;
    const started = Date.now();
    const rows = await db.select({ userId: s.gmailConnections.userId }).from(s.gmailConnections)
      .where(eq(s.gmailConnections.status, 'active'))
      .orderBy(sql`${s.gmailConnections.lastCheckedAt} NULLS FIRST`);
    for (const { userId } of rows) {
      if (Date.now() - started > CRON_BUDGET_MS) return;
      await this.sync(userId).catch(() => {}); // logged in sync
    }
  }
};
