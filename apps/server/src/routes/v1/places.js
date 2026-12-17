import express from 'express';
import { requireAuth } from '../../middleware/auth.js';
import { route } from '../routeHelpers.js';
import { reverseGeocode } from '../../services/reverseGeocode.js';

// "Use current location" on the entry sheet: coordinates in, a short place name out
export const v1PlacesRouter = express.Router();
v1PlacesRouter.use(requireAuth);

v1PlacesRouter.get('/reverse', route(async (req, res) => (
  res.success(await reverseGeocode(req.query.lat, req.query.lng))
)));
