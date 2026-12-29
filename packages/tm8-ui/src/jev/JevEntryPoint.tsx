import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { LAUNCH_SUGGEST_GROUPS } from '@tm8/contract';

import { Button, VectorIcon } from '../kit';
import { openJevKeySettings } from './credentials-link';
import { formatUsd } from './format';
import { JevPanel, type JevPanelSource } from './JevPanel';
import { JEV_ADD_KEY_COPY, JEV_ENTITY_GROUPS, JEV_UNAVAILABLE_COPY } from './useJevSuggestions';

/** How many rows Jev pre-ticked or picked, across every group that answered. */
export function suggestedCount(jev: JevPanelSource): number {
  let n = 0;
  if (jev.groups.model.status === 'ok') n += 1;
  const teammates = jev.groups.teammates;
  if (teammates.status === 'ok' && !teammates.value.noFit && teammates.value.items.some((item) => item.suggested)) n += 1;
  for (const group of JEV_ENTITY_GROUPS) n += jev.entity[group].rows.filter((row) => row.suggested).length;
  return n;
}

/**
 * How many changes Apply has made that the launch STILL carries: one per model
 * or teammate (not once the person's own pick replaced it), one per id added
 * or default removed.
 */
export function appliedCount(jev: JevPanelSource): number {
  let n = (jev.applied.model && !jev.replaced.model ? 1 : 0) + (jev.applied.teammate && !jev.replaced.teammate ? 1 : 0);
  for (const group of JEV_ENTITY_GROUPS) {
    const { carried } = jev.entity[group];
    n += carried.added.length + carried.removed.length;
  }
  return n;
}

function failedCount(jev: JevPanelSource): number {
  return LAUNCH_SUGGEST_GROUPS.filter((group) => {
    const state = jev.groups[group];
    return state.status === 'failed' && state.reason !== 'no_key';
  }).length;
}

/** The button's tooltip: what Jev looks at, and that it changes nothing by itself. */
export const ENTRY_TITLE =
  'What Jev suggests here: the model, the teammate, memories, skills and references. Nothing changes until you apply it.';

/** The button's words for the run's state: `Jev: 12 suggestions, 3 applied`. It counts CHANGES as applied, not rows. */
export function entryBadge(jev: JevPanelSource): string {
  if (jev.state === 'idle') return 'Ask Jev';
  if (jev.state === 'asking') return 'Asking Jev';
  if (jev.state === 'unavailable') return 'Jev has no key';
  const failed = failedCount(jev);
  const touched = LAUNCH_SUGGEST_GROUPS.filter((group) => jev.groups[group].status !== 'idle').length;
  if (failed > 0 && failed === touched) return 'Jev did not answer';
  const suggested = suggestedCount(jev);
  const changes = appliedCount(jev);
  const parts = [suggested === 0 ? 'no suggestions' : suggested === 1 ? '1 suggestion' : `${String(suggested)} suggestions`];
  if (changes > 0) parts.push(`${String(changes)} applied`);
  if (failed > 0) parts.push(`${String(failed)} without an answer`);
  if (jev.state === 'stale') parts.push('out of date');
  return `Jev: ${parts.join(', ')}`;
}

/**
 * THE ONE JEV ENTRY POINT on a launch config (Subhang's I9b note): a small
 * button, collapsed by default, whose badge says how much Jev suggested and how
 * much of it is applied, plus what asking cost. The first press asks Jev and
 * opens the panel; after that the button only opens and closes it.
 *
 * A disclosure, not a dialog: the panel opens IN PLACE below the button, so the
 * launch config stays reachable. Opening moves focus to the panel's heading;
 * Escape or Close puts it back on the button.
 */
