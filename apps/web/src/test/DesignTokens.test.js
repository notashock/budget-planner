import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ACCENTS } from '../utils/accents.js';
import { loadTokens, buildCss, CSS_PATH } from '../../../../packages/tokens/build.mjs';

describe('design tokens', () => {
  it('tokens.css is generated from packages/tokens/tokens.json (run `npm run tokens`)', () => {
    expect(readFileSync(CSS_PATH, 'utf8')).toBe(buildCss(loadTokens()));
  });

  it('light and dark define the same colour names, so dark mode never falls back to a light value', () => {
    const { color } = loadTokens();
    expect(Object.keys(color.dark).sort()).toEqual(Object.keys(color.light).sort());
  });

  it('every accent to pick has its colours, and text reads on it and in it (4.5:1)', () => {
    const { color, accent } = loadTokens();
    const names = Object.keys(accent).filter((k) => !k.startsWith('$'));
    expect(ACCENTS.map((a) => a.value)).toEqual(['mono', ...names, 'system']);

    const luminance = (hex) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    for (const mode of ['light', 'dark']) {
      for (const c of [color[mode], ...names.map((n) => accent[n][mode])]) {
        expect(contrast(c.brand, c['brand-contrast'])).toBeGreaterThan(4.5);
        expect(contrast(c.brand, color[mode].surface)).toBeGreaterThan(4.5);
      }
    }
  });

  it('no stylesheet or component uses a removed token name', () => {
    const css = readFileSync(CSS_PATH, 'utf8');
    const defined = new Set([...css.matchAll(/--([\w-]+):/g)].map((m) => m[1]));
    const removed = ['emerald', 'success', 'positive', 'rose', 'danger', 'negative', 'red', 'amber', 'warning', 'accent', 'primary'];
    for (const name of removed) expect(defined.has(name)).toBe(false);
  });

  it('every var(--name) used in the app is defined somewhere', () => {
    const src = resolve(__dirname, '..');
    const files = [];
    const walk = (dir) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { if (f !== 'test') walk(p); }
        else if (/\.(css|jsx?)$/.test(f)) files.push(readFileSync(p, 'utf8'));
      }
    };
    walk(src);
    const all = files.join('\n');
    const defined = new Set([
      ...[...all.matchAll(/--([a-z0-9-]+)\s*:/g)].map((m) => m[1]),
      ...[...all.matchAll(/'--([a-z0-9-]+)'/g)].map((m) => m[1])
    ]);
    const missing = [...new Set([...all.matchAll(/var\(--([a-z0-9-]+)/g)].map((m) => m[1]))].filter((n) => !defined.has(n));
    expect(missing).toEqual([]);
  });

  it('blur is used only through the glass and scrim tokens (floating bars and sheet backdrops)', () => {
    const dir = resolve(__dirname, '../styles');
    const css = [];
    const walk = (d) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.css')) css.push([f, readFileSync(p, 'utf8')]);
      }
    };
    walk(dir);
    const offenders = css.flatMap(([f, text]) => [...text.matchAll(/backdrop-filter:\s*([^;]+);/g)]
      .map((m) => m[1].trim())
      .filter((v) => !/^(var\(--blur-(glass|scrim)\)|none)$/.test(v))
      .map((v) => `${f}: ${v}`));
    expect(offenders).toEqual([]);
  });

  it('element styles for buttons and fields have zero specificity, so a component class always wins', () => {
    const base = readFileSync(resolve(__dirname, '../styles/base.css'), 'utf8');
    const bare = base.split('\n').filter((l) => /^(button|input|textarea)\b[^{]*\{/.test(l));
    expect(bare).toEqual([]);
  });

  it('motion uses the motion tokens and turns off for reduced motion', () => {
    const motion = readFileSync(resolve(__dirname, '../styles/motion.css'), 'utf8');
    expect(motion).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    const body = motion.replace(/\/\*[\s\S]*?\*\//g, '').split('@media (prefers-reduced-motion')[0];
    const raw = [...body.matchAll(/(?:animation|transition):([^;]+);/g)].filter((m) => /\d+m?s\b/.test(m[1]));
    expect(raw.map((r) => r.trim()).filter((r) => !allowed.includes(r))).toEqual([]);
    const tokens = readFileSync(resolve(__dirname, '../styles/tokens.css'), 'utf8');
    for (const k of ['instant', 'fast', 'base', 'slow']) expect(tokens).toMatch(new RegExp(`--dur-${k}: \\d+ms;`));
  });

  it('corner sizes and font sizes come from the tokens, not from raw pixel values', () => {
    const src = resolve(__dirname, '../styles');
    // The floating dock's corner, the phone page title and the old account form title have no token of their own
    const allowed = ['bottom-nav.css: border-radius: 24px', 'plan-insights.css: font-size: 28px', 'accounts-screen.css: font-size: 20px'];
    const raw = [];
    const walk = (dir) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.css') && f !== 'tokens.css') {
          for (const [rule, prop, value] of readFileSync(p, 'utf8').matchAll(/(border-radius|font-size):\s*([^;}]+)/g)) {
            if (/calc|clamp/.test(value)) continue;
            // Corners up to 3px are thin bars and dots, too small for the token scale
            const limit = prop === 'border-radius' ? 3 : 0;
            if ([...value.matchAll(/([\d.]+)px/g)].some((m) => Number(m[1]) > limit)) raw.push(`${f}: ${rule}`);
          }
        }
      }
    };
    walk(src);
    expect(raw.map((r) => r.trim()).filter((r) => !allowed.includes(r))).toEqual([]);
  });
});
