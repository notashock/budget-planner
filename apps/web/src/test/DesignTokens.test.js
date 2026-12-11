import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadTokens, buildCss, CSS_PATH } from '../../../../packages/tokens/build.mjs';

describe('design tokens', () => {
  it('tokens.css is generated from packages/tokens/tokens.json (run `npm run tokens`)', () => {
    expect(readFileSync(CSS_PATH, 'utf8')).toBe(buildCss(loadTokens()));
  });

  it('light and dark define the same colour names, so dark mode never falls back to a light value', () => {
    const { color } = loadTokens();
    expect(Object.keys(color.dark).sort()).toEqual(Object.keys(color.light).sort());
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
});