export function JevEntryPoint({ jev, modelLabel, open: controlledOpen, onOpenChange, defaultOpen = false, floating = false, title, panelNote, panelExtra }: {
  /** `useJevSuggestions(...)` with the surface's `host`: every Apply goes through it, so the ledger knows. */
  jev: JevPanelSource;
  /** The catalog's words for Jev's model (`modelLabel(suggestion, catalog)`). */
  modelLabel: string;
  /** Controlled open state; omit to let the entry point own it. */
  open?: boolean;
  onOpenChange?(open: boolean): void;
  defaultOpen?: boolean;
  /** Chat floats above its composer. Launch sheets keep their inline panel. */
  floating?: boolean;
  /** The button's tooltip when Jev can be asked. Default `ENTRY_TITLE`. */
  title?: string;
  /** Pass-through to `JevPanel`'s `note` and `extra`. */
  panelNote?: string;
  panelExtra?: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const open = controlledOpen ?? ownOpen;
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /* Focus moves only on a person's open, never on the first render of an
     already-open panel — a surface mounting must not steal focus. */
  const focusOnOpen = useRef(false);

  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };

  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const trigger = buttonRef.current;
    if (!open || !floating || !panel || !trigger) return;
    // The top layer avoids clipping by the composer's scroll and stacking contexts.
    panel.showPopover?.();
    const viewport = window.visualViewport;
    const pane = trigger.closest('.tch-conversation');
    const composer = trigger.closest('.tch-composer-wrap');
    const place = () => {
      const anchor = trigger.getBoundingClientRect();
      const bounds = pane?.getBoundingClientRect();
      // Client rects are already scaled by the desktop shell's CSS zoom.
      const zoom = (trigger as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
        ?? (trigger.offsetWidth ? anchor.width / trigger.offsetWidth : 1);
      const px = (value: number) => value / zoom + 'px';
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? window.innerWidth);
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const start = Math.max(left, bounds?.left ?? left) + 10;
      const end = Math.min(right, bounds?.right ?? right) - 10;
      const ceiling = Math.max(top, bounds?.top ?? top) + 10;
      // In a short split pane the composer can extend below its flex parent.
      const floor = Math.min(bottom, Math.max(anchor.bottom, bounds?.bottom ?? bottom)) - 10;
      const width = Math.min(440, Math.max(0, end - start));
      const above = anchor.top - ceiling - 8;
      const below = floor - anchor.bottom - 8;
      const available = floor - ceiling;
      const room = Math.max(above, below);
      const height = Math.min(396, Math.max(210, (bottom - top) * .48));
      // Keep the trigger accessible whenever there is room on either side.
      const sheet = room < 180;
      panel.style.width = px(width);
      panel.style.left = px(Math.max(start, Math.min(anchor.right - width, end - width)));
      const maxHeight = Math.max(0, Math.min(available, sheet ? 320 : Math.min(room, height)));
      panel.style.setProperty('--jev-height', px(maxHeight));
      panel.dataset.short = String(maxHeight < 195);
      panel.style.top = px(sheet ? ceiling : above >= below
        ? Math.min(anchor.top - 8, floor) : Math.max(anchor.bottom + 8, ceiling));
      panel.style.transform = !sheet && above >= below ? 'translateY(-100%)' : 'none';
    };
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    for (const node of [trigger, pane, composer]) if (node) observer?.observe(node);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !trigger.contains(event.target)) {
        if (controlledOpen === undefined) setOwnOpen(false);
        onOpenChange?.(false);
      }
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    return () => {
      observer?.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      if (panel.isConnected) panel.hidePopover?.();
    };
  }, [open, floating, controlledOpen, onOpenChange]);

  useEffect(() => {
    if (open && focusOnOpen.current) {
      focusOnOpen.current = false;
      headingRef.current?.focus({ preventScroll: floating });
    }
  }, [open, floating]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const refused = jev.askRefusal !== null;
  const asking = jev.state === 'asking';
  const cost = jev.run && jev.run.calls > 0 ? formatUsd(jev.run.usd) : null;

  return (
    <div className="jev-entry" data-testid="jev-entry" data-state={jev.state}>
      <div className="jev-entry__bar">
        <button
          ref={buttonRef}
          type="button"
          className="jev-entry__button"
          data-testid="jev-entry-button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-disabled={refused ? true : undefined}
          aria-busy={asking || undefined}
          title={jev.askRefusal ?? (jev.state === 'unavailable' ? JEV_UNAVAILABLE_COPY : title ?? ENTRY_TITLE)}
          onClick={(event) => {
            event.stopPropagation();
            if (refused) return;
            if (jev.state === 'idle') jev.ask();
            focusOnOpen.current = !open;
            setOpen(!open);
          }}
        >
          <span className="jev-entry__badge" data-testid="jev-entry-badge">{entryBadge(jev)}</span>
          {asking ? <span className="jev-spin" aria-hidden="true" /> : null}
          {cost ? <span className="jev-cost" data-testid="jev-entry-cost">{cost}</span> : null}
          <VectorIcon paths={[open ? 'M4.5 9.5L8 6l3.5 3.5' : 'M4.5 6.5L8 10l3.5-3.5']} size={14} className="jev-entry__chevron" />
        </button>
        {jev.state === 'unavailable' ? (
          <Button
            look="quiet"
            data-testid="jev-add-key"
            title={JEV_ADD_KEY_COPY}
            onClick={(event) => { event.stopPropagation(); openJevKeySettings(); }}
          >
            Add a key
          </Button>
        ) : null}
      </div>
      {open ? (
        <div
          className="jev-entry__pop"
          ref={panelRef}
          popover={floating ? 'manual' : undefined}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <JevPanel
            ref={headingRef}
            compact={floating}
            id={panelId}
            jev={jev}
            modelLabel={modelLabel}
            onClose={close}
            {...(panelNote !== undefined ? { note: panelNote } : {})}
            extra={panelExtra}
          />
        </div>
      ) : null}
    </div>
  );
}
