import { MaliciousInputError } from '../utils/errors.js';

// Pattern-matching "firewall" rules (script tags, SQL keywords, "../") were removed:
// they rejected ordinary notes such as "../receipts" or "split 1=1" while adding no
// protection. SQL is parameterised (Drizzle) and React escapes all rendered text.
const PROTOTYPE_POLLUTION_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Deep inspection and sanitization of input values
 */
function inspectAndSanitize(val, path = '') {
  if (val === null || val === undefined) {
    return val;
  }

  if (typeof val === 'string') {
    // 1. Strip null bytes
    let cleaned = val.replace(/\0/g, '');

    return cleaned;
  }

  if (Array.isArray(val)) {
    return val.map((item, idx) => inspectAndSanitize(item, `${path}[${idx}]`));
  }

  if (typeof val === 'object') {
    const sanitizedObj = {};
    for (const key of Object.keys(val)) {
      if (PROTOTYPE_POLLUTION_KEYS.has(key)) {
        throw new MaliciousInputError(`Prohibited prototype pollution key '${key}' detected`);
      }
      sanitizedObj[key] = inspectAndSanitize(val[key], path ? `${path}.${key}` : key);
    }
    return sanitizedObj;
  }

  return val;
}

/**
 * What the web app's pages may load: only this site. Inline styles are allowed
 * because React components set them. vercel.json sends the same headers for the
 * hosted pages, which don't pass through this server (security_headers.test.js
 * keeps the two equal).
 */
export const PAGE_SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
};

/**
 * Defensive Security Firewall Middleware
 */
export function defenseFirewall(req, res, next) {
  // 1. Apply Defense-in-Depth Security Headers
  for (const [name, value] of Object.entries(PAGE_SECURITY_HEADERS)) res.setHeader(name, value);
  res.setHeader('X-XSS-Protection', '0');

  // 2. Deep-inspect parameters, query strings, and body payloads
  try {
    if (req.params) {
      req.params = inspectAndSanitize(req.params, 'params');
    }
    if (req.query) {
      req.query = inspectAndSanitize(req.query, 'query');
    }
    if (req.body) {
      req.body = inspectAndSanitize(req.body, 'body');
    }
    next();
  } catch (err) {
    next(err);
  }
}
