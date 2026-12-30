import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { WealthService } from '../../domain/wealthService.js';
import { HoldingMoves } from '../../domain/holdingMoves.js';
import { ValidationError } from '../../utils/errors.js';
import { route } from '../routeHelpers.js';

// The balance sheet and where money should go next (ADR 0098). Every answer is the whole page:
// { sheet, pattern, plan, accounts: [{ id, name, type, balance }], cards: [{ id, name, owed }], holdings: [...] }
// Each holding: { id, kind, type, name, value, putIn, inIt, gotBack, paid, gain, moves: [{ id, ids, action, amount, gain, date, accountId, note, closes }], ... };
// `pastHoldings` are the ones sold whole. `pattern` and `plan` are null until a whole month is recorded.
const answer = (run, status = 200) => route(async (req, res) => res.success(await run(req), status, {}, { aliases: false }));

export const v1WealthRouter = express.Router();
v1WealthRouter.use(requireAuth);
v1WealthRouter.get('/', answer((req) => WealthService.overview(req.userId)));
// One past month: { key, month: the needs, wants and saved of `months` above, close: { on, netCash, opening, saved, income, spent, invested } }
v1WealthRouter.get('/:year/:month', answer((req) => {
  const [year, month] = [Number(req.params.year), Number(req.params.month)];
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) throw new ValidationError('Not a month');
  return WealthService.month(req.userId, year, month);
}));
v1WealthRouter.post('/holdings', answer((req) => WealthService.addHolding(req.userId, req.body), 201));
v1WealthRouter.patch('/holdings/:id', answer((req) => WealthService.updateHolding(req.userId, req.params.id, req.body)));
v1WealthRouter.delete('/holdings/:id', answer((req) => WealthService.removeHolding(req.userId, req.params.id)));
// Money put in, taken out or paid out (ADR 0100). A move is changed by the id of any of its entries, and deleted like any transaction.
v1WealthRouter.post('/moves', answer((req) => HoldingMoves.add(req.userId, req.body), 201));
v1WealthRouter.patch('/moves/:entryId', answer((req) => HoldingMoves.update(req.userId, req.params.entryId, req.body)));
