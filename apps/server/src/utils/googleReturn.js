import { config } from '../config.js';

/** Where the web app is served. Google only returns to addresses registered with it, so a forged Host header leads nowhere. */
export const appUrl = (req) => config.appUrl || `${req.protocol}://${req.get('host')}`;

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The page between Google and the Android app: opens budgetplanner://`host`, with a link if the
 * browser won't.
 */
export function backToAppPage(host, params) {
  const link = escapeHtml(`budgetplanner://${host}?${new URLSearchParams(params)}`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${link}"><title>Budget Planner</title>
<style>:root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100vh;margin:0;font:16px system-ui,sans-serif}a{padding:14px 24px;border-radius:14px;background:CanvasText;color:Canvas;text-decoration:none;font-weight:600}</style>
</head><body><a href="${link}">Back to Budget Planner</a></body></html>`;
}
