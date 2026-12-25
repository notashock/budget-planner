#!/usr/bin/env node
// Generates the web and Android token files from tokens.json.
//   node packages/tokens/build.mjs          write both files
//   node packages/tokens/build.mjs --check  exit 1 if either file is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
export const CSS_PATH = resolve(root, 'apps/web/src/styles/tokens.css');
export const DART_PATH = resolve(root, 'apps/mobile/lib/theme/app_tokens.dart');

const HEADER = 'Generated from packages/tokens/tokens.json by `npm run tokens`. Do not edit by hand.';

export function loadTokens() {
  return JSON.parse(readFileSync(resolve(here, 'tokens.json'), 'utf8'));
}

const px = (n) => (n === 0 ? '0' : `${n}px`);

function colorLines(map, indent) {
  return Object.entries(map).map(([k, v]) => `${indent}--${k}: ${v};`).join('\n');
}

export function buildCss(t) {
  const r = t.radius;
  const lines = [];
  lines.push(`/* ${HEADER}`);
  lines.push('');
  lines.push('   Breakpoints (media queries cannot read custom properties, so these are the');
  lines.push('   only widths used in @media rules across src/styles):');
  lines.push('     phone        < 600px   (max-width: 599px)');
  lines.push('     large phone  < 768px   (max-width: 767px)  — bottom nav below, header nav above');
  lines.push('     tablet       768–1023px');
  lines.push('     laptop       >= 1024px (min-width: 1024px) — two-column Plan layout');
  lines.push('');
  lines.push('   Materials: --glass and --blur-glass are only for things that float over content:');
  lines.push('   the phone dock, the compact header, the web toolbar and sheets. Content cards stay solid. */');
  lines.push('');
  lines.push(':root {');
  lines.push(colorLines(t.color.light, '  '));
  for (const [name, a] of Object.entries(t.accent)) if (!name.startsWith('$')) lines.push(`  --accent-${name}: ${a.light.brand};`);
  lines.push('  --border-focus: var(--brand);');
  lines.push('  --focus-ring: 0 0 0 2px var(--brand);');
  lines.push('');
  lines.push('  /* Type: caption, body, title, large title and hero number are the scale new code uses */');
  for (const [k, v] of Object.entries(t.fontSize)) lines.push(`  --fs-${k}: ${px(v)};`);
  lines.push('  --fs-display: clamp(32px, 4vw, var(--fs-hero));');
  lines.push("  --font-family: 'Inter Variable', 'Inter', -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, Helvetica, Arial, sans-serif;");
  lines.push("  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;");
  lines.push('');
  lines.push('  /* Spacing (4px grid) */');
  for (const [k, v] of Object.entries(t.space)) lines.push(`  --space-${k}: ${px(v)};`);
  lines.push('  --space-page-x: clamp(12px, 3vw, 28px);');
  lines.push('  --space-page-y: clamp(14px, 2.5vw, 28px);');
  lines.push('');
  lines.push('  /* Radius: control, card and sheet are the scale new code uses; xs–xl stay until each screen moves over */');
  lines.push(`  --radius-control: ${px(r.control)};`);
  lines.push(`  --radius-card: ${px(r.card)};`);
  lines.push(`  --radius-sheet: ${px(r.sheet)};`);
  lines.push(`  --radius-pill: ${px(r.pill)};`);
  lines.push(`  --radius-xs: ${px(r.xs)};`);
  lines.push(`  --radius-sm: ${px(r.sm)};`);
  lines.push(`  --radius: ${px(r.default)};`);
  lines.push(`  --radius-md: ${px(r.md)};`);
  lines.push(`  --radius-lg: ${px(r.lg)};`);
  lines.push(`  --radius-xl: ${px(r.xl)};`);
  lines.push('');
  lines.push('  /* Form controls. Phones override these in responsive-mobile.css */');
  lines.push(`  --control-h: ${px(t.control.h)};`);
  lines.push(`  --control-h-sm: ${px(t.control['h-sm'])};`);
  lines.push(`  --control-h-hero: ${px(t.control['h-hero'])};`);
  lines.push(`  --touch-target: ${px(t.control.touch)};`);
  lines.push('  --field-radius: var(--radius-control);');
  lines.push('  --field-pad-x: 12px;');
  lines.push('  --field-gap: 6px;');
  lines.push('  --form-gap: var(--space-4);');
  lines.push('  --sheet-pad-x: var(--space-6);');
  lines.push('');
  lines.push('  /* Material */');
  lines.push(`  --blur-glass: blur(${t.blur.glass}px) saturate(180%);`);
  lines.push(`  --blur-scrim: blur(${t.blur.scrim}px);`);
  lines.push('');
  lines.push('  /* App-wide stacking order (root stacking context only) */');
  for (const [k, v] of Object.entries(t.z)) lines.push(`  --z-${k}: ${v};`);
  lines.push('');
  lines.push('  --bottom-nav-height: 56px;');
  lines.push('');
  lines.push('  /* Motion: quick and subtle; reduced-motion users get none (see motion.css) */');
  for (const [k, v] of Object.entries(t.motion.duration)) lines.push(`  --dur-${k}: ${v}ms;`);
  for (const [k, v] of Object.entries(t.motion.ease)) lines.push(`  --ease-${k}: cubic-bezier(${v.join(', ')});`);
  lines.push('}');
  lines.push('');
  lines.push('/* Dark: one set of values, applied by the theme switch or by the system setting */');
  lines.push('[data-theme="dark"] {');
  lines.push(colorLines(t.color.dark, '  '));
  for (const [name, a] of Object.entries(t.accent)) if (!name.startsWith('$')) lines.push(`  --accent-${name}: ${a.dark.brand};`);
  lines.push('}');
  lines.push('');
  lines.push('@media (prefers-color-scheme: dark) {');
  lines.push('  :root:not([data-theme="light"]) {');
  lines.push(colorLines(t.color.dark, '    '));
  lines.push('  }');
  lines.push('}');
  lines.push('');
  lines.push('/* Accents the user can pick; with none set, --brand is the black and white above */');
  for (const [name, a] of Object.entries(t.accent)) {
    if (name.startsWith('$')) continue;
    lines.push(`:root[data-accent="${name}"] {`);
    lines.push(colorLines(a.light, '  '));
    lines.push('}');
    lines.push(`[data-theme="dark"][data-accent="${name}"] {`);
    lines.push(colorLines(a.dark, '  '));
    lines.push('}');
  }
  lines.push('');
  lines.push('/* System Colors accent mode: adopts the OS/browser AccentColor across every interactive control */');
  lines.push('@supports (color: AccentColor) {');
  lines.push('  :root[data-accent="system"],');
  lines.push('  [data-theme="dark"][data-accent="system"] {');
  lines.push('    --brand: AccentColor;');
  lines.push('    --brand-contrast: AccentColorText;');
  lines.push('    --brand-subtle: color-mix(in srgb, AccentColor 14%, transparent);');
  lines.push('  }');
  lines.push('}');
  lines.push('');
  return lines.join('\n');
}

