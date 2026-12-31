import { and, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { passThroughDeltas } from '@budget/engine';
import { db, savepoint, transactional } from '../db/index.js';
import * as s from '../db/schema.js';
import { isValidUuid } from '../middleware/auth.js';
import { isDuplicate } from '../utils/credentials.js';
import { ConflictError, NotFoundError, ValidationError } from '../utils/errors.js';

/**
 * Profiles and following (ADR 0094).
 *
 * A follow goes one way and counts once the followed person accepts it. All it shows the
 * follower is what is outstanding on the Held & Lent records that the followed person marked
 * as being about them: never a name, note, entry, balance or anyone else's record.
 */

const HANDLE = /^[a-z][a-z0-9_]{2,19}$/;
const MAX_NAME = 50;
// Control characters and the ones that reverse text, which could make a name read as another
// eslint-disable-next-line no-control-regex
const HIDDEN_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const cleanHandle = (value) => (typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : '');

const ownProfile = (userId) => db.query.profiles.findFirst({ where: eq(s.profiles.userId, userId) });

/** A follow this user is part of, on the side named (or either). */
async function loadFollow(userId, followId, side = null) {
  const follow = isValidUuid(followId)
    ? await db.query.follows.findFirst({ where: eq(s.follows.id, followId) })
    : null;
  const isPart = follow && (side ? follow[side] === userId : follow.followerId === userId || follow.followedId === userId);
  if (!isPart) throw new NotFoundError('Not found');
  return follow;
}

/**
 * What the people this user follows recorded about them: follow id -> { owedToYou, owedByYou }.
 * Read from the followed person's records, so 'held' is this user's money with them.
 */
async function sharedMoney(userId) {
  const { transactions: t, personFunds: f } = s;
  const rows = await db
    .select({
      followId: s.follows.id,
      fundId: f.id,
      origin: t.origin,
      total: sql`coalesce(sum(abs(${t.amount})), 0)`.mapWith(Number)
    })
    .from(s.follows)
    .innerJoin(s.followRecords, eq(s.followRecords.followId, s.follows.id))
    .innerJoin(f, and(eq(f.id, s.followRecords.personFundId), eq(f.userId, s.follows.followedId)))
    .leftJoin(t, and(eq(t.personFundId, f.id), eq(t.userId, f.userId), eq(t.status, 'successful')))
    .where(and(eq(s.follows.followerId, userId), eq(s.follows.status, 'accepted')))
    .groupBy(s.follows.id, f.id, t.origin);

  const byFund = new Map();
  for (const { followId, fundId, origin, total } of rows) {
    const fund = byFund.get(fundId) || { followId, held: 0, lent: 0 };
    const { held, lent } = passThroughDeltas(origin, total);
    fund.held += held;
    fund.lent += lent;
    byFund.set(fundId, fund);
  }
  const byFollow = new Map();
  for (const { followId, held, lent } of byFund.values()) {
    const money = byFollow.get(followId) || { owedToYou: 0, owedByYou: 0 };
    money.owedToYou += Math.max(0, held);
    money.owedByYou += Math.max(0, lent);
    byFollow.set(followId, money);
  }
  return byFollow;
}

export const ProfileService = {
  /** Everything the profile page shows: { profile, following, followers }. */
  async overview(userId) {
    const own = await ownProfile(userId);
    if (!own) return { profile: null, following: [], followers: [] };

    const people = await db
      .select({
        id: s.follows.id,
        followerId: s.follows.followerId,
        status: s.follows.status,
        name: s.profiles.name,
        handle: s.profiles.handle
      })
      .from(s.follows)
      .innerJoin(s.profiles, and(
        or(eq(s.profiles.userId, s.follows.followerId), eq(s.profiles.userId, s.follows.followedId)),
        ne(s.profiles.userId, userId)
      ))
      .where(or(eq(s.follows.followerId, userId), eq(s.follows.followedId, userId)))
      .orderBy(s.profiles.name, s.profiles.handle);

    const following = people.filter((p) => p.followerId === userId);
    const followers = people.filter((p) => p.followerId !== userId);
    const money = following.some((p) => p.status === 'accepted') ? await sharedMoney(userId) : new Map();
    const records = followers.length
      ? await db.query.followRecords.findMany({ where: inArray(s.followRecords.followId, followers.map((p) => p.id)) })
      : [];

    const person = ({ id, status, name, handle }) => ({ id, status, name, handle });
    return {
      profile: { name: own.name, handle: own.handle },
      // money is null until the person has marked a record as being about this user
      following: following.map((p) => ({ ...person(p), money: money.get(p.id) || null })),
      followers: followers.map((p) => ({
        ...person(p),
        personFundIds: records.filter((r) => r.followId === p.id).map((r) => r.personFundId)
      }))
    };
  },

  async saveProfile(userId, body = {}) {
    const handle = cleanHandle(body.handle);
    if (!HANDLE.test(handle)) {
      throw new ValidationError('A username has 3 to 20 letters, numbers or underscores, and starts with a letter');
    }
    const name = String(body.name || '').replace(HIDDEN_CHARACTERS, '').trim();
    if (!name) throw new ValidationError('Name is required');
    if (name.length > MAX_NAME) throw new ValidationError(`A name can have at most ${MAX_NAME} characters`);
    try {
      await savepoint(() => db.insert(s.profiles).values({ userId, handle, name })
        .onConflictDoUpdate({ target: s.profiles.userId, set: { handle, name, updatedAt: new Date() } }));
    } catch (err) {
      if (isDuplicate(err)) throw new ConflictError('That username is taken');
      throw err;
    }
    return this.overview(userId);
  },

  /** Takes every follow, both ways, and the marked records with it. The money records stay. */
  async deleteProfile(userId) {
    await db.delete(s.profiles).where(eq(s.profiles.userId, userId));
    return this.overview(userId);
  },

  /** Asks to follow the person with exactly this username. Asking again changes nothing. */
  async follow(userId, body = {}) {
    if (!(await ownProfile(userId))) throw new ValidationError('Create your profile first');
    const handle = cleanHandle(body.handle);
    const person = HANDLE.test(handle)
      ? await db.query.profiles.findFirst({ where: eq(s.profiles.handle, handle) })
      : null;
    if (!person) throw new NotFoundError('No one has that username');
    if (person.userId === userId) throw new ValidationError('That is your own username');
    await db.insert(s.follows).values({ followerId: userId, followedId: person.userId }).onConflictDoNothing();
    return this.overview(userId);
  },

  async accept(userId, followId) {
    const follow = await loadFollow(userId, followId, 'followedId');
    await db.update(s.follows).set({ status: 'accepted' }).where(eq(s.follows.id, follow.id));
    return this.overview(userId);
  },

  /** Either person can end it: cancel or decline a request, unfollow, or remove a follower. */
  async endFollow(userId, followId) {
    const follow = await loadFollow(userId, followId);
    await db.delete(s.follows).where(eq(s.follows.id, follow.id));
    return this.overview(userId);
  },

  /** Marks which of this user's Held & Lent records are about a follower, replacing the last choice. */
  async setRecords(userId, followId, body = {}) {
    const follow = await loadFollow(userId, followId, 'followedId');
    if (follow.status !== 'accepted') throw new ValidationError('Accept the request first');
    const ids = Array.isArray(body.personFundIds) ? [...new Set(body.personFundIds)] : null;
    if (!ids || ids.length > 100 || !ids.every(isValidUuid)) throw new ValidationError('personFundIds must be a list of ids');
    if (ids.length) {
      const owned = await db.query.personFunds.findMany({
        columns: { id: true },
        where: and(eq(s.personFunds.userId, userId), inArray(s.personFunds.id, ids))
      });
      if (owned.length !== ids.length) throw new NotFoundError('Person not found');
    }
    await db.delete(s.followRecords).where(eq(s.followRecords.followId, follow.id));
    if (ids.length) {
      // A record is about one person: marking it here takes it from another follower
      await db.insert(s.followRecords).values(ids.map((personFundId) => ({ personFundId, followId: follow.id })))
        .onConflictDoUpdate({ target: s.followRecords.personFundId, set: { followId: follow.id } });
    }
    return this.overview(userId);
  }
};

transactional(ProfileService, ['saveProfile', 'deleteProfile', 'follow', 'accept', 'endFollow', 'setRecords']);
