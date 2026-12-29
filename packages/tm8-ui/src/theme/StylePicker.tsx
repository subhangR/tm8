/**
 * THE APPEARANCE CONTROLS in the account menu and the phone sheet.
 *
 * WHAT A VIEWER SEES. Three things, in this order:
 *
 *   1. Light, Dark or Match system.
 *   2. Colour presets as swatches: each built-in pair under a plain name.
 *      A preset follows the mode above, so "Blue" is Blue Light, Blue Dark, or
 *      both when matching the system.
 *   3. "Customize…", which opens the style library (`StyleLibrary`): personal
 *      and space styles, create, edit, import, export and reset.
 *
 * The long list used to sit inline here. It moved behind one button because
 * most visits to this menu are for something else.
 *
 * MATCH SYSTEM always holds one light and one dark style. The old control let
 * a light style be chosen for the dark half and described it in one sentence
 * nobody could parse; the pair is now two named slots.
 *
 * This file also keeps the list reads and the hover preview the library uses.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  parseStyleRef,
  styleDocForBuiltin,
  type ActorSummary,
  type PersonalStyleSummary,
  type StyleDoc,
  type StyleListRow,
  type StyleRef,
} from '@tm8/contract';

import type { Seam } from '../data/seam';
import { applyDraft, getStyleState, hasDraft, subscribeStyle } from './style-store';
import { stylePrefsWritable, subscribeStyleCatalog } from './style-sync';
import { openStyleLibrary } from './style-library-store';
import {
  STYLE_PRESETS,
  appearanceModeOf,
  choosePreset,
  isMatchingSystem,
  presetInUse,
  setAppearanceMode,
  styleDisplayTitle,
  type AppearanceMode,
  type StylePreset,
} from './style-presets';
import './style-picker.css';

export type StylePickerSeam = Partial<
  Pick<Seam, 'style' | 'styles' | 'personalStyles' | 'pullStyle' | 'createPersonalStyle'>
>;

export interface StylePickerProps {
  seam: StylePickerSeam | null;
  spaceId: string | null;
  /** The space's members. The library names who pushed a version; kept so hosts pass one shape. */
  members?: readonly ActorSummary[];
  /** `menu`: inside the desktop account popover; `sheet`: the phone sheet. */
  variant?: 'menu' | 'sheet';
}

export interface StyleLists {
  mine: PersonalStyleSummary[];
  space: StyleListRow[];
}

const EMPTY_LISTS: StyleLists = { mine: [], space: [] };

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useStyleState() {
  return useSyncExternalStore(subscribeStyle, getStyleState, getStyleState);
}

/** Re-read the lists while open, at most once a second, when a style event lands. */
export function useCatalogLists(seam: StylePickerSeam | null, spaceId: string | null, open: boolean) {
  const [lists, setLists] = useState<StyleLists>(EMPTY_LISTS);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!open) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = subscribeStyleCatalog(() => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setTick((n) => n + 1);
      }, 1000);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !seam) return undefined;
    let alive = true;
    const mine = seam.personalStyles ? seam.personalStyles().then((r) => r.items) : Promise.resolve([]);
    const space = seam.styles && spaceId ? seam.styles(spaceId).then((r) => r.items) : Promise.resolve([]);
    Promise.all([mine, space]).then(
      ([m, s]) => {
        if (!alive) return;
        setLists({ mine: m, space: s.filter((row) => row.origin === 'space') });
        setError(null);
      },
      (e: unknown) => alive && setError(messageOf(e)),
    );
    return () => {
      alive = false;
    };
  }, [seam, spaceId, open, tick]);

  return { lists, error, reload: () => setTick((n) => n + 1) };
}

/** §9.1: how long the pointer must rest on a row before it previews. */
export const HOVER_PREVIEW_MS = 400;

export interface HoverPreview {
  /** Pointer handlers for a row previewing `ref`; `allowCss` = its css may run for this viewer. */
  bind: (ref: StyleRef, allowCss: boolean) => {
    onPointerEnter: (e: ReactPointerEvent) => void;
    onPointerMove: (e: ReactPointerEvent) => void;
    onPointerLeave: () => void;
  };
  /** Drop any pending or painted preview. */
  revert: () => void;
}

/**
 * Hover preview (§9.1): 400 ms after the pointer settles on a row, paint that
 * row's style through `applyDraft`; leave reverts. Each pointer move before
 * the preview lands restarts the wait, so sweeping across the list previews
 * nothing. A preview never replaces an editor's draft.
 */
