import { and, eq, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { verifyToken, signToken } from '../utils/jwt.js';
import { resolveAuthUser, isValidUuid } from './auth.js';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { NotFoundError } from '../utils/errors.js';

// Capture tokens (ADR 0078): the phone's background code posts and answers
// detections with these. They work only on routes guarded here, and stop at once when revoked.

const CAPTURE_TOKEN_DAYS = 365;

/** Accepts a full login, or a live capture token. */
export async function requireCaptureAuth(req, res, next) {
  try {
    if (resolveAuthUser(req)) return next();
    const header = req.headers.authorization || '';
    const decoded = header.startsWith('Bearer ') ? verifyToken(header.slice(7).trim(), config.jwtSecret) : null;
    if (decoded?.scope === 'capture' && isValidUuid(decoded.userId) && isValidUuid(decoded.jti)) {
      const [live] = await db
        .update(s.captureTokens)
        .set({ lastUsedAt: new Date() })
        .where(and(
          eq(s.captureTokens.id, decoded.jti),
          eq(s.captureTokens.userId, decoded.userId),
          isNull(s.captureTokens.revokedAt)
        ))
        .returning({ id: s.captureTokens.id });
      if (live) {
        req.userId = decoded.userId;
        req.captureTokenId = live.id;
        return next();
      }
    }
    return res.status(401).json({ error: 'Authentication required' });
  } catch (err) {
    return next(err);
  }
}

export const CaptureTokens = {
  async issue(userId, body = {}) {
    const deviceName = String(body.deviceName || '').trim().slice(0, 60);
    const [row] = await db.insert(s.captureTokens).values({ userId, deviceName }).returning();
    const token = signToken({ userId, scope: 'capture', jti: row.id }, config.jwtSecret, CAPTURE_TOKEN_DAYS);
    return { id: row.id, deviceName, token };
  },

  async list(userId) {
    const rows = await db
      .select({ id: s.captureTokens.id, deviceName: s.captureTokens.deviceName, createdAt: s.captureTokens.createdAt, lastUsedAt: s.captureTokens.lastUsedAt })
      .from(s.captureTokens)
      .where(and(eq(s.captureTokens.userId, userId), isNull(s.captureTokens.revokedAt)));
    return { tokens: rows };
  },

  async revoke(userId, id) {
    if (!isValidUuid(String(id))) throw new NotFoundError('Token not found');
    const [row] = await db
      .update(s.captureTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(s.captureTokens.id, id), eq(s.captureTokens.userId, userId), isNull(s.captureTokens.revokedAt)))
      .returning({ id: s.captureTokens.id });
    if (!row) throw new NotFoundError('Token not found');
    return { revoked: row.id };
  }
};
