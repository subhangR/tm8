/**
 * PLAIN NAMES AND PRESETS for the appearance controls.
 *
 * Display only. Stored ids (`builtin:chatgpt-light`, ...) and the titles the
 * contract ships are untouched, so every saved preference keeps resolving;
 * this module decides what a viewer READS for them.
 *
 * A PRESET is a built-in light style with its dark sibling. The simple
 * controls work on presets: Light paints the light half, Dark the dark half,
 * Match system records both and lets the OS choose.
 */
import {
  BUILTIN_STYLES,
  BUILTIN_STYLE_IDS,
  OFFERED_BUILTIN_STYLES,
  STYLE_REGISTRY,
  parseStyleRef,
  resolveStyle,
  type BuiltinStyle,
  type StyleRef,
} from '@tm8/contract';

import type { StyleEntry, StyleState } from './style-store';
import { chooseStyle, chooseStylePair } from './style-sync';

/** What the UI calls a built-in. Ids never change; these may. */
const BUILTIN_DISPLAY_TITLES: Readonly<Record<string, string>> = {
  'builtin:factory-light': 'Factory Light',
  'builtin:factory-dark': 'Factory Dark',
  'builtin:chatgpt-light': 'Soft Light',
  'builtin:chatgpt-dark': 'Soft Dark',
  'builtin:native-light': 'Blue Light',
  'builtin:native-dark': 'Blue Dark',
  'builtin:atelier-light': 'Warm Light',
  'builtin:atelier-dark': 'Warm Dark',
};

const PRESET_NAMES: Readonly<Record<string, { name: string; hint: string }>> = {
  'builtin:factory-light': { name: 'Factory', hint: 'Pastel sidebar, white cards and a green accent' },
  'builtin:chatgpt-light': { name: 'Soft', hint: 'Neutral greys with a graphite accent' },
  'builtin:native-light': { name: 'Blue', hint: 'System font with a blue accent' },
};

export function builtinDisplayTitle(id: string): string | null {
  return BUILTIN_DISPLAY_TITLES[id] ?? BUILTIN_STYLES[id]?.title ?? null;
}

/** A title nobody chose: empty, or the placeholder a new style used to get. */
export function isPlaceholderTitle(title: string | null | undefined): boolean {
  const t = (title ?? '').trim().toLowerCase();
  return t === '' || t === 'new style' || t === 'untitled style';
}

/**
 * Labels for personal styles: the stored title, or "My style N" for one that
 * was never named. N follows the style's id, so a label does not move when
 * another style is edited. Nothing is written back.
 */
export function personalStyleLabels(styles: readonly { id: string; ref: string; title: string }[]): Map<string, string> {
  const labels = new Map<string, string>();
  const unnamed = styles.filter((s) => isPlaceholderTitle(s.title)).sort((a, b) => a.id.localeCompare(b.id));
  unnamed.forEach((s, i) => labels.set(s.ref, `My style ${i + 1}`));
  for (const s of styles) if (!labels.has(s.ref)) labels.set(s.ref, s.title.trim());
  return labels;
}

/** The next free "My style N" for a style created now. */
export function nextPersonalStyleTitle(styles: readonly { title: string }[]): string {
  const taken = new Set(styles.map((s) => s.title.trim().toLowerCase()));
  let n = styles.length + 1;
  while (taken.has(`my style ${n}`)) n += 1;
  return `My style ${n}`;
}

/** What to call any style: a built-in's plain name, a known label, the title, or a fallback. */
export function styleDisplayTitle(ref: string, title: string | null | undefined, labels?: ReadonlyMap<string, string>): string {
  if (parseStyleRef(ref)?.kind === 'builtin') return builtinDisplayTitle(ref) ?? ref;
  const known = labels?.get(ref);
  if (known) return known;
  return isPlaceholderTitle(title) ? 'My style' : title!.trim();
}

export interface StylePreset {
  id: string;
  name: string;
  hint: string;
  light: BuiltinStyle;
  dark: BuiltinStyle;
}

/** Every offered built-in light style with its dark sibling. */
export const STYLE_PRESETS: readonly StylePreset[] = OFFERED_BUILTIN_STYLES.filter(
  (b) => b.darkSibling !== b.id && !!BUILTIN_STYLES[b.darkSibling],
).map((light) => ({
  id: light.id,
  name: PRESET_NAMES[light.id]?.name ?? light.title.replace(/\s+light$/i, ''),
  hint: PRESET_NAMES[light.id]?.hint ?? '',
  light,
  dark: BUILTIN_STYLES[light.darkSibling]!,
}));

