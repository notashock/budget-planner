import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { requireCaptureAuth, CaptureTokens } from '../../middleware/captureAuth.js';
import { DetectionService } from '../../domain/detectionService.js';
import { SENDERS } from '../../capture/parser.js';
import { route } from '../routeHelpers.js';

// Detected Transactions (ADR 0078). These routes accept a full login or a capture token.
export const v1DetectionsRouter = express.Router();
v1DetectionsRouter.use(requireCaptureAuth);

// POST /api/v1/detections { detections: [{ source, direction, amount, currency?, receivedAt (message time), txnDate?,
//   bankCode?, last4?, instrument?, counterparty?, reference?, balanceAfter?, snippet? }] } -> { detections: [... , duplicate] }
v1DetectionsRouter.post('/', route(async (req, res) => res.success(await DetectionService.ingest(req.userId, req.body), 201)));

// GET /api/v1/detections?status=pending[,confirmed,ignored,merged]
v1DetectionsRouter.get('/', route(async (req, res) => res.success(await DetectionService.list(req.userId, req.query))));

// POST /api/v1/detections/:id/confirm { as: spend|income|refund|transfer|mark_paid, category?, name?, note?, accountId?,
//   otherAccountId? (transfer), transactionId? (mark_paid), amount? (needed for foreign currency), date? }
v1DetectionsRouter.post('/:id/confirm', route(async (req, res) => res.success(await DetectionService.confirm(req.userId, req.params.id, req.body))));

// POST /api/v1/detections/:id/link { transactionId } -> already logged by hand
v1DetectionsRouter.post('/:id/link', route(async (req, res) => res.success(await DetectionService.link(req.userId, req.params.id, req.body))));

v1DetectionsRouter.post('/:id/ignore', route(async (req, res) => res.success(await DetectionService.ignore(req.userId, req.params.id))));

export const v1CaptureRouter = express.Router();

// Capture tokens are made, listed and revoked only with a full login
v1CaptureRouter.post('/tokens', requireAuth, route(async (req, res) => res.success(await CaptureTokens.issue(req.userId, req.body), 201)));
v1CaptureRouter.get('/tokens', requireAuth, route(async (req, res) => res.success(await CaptureTokens.list(req.userId))));
v1CaptureRouter.delete('/tokens/:id', requireAuth, route(async (req, res) => res.success(await CaptureTokens.revoke(req.userId, req.params.id))));

// Known bank senders, for the phone's filter and bank discovery
v1CaptureRouter.get('/templates', requireCaptureAuth, (req, res) => res.success(SENDERS));

// Banks the user confirmed after the inbox scan
v1CaptureRouter.get('/banks', requireCaptureAuth, route(async (req, res) => res.success(await DetectionService.listBanks(req.userId))));
v1CaptureRouter.put('/banks', requireCaptureAuth, route(async (req, res) => res.success(await DetectionService.saveBanks(req.userId, req.body))));