// "#rrggbb" or "rgba(r, g, b, a)" -> 0xAARRGGBB
export function toArgb(v) {
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) return `0xFF${hex[1].toUpperCase()}`;
  const m = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(v);
  if (!m) return null;
  const a = Math.round(Number(m[4]) * 255);
  const h = (n) => Number(n).toString(16).padStart(2, '0').toUpperCase();
  return `0x${h(a)}${h(m[1])}${h(m[2])}${h(m[3])}`;
}

const camel = (s) => s.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const cap = (s) => s[0].toUpperCase() + s.slice(1);

export function buildDart(t) {
  const out = [];
  out.push(`// ${HEADER}`);
  out.push('// ignore_for_file: constant_identifier_names');
  out.push("import 'package:flutter/material.dart';");
  out.push('');
  out.push('/// Design tokens shared with the web app (apps/web/src/styles/tokens.css).');
  out.push('abstract final class AppTokens {');
  out.push('  /// The accents the user can pick; the default is black and white (`lightBrand`, `darkBrand`).');
  out.push('  static const accents = <String, AccentToken>{');
  for (const [name, a] of Object.entries(t.accent)) {
    if (name.startsWith('$')) continue;
    const c = (mode, k) => `Color(${toArgb(a[mode][k])})`;
    out.push(`    '${name}': AccentToken('${a.label}', ${c('light', 'brand')}, ${c('light', 'brand-contrast')}, ${c('dark', 'brand')}, ${c('dark', 'brand-contrast')}),`);
  }
  out.push('  };');
  out.push('');
  for (const mode of ['light', 'dark']) {
    for (const [k, v] of Object.entries(t.color[mode])) {
      const argb = toArgb(v);
      if (!argb) continue; // shadows are CSS strings; Flutter builds its own
      out.push(`  static const ${mode}${cap(camel(k))} = Color(${argb});`);
    }
  }
  out.push('');
  for (const [k, v] of Object.entries(t.radius)) {
    if (['control', 'card', 'sheet'].includes(k)) out.push(`  static const radius${cap(k)} = ${v.toFixed(1)};`);
  }
  for (const [k, v] of Object.entries(t.space)) out.push(`  static const space${k} = ${Number(v).toFixed(1)};`);
  for (const k of ['caption', 'body', 'title', 'large-title', 'hero']) {
    out.push(`  static const fontSize${cap(camel(k))} = ${Number(t.fontSize[k]).toFixed(1)};`);
  }
  out.push(`  static const blurGlass = ${Number(t.blur.glass).toFixed(1)};`);
  for (const [k, v] of Object.entries(t.motion.duration)) out.push(`  static const dur${cap(k)} = Duration(milliseconds: ${v});`);
  for (const [k, v] of Object.entries(t.motion.ease)) out.push(`  static const ease${cap(camel(k))} = Cubic(${v.map((n) => Number(n).toFixed(2)).join(', ')});`);
  out.push(`  static const touchTarget = ${Number(t.control.touch).toFixed(1)};`);
  out.push('}');
  out.push('');
  out.push('/// One accent: its colour in each theme, and the text colour that reads on it.');
  out.push('class AccentToken {');
  out.push('  const AccentToken(this.label, this.light, this.onLight, this.dark, this.onDark);');
  out.push('  final String label;');
  out.push('  final Color light, onLight, dark, onDark;');
  out.push('}');
  out.push('');
  return out.join('\n');
}

function main() {
  const t = loadTokens();
  const files = [[CSS_PATH, buildCss(t)], [DART_PATH, buildDart(t)]];
  if (process.argv.includes('--check')) {
    const stale = files.filter(([p, s]) => {
      try { return readFileSync(p, 'utf8') !== s; } catch { return true; }
    });
    if (stale.length) {
      console.error(`Out of date: ${stale.map(([p]) => p).join(', ')}. Run \`npm run tokens\`.`);
      process.exit(1);
    }
    console.log('Tokens are up to date.');
    return;
  }
  for (const [p, s] of files) writeFileSync(p, s);
  console.log(`Wrote ${files.map(([p]) => p.replace(root + '/', '')).join(' and ')}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
