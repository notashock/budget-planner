import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { transactionHandlers } from '../transactions.js';

export const v1ReportsRouter = express.Router();
v1ReportsRouter.use(requireAuth);

// GET /api/v1/reports/irregular?asOfDate=YYYY-MM-DD
v1ReportsRouter.get('/irregular', transactionHandlers.irregularReports);

// GET /api/v1/reports/breakdown?accountId= (every month and year next to the one before it)
v1ReportsRouter.get('/breakdown', transactionHandlers.breakdown);

// GET /api/v1/reports/breakdown/:year/entries?accountId= (what is behind a year's categories)
v1ReportsRouter.get('/breakdown/:year/entries', transactionHandlers.breakdownYearEntries);

// GET /api/v1/reports/breakdown/:year/:month/entries?accountId= (what is behind each day of that month)
v1ReportsRouter.get('/breakdown/:year/:month/entries', transactionHandlers.breakdownEntries);