export function useHoverPreview(seam: StylePickerSeam | null, active: boolean): HoverPreview {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hovering = useRef<StyleRef | null>(null);
  const painted = useRef(false);
  const docs = useRef(new Map<string, StyleDoc>());

  const clearTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const revert = useCallback(() => {
    clearTimer();
    hovering.current = null;
    if (painted.current) {
      painted.current = false;
      applyDraft(null);
    }
  }, []);

  useEffect(() => {
    if (!active) revert();
    return revert;
  }, [active, revert]);

  const docFor = async (ref: StyleRef): Promise<StyleDoc | null> => {
    const parsed = parseStyleRef(ref);
    if (!parsed) return null;
    if (parsed.kind === 'builtin') return styleDocForBuiltin(ref as `builtin:${string}`);
    const cached = docs.current.get(ref);
    if (cached) return cached;
    if (!seam?.style) return null;
    const got = await seam.style(ref);
    docs.current.set(ref, got.doc);
    return got.doc;
  };

  const arm = (ref: StyleRef, allowCss: boolean) => {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      void docFor(ref).then(
        (doc) => {
          if (!doc || hovering.current !== ref) return;
          /* An editor is previewing its draft: never paint over it. */
          if (hasDraft() && !painted.current) return;
          painted.current = true;
          applyDraft(allowCss ? doc : { ...doc, css: null });
        },
        () => {},
      );
    }, HOVER_PREVIEW_MS);
  };

  return {
    bind: (ref, allowCss) => ({
      onPointerEnter: (e) => {
        if (e.pointerType !== 'mouse' || !active) return;
        hovering.current = ref;
        arm(ref, allowCss);
      },
      onPointerMove: (e) => {
        if (e.pointerType !== 'mouse' || !active || painted.current || hovering.current !== ref) return;
        arm(ref, allowCss);
      },
      onPointerLeave: () => {
        if (hovering.current === ref) revert();
      },
    }),
    revert,
  };
}

const MODES: readonly { id: AppearanceMode; label: string; title: string }[] = [
  { id: 'light', label: 'Light', title: 'Always light' },
  { id: 'dark', label: 'Dark', title: 'Always dark' },
  { id: 'system', label: 'Match system', title: 'Light or dark, following this device' },
];

/** A preset drawn from its own colours: light page on the left, dark on the right. */
function Swatch({ preset }: { preset: StylePreset }) {
  const half = (tokens: Record<string, string>) => ({
    background: tokens['--pn-paper'],
    borderColor: tokens['--pn-line'],
  });
  return (
    <span className="stylepick__swatch" aria-hidden>
      {[preset.light.tokens, preset.dark.tokens].map((tokens, i) => (
        <span key={i} className="stylepick__swatch-half" style={half(tokens as Record<string, string>)}>
          <span className="stylepick__swatch-dot" style={{ background: tokens['--pn-brand'] }} />
          <span className="stylepick__swatch-line" style={{ background: tokens['--pn-ink'] }} />
        </span>
      ))}
    </span>
  );
}

export function StylePicker({ variant = 'menu' }: StylePickerProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const style = useStyleState();

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const mode = appearanceModeOf(style);
  const system = isMatchingSystem(style);
  const usingPreset = STYLE_PRESETS.some((p) => presetInUse(p, style));
  const currentTitle = styleDisplayTitle(style.current.ref, style.current.title);
  const darkTitle = style.dark ? styleDisplayTitle(style.dark.ref, style.dark.title) : null;

  return (
    <div className={`stylepick stylepick--${variant}`} data-testid="style-picker">
      <div className="stylepick__modes" role="group" aria-label="Theme">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className="stylepick__mode"
            aria-pressed={mode === m.id}
            disabled={busy}
            title={m.title}
            onClick={() => {
              if (mode !== m.id) void run(() => setAppearanceMode(m.id, style));
            }}
            data-testid={`style-mode-${m.id}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="stylepick__presets" role="radiogroup" aria-label="Colours">
        {STYLE_PRESETS.map((p) => {
          const on = presetInUse(p, style);
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              className="stylepick__preset"
              aria-checked={on}
              disabled={busy}
              title={p.hint || undefined}
              onClick={() => {
                if (!on) void run(() => choosePreset(p, style));
              }}
              data-testid={`style-preset-${p.id}`}
            >
              <Swatch preset={p} />
              <span className="stylepick__preset-name">{p.name}</span>
            </button>
          );
        })}
        {usingPreset ? null : (
          /* A custom style is in use: it gets a seat so the row never shows
             nothing selected. It draws with the painted style's own tokens. */
          <button
            type="button"
            role="radio"
            className="stylepick__preset"
            aria-checked
            title="Open your styles"
            onClick={() => openStyleLibrary()}
            data-testid="style-preset-custom"
          >
            <span className="stylepick__swatch stylepick__swatch--live" aria-hidden>
              <span className="stylepick__swatch-half">
                <span className="stylepick__swatch-dot" />
                <span className="stylepick__swatch-line" />
              </span>
            </span>
            <span className="stylepick__preset-name">{system ? 'Custom' : currentTitle}</span>
          </button>
        )}
      </div>

      {/* A set is a light and a dark one by itself. Only two styles that a person put together are told apart by name. */}
      {system && !usingPreset ? (
        <p className="stylepick__note" data-testid="style-pair-note">
          Light: {currentTitle}. Dark: {darkTitle}.
        </p>
      ) : null}
      {error ? (
        <p className="stylepick__error" role="alert">
          {error}
        </p>
      ) : null}
      {!stylePrefsWritable() ? <p className="stylepick__note">Saved on this device only.</p> : null}

      <button
        type="button"
        className="stylepick__customize"
        onClick={() => openStyleLibrary()}
        data-testid="style-customize"
      >
        Customize…
      </button>
    </div>
  );
}
