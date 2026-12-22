import { AIAssistantProvider } from './interface.js';
import { validateDraftItemSchema, validateExplanationSchema } from './schema.js';

// Google retires models, so the model can be changed with GEMINI_MODEL without a release.
const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
const GEMINI_TIMEOUT_MS = 30000;

export class GeminiAssistantAdapter extends AIAssistantProvider {
  /**
   * @param {string} apiKey - Gemini API Key from server environment variable
   * @param {string} model - Gemini model id
   */
  constructor(apiKey = process.env.GEMINI_API_KEY || '', model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL) {
    super();
    this.apiKey = apiKey;
    this.model = model;
  }

  /**
   * Asks Gemini for a JSON answer and returns its text.
   * Reference: https://ai.google.dev/gemini-api/docs/generate-content
   * @param {string} prompt
   * @returns {Promise<string>}
   */
  async generate(prompt) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`, {
      method: 'POST',
      // In a header, because a URL ends up in logs and error messages
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' }
      }),
      signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`${this.model} answered ${response.status}`);
    const result = await response.json();
    const text = (result.candidates?.[0]?.content?.parts || [])
      .filter((part) => part.text && !part.thought)
      .map((part) => part.text)
      .join('');
    if (!text) throw new Error(`${this.model} sent no text`);
    return text;
  }

  /**
   * Turns natural language text into a structured draft item.
   * @param {string} text
   * @returns {Promise<object>}
   */
  async parseText(text) {
    if (!text || !text.trim()) {
      throw new Error('Input text is empty');
    }

    if (this.apiKey) {
      try {
        const prompt = `
You are a budget assistant. Convert the following user description of an expense into a single JSON budget item.
Amounts and prices must be in integer minor units (1 major currency unit = 100 minor units, e.g. 300 becomes 30000).
Rules:
- Type must be one of: 'one-time' or 'recurring'.
- Return ONLY valid JSON conforming to this schema without markdown or code fences:
{
  "name": "string",
  "type": "one-time" | "recurring",
  "priority": 0,
  "amount": number (in minor units),
  "day": number (1-31, for one-time),
  "dayOfMonth": number (1-31, for recurring)
}

Description to parse: "${text}"
`;

        return validateDraftItemSchema(JSON.parse(await this.generate(prompt)));
      } catch (err) {
        console.warn('Gemini API call failed, falling back to heuristic parser:', err.message);
      }
    }

    // Heuristic deterministic fallback when API key is not configured or network unavailable
    return this.fallbackParse(text);
  }

  /**
   * Analyzes deterministic engine output JSON and provides suggestions.
   * @param {object} timelineSummary
   * @param {number} safetyFloor
   * @returns {Promise<object>}
   */
  async explainTimeline(timelineSummary, safetyFloor) {
    if (this.apiKey) {
      try {
        // Send ONLY sanitized names and amounts, no credentials or private user info
        const sanitizedEvents = (timelineSummary.events || []).map((e) => ({
          date: e.date,
          label: e.label,
          amount: e.amount,
          balanceAfter: e.balanceAfter
        }));

        const prompt = `
You are a budget assistant. Analyze the following budget timeline summary and explain any safety floor breaches.
Safety floor: ${safetyFloor} minor units.
Floor breached: ${timelineSummary.floorBreached}.
Lowest balance: ${timelineSummary.lowestBalance} on ${timelineSummary.lowestDate}.
Ending balance: ${timelineSummary.endingBalance}.
Events: ${JSON.stringify(sanitizedEvents)}

Provide concise advice in sentence case. If breached, suggest moving an expense or adjusting income.
Return ONLY valid JSON:
{
  "summary": "Short 1-2 sentence overview",
  "suggestions": ["suggestion 1", "suggestion 2"]
}
`;

        return validateExplanationSchema(JSON.parse(await this.generate(prompt)));
      } catch (err) {
        console.warn('Gemini explain call failed, falling back to heuristic:', err.message);
      }
    }

    return this.fallbackExplain(timelineSummary, safetyFloor);
  }

  /**
   * Deterministic fallback text parser.
   * Recognizes patterns like "3 outings, 50 km each, 300 per ticket" or "groceries 250 on day 15".
   */
  fallbackParse(text) {
    const lower = text.toLowerCase();

    // Check for one-time or recurring amount and day
    const amountMatch = lower.match(/(?:\$|usd|inr|₹)?\s*(\d+(?:\.\d+)?)/);
    const dayMatch = lower.match(/(?:day|on)\s*(\d{1,2})/);
    const isRecurring = lower.includes('recurring') || lower.includes('monthly') || lower.includes('bill');

    const amount = amountMatch ? Math.round(parseFloat(amountMatch[1]) * 100) : 10000;
    const day = dayMatch ? parseInt(dayMatch[1], 10) : 1;

    if (isRecurring) {
      return validateDraftItemSchema({
        name: text.slice(0, 30).trim(),
        type: 'recurring',
        priority: 0,
        amount,
        dayOfMonth: Math.min(31, Math.max(1, day))
      });
    }

    return validateDraftItemSchema({
      name: text.slice(0, 30).trim(),
      type: 'one-time',
      priority: 0,
      amount,
      day: Math.min(31, Math.max(1, day))
    });
  }

  /**
   * Deterministic fallback explanation generator.
   */
  fallbackExplain(summary, safetyFloor) {
    if (!summary.floorBreached) {
      return validateExplanationSchema({
        summary: 'Your projected balance stays safely above your safety floor throughout the month.',
        suggestions: [
          'No immediate changes needed.',
          `You have a buffer of ${(summary.lowestBalance - safetyFloor) / 100} units above your floor.`
        ]
      });
    }

    const deficit = (safetyFloor - summary.lowestBalance) / 100;
    return validateExplanationSchema({
      summary: `Your safety floor is breached on ${summary.lowestDate} with a deficit of ${deficit.toFixed(2)}.`,
      suggestions: [
        'Consider rescheduling large discretionary expenses until after your primary income date.',
        'Reducing non-essential outings or formula trips this month can restore your safety margin.'
      ]
    });
  }
}
