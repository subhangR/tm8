/**
 * Writes `builtin:factory-light` / `builtin:factory-dark` (the "Factory" look).
 * Each is the Native table of the same mode with the overrides below laid over
 * it. Keys that do not flip between modes live in SHARED alone, so the
 * always-dark ramp stays a swap of surface keys.
 *
 * Run: node scripts/build-factory-style.mjs   (--check: exit 1 on drift)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../../contract/src/builtins/', import.meta.url));
const SANS = "'Inter', 'SF Pro Text', 'SF Pro Display', -apple-system, BlinkMacSystemFont, system-ui, sans-serif";

const SHARED = {
  '--pn-ui': SANS,
  '--pn-serif': SANS,
  '--pn-mono': "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, monospace",
  '--pn-r-xs': '7px',
  '--pn-r-sm': '9px',
  '--pn-r-md': '14px',
  '--pn-r-lg': '18px',
  '--pn-track-mega': '0',
  '--pn-x-tile-blue': '#2563EB',
  '--pn-x-tile-green': '#0B7D54',
  '--pn-x-tile-violet': '#7C3AED',
  '--pn-x-tile-red': '#DC2626',
  '--pn-x-tile-teal': '#0F766E',
  '--pn-x-tile-magenta': '#BE185D',
  '--pn-x-tile-orange': '#8B5E34',
  '--pn-x-tile-amber': '#F59E0B',
};

const LIGHT = {
  '--pn-paper': '#FFFFFF',
  '--pn-surface': '#F7F8FA',
  '--pn-card': '#FFFFFF',
  '--pn-hover': '#F1F2F5',
  '--pn-active': '#F1E6EC',
  '--pn-line': '#E5E7EB',
  '--pn-line-2': '#D5D9E0',
  '--pn-ink': '#16181D',
  '--pn-ink-2': '#3A3F49',
  '--pn-ink-3': '#666D79',
  '--pn-ink-4': '#8A8F98',
  '--pn-brand': '#0B7D54',
  '--pn-brand-2': '#086343',
  '--pn-brand-soft': 'rgba(16, 185, 129, 0.13)',
  '--pn-brand-rgb': '11, 125, 84',
  '--pn-run': '#0B7D54',
  '--pn-run-soft': 'rgba(16, 185, 129, 0.13)',
  '--pn-wait': '#7C3AED',
  '--pn-wait-soft': 'rgba(124, 58, 237, 0.10)',
  '--pn-block': '#D03030',
  '--pn-block-soft': 'rgba(239, 68, 68, 0.11)',
  '--pn-info': '#2563EB',
  '--pn-info-soft': 'rgba(37, 99, 235, 0.10)',
  '--pn-pr-merged': '#7C3AED',
  '--pn-pr-merged-soft': 'rgba(124, 58, 237, 0.12)',
  '--pn-idle': '#717884',
  '--pn-idle-soft': 'rgba(107, 114, 128, 0.12)',
  '--pn-sh-sm': '0 1px 2px rgba(22, 24, 29, 0.05)',
  '--pn-sh-md': '0 1px 2px rgba(22, 24, 29, 0.04), 0 8px 28px rgba(22, 24, 29, 0.07)',
  '--pn-sh-pop': '0 14px 44px rgba(34, 24, 48, 0.18), 0 0 0 0.5px rgba(22, 24, 29, 0.08)',
  '--pn-x-hairline-soft': '#EEF0F3',
  '--pn-x-prose-ink': '#23262D',
};

const DARK = {
  '--pn-paper': '#15161D',
  '--pn-surface': '#1A1C24',
  '--pn-card': '#20222C',
  '--pn-hover': '#282B36',
  '--pn-active': '#3A2F3B',
  '--pn-line': '#2C2F3B',
  '--pn-line-2': '#3D4150',
  '--pn-ink': '#F2F3F7',
  '--pn-ink-2': '#CDD0DA',
  '--pn-ink-3': '#9CA2B0',
  '--pn-ink-4': '#737A89',
  '--pn-brand': '#34D399',
  '--pn-brand-2': '#6EE7B7',
  '--pn-brand-soft': 'rgba(52, 211, 153, 0.15)',
  '--pn-brand-rgb': '52, 211, 153',
  '--pn-run': '#34D399',
  '--pn-run-soft': 'rgba(52, 211, 153, 0.15)',
  '--pn-wait': '#B79CFF',
  '--pn-wait-soft': 'rgba(167, 139, 250, 0.17)',
  '--pn-block': '#FF8A80',
  '--pn-block-soft': 'rgba(248, 113, 113, 0.17)',
  '--pn-info': '#7FB0FF',
  '--pn-info-soft': 'rgba(96, 165, 250, 0.17)',
  '--pn-pr-merged': '#B79CFF',
  '--pn-pr-merged-soft': 'rgba(167, 139, 250, 0.18)',
  '--pn-idle': '#8B92A1',
  '--pn-idle-soft': 'rgba(139, 146, 161, 0.18)',
  '--pn-x-prose-ink': '#E4E6EC',
};

function build(mode, title, overrides) {
  const base = JSON.parse(readFileSync(`${DIR}native-${mode}.json`, 'utf8'));
  for (const key of Object.keys({ ...SHARED, ...overrides })) {
    if (!(key in base.tokens)) throw new Error(`build-factory-style: ${key} is not a token`);
  }
  const tokens = { ...base.tokens, ...SHARED, ...overrides };
  return {
    id: `builtin:factory-${mode}`,
    title,
    builtinRevision: 1,
    darkSibling: 'builtin:factory-dark',
    tokens: Object.fromEntries(Object.keys(tokens).sort().map((k) => [k, tokens[k]])),
  };
}

export function buildFactoryStyles() {
  return { 'factory-light': build('light', 'Factory Light', LIGHT), 'factory-dark': build('dark', 'Factory Dark', DARK) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const check = process.argv.includes('--check');
  for (const [name, style] of Object.entries(buildFactoryStyles())) {
    const text = `${JSON.stringify(style, null, 2)}\n`;
    if (!check) writeFileSync(`${DIR}${name}.json`, text);
    else if (readFileSync(`${DIR}${name}.json`, 'utf8') !== text) {
      console.error(`DRIFT: ${name}.json`);
      process.exitCode = 1;
    }
  }
}
