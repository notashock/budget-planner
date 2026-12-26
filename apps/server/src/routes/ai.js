import express from 'express';
import rateLimit from 'express-rate-limit';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import * as s from '../db/schema.js';
import { requireAuth } from '../middleware/auth.js';
import { GeminiAssistantAdapter } from '../ai/geminiAdapter.js';
import { config } from '../config.js';
import { sharedRateLimitStore } from '../middleware/rateLimitStore.js';
import { safeError } from '../utils/safeError.js';

export const aiRouter = express.Router();
aiRouter.use(requireAuth);

// Each request costs money: at most 20 per user in 10 minutes, whatever address they come from
const aiLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: { error: 'Too many assistant requests. Please wait a few minutes before trying again.' },
  standardHeaders: true,
  legacyHeaders: false,
  store: sharedRateLimitStore('ai'),
  passOnStoreError: true,
  keyGenerator: (req) => req.userId
});

aiRouter.use(aiLimiter);

// Middleware: ensure AI assistant is enabled in user settings
async function requireAiEnabled(req, res, next) {
  try {
    const userId = req.userId;
    const setting = await db.query.settings.findFirst({
      where: eq(s.settings.userId, userId)
    });
    if (!setting || !setting.aiAssistantEnabled) {
      return res.status(403).json({
        error: 'AI assistant is disabled. Enable it in settings to use this feature.'
      });
    }
    next();
  } catch (err) {
    console.error('Verify AI permissions error:', safeError(err));
    return res.status(500).json({ error: 'Failed to verify AI assistant permissions' });
  }
}

aiRouter.use(requireAiEnabled);

// Longer than any real description or month; keeps one request from sending a huge prompt
const MAX_TEXT = 2000;
const MAX_EVENTS = 500;

const adapter = new GeminiAssistantAdapter(config.geminiApiKey);

// POST /api/ai/parse-text
aiRouter.post('/parse-text', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ error: 'Input text is required' });
    }

    if (text.length > MAX_TEXT) {
      return res.status(400).json({ error: `Keep the description under ${MAX_TEXT} characters` });
    }

    const draftItem = await adapter.parseText(text);
    return res.json({ item: draftItem });
  } catch (err) {
    return res.status(422).json({ error: err.message || 'Failed to parse text' });
  }
});

// POST /api/ai/explain-timeline
aiRouter.post('/explain-timeline', async (req, res) => {
  try {
    const { timelineSummary, safetyFloor } = req.body;
    if (!timelineSummary || typeof safetyFloor !== 'number') {
      return res.status(400).json({ error: 'Valid timeline summary and safety floor required' });
    }

    // Strip sensitive fields: only keep label, amount, balanceAfter, date
    const sanitizedEvents = (timelineSummary.events || []).slice(0, MAX_EVENTS).map((e) => ({
      date: String(e.date || '').slice(0, 10),
      label: String(e.label || 'Expense').slice(0, 200),
      amount: Number(e.amount) || 0,
      balanceAfter: Number(e.balanceAfter) || 0
    }));

    const cleanSummary = {
      endingBalance: Number(timelineSummary.endingBalance) || 0,
      lowestBalance: Number(timelineSummary.lowestBalance) || 0,
      lowestDate: String(timelineSummary.lowestDate || '').slice(0, 10),
      floorBreached: Boolean(timelineSummary.floorBreached),
      events: sanitizedEvents
    };

    const explanation = await adapter.explainTimeline(cleanSummary, safetyFloor);
    return res.json(explanation);
  } catch (err) {
    return res.status(422).json({ error: err.message || 'Failed to explain timeline' });
  }
});
