import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { route } from '../routeHelpers.js';
import { CategoryService } from '../../domain/categoryService.js';

// The user's own labelled spends; the apps build the category model from them (ADR 0095)
export const v1CategoriesRouter = express.Router();
v1CategoriesRouter.use(requireAuth);

v1CategoriesRouter.get('/entries', route(async (req, res) => {
  const [entries, incomes] = await Promise.all([CategoryService.entries(req.userId), CategoryService.incomes(req.userId)]);
  res.success({ entries, incomes }, 200, {}, { aliases: false });
}));
