import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { BudgetExecution } from '../domain/budgetExecution.js';
import { saveReplacing } from '../domain/replaceEntry.js';
import { route, yearMonth } from './routeHelpers.js';
import { assertMonthKey } from '../middleware/inputRules.js';

export const transactionsRouter = express.Router();
transactionsRouter.use(requireAuth);

/**
 * Transaction handlers, mounted here under /api and under /api/v1
 * (/transactions, /periods/:year/:month/transactions, /reports), so both
 * surfaces run the same code.
 */
export const transactionHandlers = {
  // Global / period-free list and create
  list: route(async (req, res) => res.success(await BudgetExecution.listAllTransactions(req.userId, req.query))),
  create: route(async (req, res) => res.success(await saveReplacing(req.userId, req.body,
    (entry) => BudgetExecution.recordGlobalTransaction(req.userId, entry)), 201)),

  listForMonth: route(async (req, res) => res.success(await BudgetExecution.listTransactions(req.userId, ...yearMonth(req), req.query))),
  createForMonth: route(async (req, res) => res.success(await saveReplacing(req.userId, req.body,
    (entry) => BudgetExecution.recordTransaction(req.userId, ...yearMonth(req), entry)), 201)),

  // One-tap mark as paid with actual confirmation
  pay: route(async (req, res) => res.success(await BudgetExecution.payWithRemainder(req.userId, req.params.id, req.body))),
  // Takes back a mark as paid (the Undo message)
  undoPay: route(async (req, res) => res.success(await BudgetExecution.undoPayment(req.userId, req.params.id, req.body))),
  // Cancel a planned transaction (with goal prompt action)
  cancel: route(async (req, res) => res.success(await BudgetExecution.cancelTransaction(req.userId, req.params.id, req.body))),
  // Takes back a cancellation (the Undo message)
  undoCancel: route(async (req, res) => res.success(await BudgetExecution.undoCancel(req.userId, req.params.id))),
  update: route(async (req, res) => res.success(await BudgetExecution.updateTransaction(req.userId, req.params.id, req.body))),
  remove: route(async (req, res) => res.success(await BudgetExecution.deleteTransaction(req.userId, req.params.id))),

  monthEndReview: route(async (req, res) => res.success(
    await BudgetExecution.getMonthEndReview(req.userId, ...yearMonth(req), { accountId: req.query.accountId })
  )),

  // Irregular income analytics: trailing 12M, smoothed income, runway, quarters, years
  irregularReports: route(async (req, res) => res.success(await BudgetExecution.getIrregularReports(req.userId, req.query))),
  breakdown: route(async (req, res) => res.success(await BudgetExecution.getBreakdown(req.userId, req.query), 200, {}, { aliases: false })),
  breakdownYearEntries: route(async (req, res) => {
    assertMonthKey(req.params.year, 1);
    res.success(await BudgetExecution.getBreakdownEntries(req.userId, Number(req.params.year), null, req.query), 200, {}, { aliases: false });
  }),
  breakdownEntries: route(async (req, res) => res.success(
    await BudgetExecution.getBreakdownEntries(req.userId, ...yearMonth(req), req.query), 200, {}, { aliases: false }
  ))
};

transactionsRouter.get('/transactions', transactionHandlers.list);
transactionsRouter.post('/transactions', transactionHandlers.create);
transactionsRouter.get('/reports/irregular', transactionHandlers.irregularReports);
transactionsRouter.get('/months/:year/:month/transactions', transactionHandlers.listForMonth);
transactionsRouter.post('/months/:year/:month/transactions', transactionHandlers.createForMonth);
transactionsRouter.get('/months/:year/:month/month-end-review', transactionHandlers.monthEndReview);
transactionsRouter.patch('/transactions/:id/pay', transactionHandlers.pay);
transactionsRouter.patch('/transactions/:id/cancel', transactionHandlers.cancel);
transactionsRouter.put('/transactions/:id', transactionHandlers.update);
transactionsRouter.delete('/transactions/:id', transactionHandlers.remove);
