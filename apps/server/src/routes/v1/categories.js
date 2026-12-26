import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { route } from '../routeHelpers.js';
import { CategoryService } from '../../domain/categoryService.js';

// The user's own labelled spends; the apps build the category model from them (ADR 0095)
export const v1CategoriesRouter = express.Router();
v1CategoriesRouter.use(requireAuth);

v1CategoriesRouter.get('/entries', route(async (req, res) => (
  res.success({ entries: await CategoryService.entries(req.userId) }, 200, {}, { aliases: false })
)));
