import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { WealthService } from '../../domain/wealthService.js';
import { route } from '../routeHelpers.js';

// The balance sheet and where money should go next (ADR 0098). Every answer is the whole page:
// { sheet, pattern, plan, accounts: [{ id, name, type, balance }], cards: [{ id, name, owed }], holdings: [...] }
// `pattern` and `plan` are null until a whole month is recorded.
const answer = (run, status = 200) => route(async (req, res) => res.success(await run(req), status, {}, { aliases: false }));

export const v1WealthRouter = express.Router();
v1WealthRouter.use(requireAuth);
v1WealthRouter.get('/', answer((req) => WealthService.overview(req.userId)));
v1WealthRouter.post('/holdings', answer((req) => WealthService.addHolding(req.userId, req.body), 201));
v1WealthRouter.patch('/holdings/:id', answer((req) => WealthService.updateHolding(req.userId, req.params.id, req.body)));
v1WealthRouter.delete('/holdings/:id', answer((req) => WealthService.removeHolding(req.userId, req.params.id)));