export function presetOf(ref: string): StylePreset | null {
  return STYLE_PRESETS.find((p) => p.light.id === ref || p.dark.id === ref) ?? null;
}

/** Built-ins that paint a dark page, for the "dark style" choice. */
export function builtinIsDark(id: string): boolean {
  return STYLE_PRESETS.some((p) => p.dark.id === id);
}

export type AppearanceMode = 'light' | 'dark' | 'system';

type PairState = Pick<StyleState, 'current' | 'dark' | 'followOs'>;

function entryIsDark(entry: StyleEntry): boolean {
  return resolveStyle(entry.doc, BUILTIN_STYLES, STYLE_REGISTRY).darkish;
}

export function isMatchingSystem(state: PairState): boolean {
  return state.followOs && !!state.dark;
}

export function appearanceModeOf(state: PairState): AppearanceMode {
  if (isMatchingSystem(state)) return 'system';
  return entryIsDark(state.current) ? 'dark' : 'light';
}

/**
 * The light style a viewer last used, on this device: Dark keeps no record of it, so without this
 * Light from Dark would always land on a built-in and lose the viewer's own light style.
 */
const LAST_LIGHT_KEY = 'tm8.style.lastLight';
export function rememberLightStyle(ref: StyleRef): void {
  try { globalThis.localStorage?.setItem(LAST_LIGHT_KEY, String(ref)); } catch { /* storage off: nothing to keep */ }
}
export function forgetLightStyle(): void {
  try { globalThis.localStorage?.removeItem(LAST_LIGHT_KEY); } catch { /* storage off */ }
}
export function rememberedLightStyle(): StyleRef | null {
  try { return (globalThis.localStorage?.getItem(LAST_LIGHT_KEY) as StyleRef | null) ?? null; } catch { return null; }
}

/** The style to paint for Light, keeping the viewer's preset or light custom style. */
export function lightHalfOf(state: PairState, known: (ref: StyleRef) => boolean = () => true): StyleRef {
  if (isMatchingSystem(state)) return state.current.ref;
  if (!entryIsDark(state.current)) return state.current.ref;
  // Back from Dark: the viewer's own light style if they had one, else the light half of the preset.
  const last = rememberedLightStyle();
  if (last && !presetOf(last) && known(last)) return last;
  return presetOf(state.current.ref)?.light.id ?? BUILTIN_STYLE_IDS.light;
}

/** The style to paint for Dark, keeping the viewer's preset or dark custom style. */
export function darkHalfOf(state: PairState): StyleRef {
  if (isMatchingSystem(state)) return state.dark!.ref;
  const preset = presetOf(state.current.ref);
  if (preset) return preset.dark.id;
  if (entryIsDark(state.current)) return state.current.ref;
  return state.dark && entryIsDark(state.dark) ? state.dark.ref : BUILTIN_STYLE_IDS.dark;
}

/** Light, Dark or Match system, from wherever the viewer is now. */
export function setAppearanceMode(mode: AppearanceMode, state: PairState, known?: (ref: StyleRef) => boolean): Promise<void> {
  if (!isMatchingSystem(state) && !entryIsDark(state.current)) {
    if (presetOf(state.current.ref)) forgetLightStyle(); else rememberLightStyle(state.current.ref);
  }
  const light = lightHalfOf(state, known);
  // A remembered light style may have been deleted since: then Light is the built-in one.
  const orBuiltin = (pick: (ref: StyleRef) => Promise<void>) => pick(light).catch(() => pick(BUILTIN_STYLE_IDS.light));
  if (mode === 'system') return orBuiltin(ref => chooseStylePair(ref, darkHalfOf(state)));
  return mode === 'dark' ? chooseStyle(darkHalfOf(state)) : orBuiltin(chooseStyle);
}

/** Use a preset in the current mode: one half, or both when matching the system. */
export function choosePreset(preset: StylePreset, state: PairState): Promise<void> {
  forgetLightStyle(); // a preset chosen on purpose is the viewer's light style from now on
  const mode = appearanceModeOf(state);
  if (mode === 'system') return chooseStylePair(preset.light.id, preset.dark.id);
  return chooseStyle(mode === 'dark' ? preset.dark.id : preset.light.id);
}

/** True when `preset` is what the viewer has chosen. */
export function presetInUse(preset: StylePreset, state: PairState): boolean {
  if (isMatchingSystem(state)) return state.current.ref === preset.light.id && state.dark!.ref === preset.dark.id;
  return state.current.ref === preset.light.id || state.current.ref === preset.dark.id;
}
