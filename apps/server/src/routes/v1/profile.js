import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { requireAuth } from '../../middleware/auth.js';
import { sharedRateLimitStore } from '../../middleware/rateLimitStore.js';
import { ProfileService } from '../../domain/profileService.js';
import { route } from '../routeHelpers.js';

// Profiles and following (ADR 0094). Every answer is the whole page:
// { profile: { name, handle } | null,
//   following: [{ id, status, name, handle, money: { owedToYou, owedByYou } | null }],
//   followers: [{ id, status, name, handle, personFundIds }] }
// `id` is the follow's id. Another person's user id or email is never sent.
const answer = (run) => route(async (req, res) => res.success(await run(req), 200, {}, { aliases: false }));

// Each request tells whether a username exists, and puts a request in front of someone
const followLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore('follow'),
  passOnStoreError: true,
  keyGenerator: (req) => req.userId,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Too many follow requests. Please try again later.' }
});

export const v1ProfileRouter = express.Router();
v1ProfileRouter.use(requireAuth);
v1ProfileRouter.get('/', answer((req) => ProfileService.overview(req.userId)));
v1ProfileRouter.put('/', answer((req) => ProfileService.saveProfile(req.userId, req.body)));
v1ProfileRouter.delete('/', answer((req) => ProfileService.deleteProfile(req.userId)));

export const v1FollowsRouter = express.Router();
v1FollowsRouter.use(requireAuth);
v1FollowsRouter.post('/', followLimit, answer((req) => ProfileService.follow(req.userId, req.body)));
v1FollowsRouter.post('/:id/accept', answer((req) => ProfileService.accept(req.userId, req.params.id)));
v1FollowsRouter.put('/:id/records', answer((req) => ProfileService.setRecords(req.userId, req.params.id, req.body)));
v1FollowsRouter.delete('/:id', answer((req) => ProfileService.endFollow(req.userId, req.params.id)));
