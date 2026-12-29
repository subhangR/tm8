/**
 * SpaceSwitcher — the identity block at the head of the menu rail: the ONE
 * server ⋄ space control (single-home ruling, 2026-08-14).
 *
 * WHAT IT REPLACED, and why. Server identity used to be drawn twice — monogram
 * rows inside the rail AND a read-only dot+label in the tab bar — with a caret
 * on the rail rows that toggled nothing, while spaces lived in a third place
 * (the tab bar's tablist). But a (server, space) pair is not three facts; it is
 * ONE fact: the context you are standing in. Servers are strictly
 * one-at-a-time (App remounts the whole workspace on switch) and spaces are
 * per-server, so the honest chrome is a single block naming the pair, with a
 * popover for changing either.
 *
 * THE POPOVER IS HONEST ABOUT WHAT IT CANNOT LIST. Spaces are readable only
 * from the ACTIVE server — there is no cross-server aggregation anywhere in
 * this app — so inactive servers render as switch rows, not as expandable
 * space lists. Claiming to list a remote server's spaces would require reads
 * this client deliberately does not do.
 *
 * A SERVER IS NAMED ONLY WHERE IT TELLS SOMETHING (28 December 2026):
 * where there are several, or where the one there is cannot be reached. Most
 * people have one, and it answers: their menu is their spaces.
 *
 * Both add-affordances keep the D28 posture: focusable,
 * `aria-disabled`-with-reason when the host has no port, never hidden.
 */
import { useEffect, useRef, useState } from 'react';
import type { SpaceId, SpaceSummary } from '@tm8/contract';
import { KIND_ART } from '../domain';
import { VectorIcon } from '../kit/VectorIcon';
import type { ServerRailItem } from './MenuRail';

export interface SpaceSwitcherProps {
  servers: readonly ServerRailItem[];
  activeServerId: string;
  /** The ACTIVE server's spaces — the only ones this client can read. */
  spaces: readonly SpaceSummary[];
  activeSpaceId: SpaceId | null;
  /** Mirrors the rail's discrete width: collapsed renders the monogram only. */
  collapsed: boolean;
  /**
   * Opt-in single-line trigger (Workspace left header, design log R4): the
   * space name and a chevron, the server line moved to the tooltip; collapsed
   * draws the space initial. Default false keeps the card trigger.
   */
  quiet?: boolean;
  onSelectServer(id: string): void;
  onSelectSpace(id: SpaceId): void;
  onAddServer?(): void;
  onAddSpace?(): void;
  addSpaceReason?: string;
  addServerReason?: string;
}

export const SWITCHER_ADD_SPACE_REASON = 'A space cannot be created from this page';
export const SWITCHER_ADD_SERVER_REASON = 'A server cannot be added from this page';

const PLUS_ART = ['M8 3.25v9.5', 'M3.25 8h9.5'];
const CHECK_ART = ['M3.5 8.5l3 3l6-7'];

const monogramOf = (server: ServerRailItem | undefined): string =>
  !server || server.local ? '◈' : server.label.trim().charAt(0).toUpperCase() || '·';

/** What a person calls the server: its label, and for the one this page came from, the address in their browser. */
const nameOf = (server: ServerRailItem): string =>
  server.local ? globalThis.location?.host || server.label : server.label;

export function SpaceSwitcher(props: SpaceSwitcherProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const active = props.servers.find((server) => server.id === props.activeServerId);
  const activeSpace = props.spaces.find((space) => space.id === props.activeSpaceId);

  /* Click-outside + Escape both close. Window-level, mounted only while open,
     so a closed switcher costs no listener. */
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const label = active
    ? `${active.label}${activeSpace ? ` · ${activeSpace.name}` : ''}`
    : activeSpace?.name ?? 'no space';
  /* The quiet line: the space, and the server where there are several. Before a space is known, the server alone. */
  const several = props.servers.length > 1;
  const quietName = activeSpace?.name ?? (active ? nameOf(active) : 'tm8');
  const quietLabel = activeSpace
    ? `Space: ${activeSpace.name}${several && active ? `, on ${nameOf(active)}` : ''}`
    : `Server: ${quietName}`;
  const act = (run: () => void) => () => {
    setOpen(false);
    run();
  };

  return (
    <div className="shell-switcher" ref={rootRef} data-testid="space-switcher">
      {props.quiet ? (
        <button
          type="button"
          className="shell-switcher__trigger shell-switcher__trigger--quiet"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={quietLabel}
          title={quietLabel}
          onClick={() => setOpen((value) => !value)}
        >
          {props.collapsed ? (
            <span className="shell-switcher__monogram" aria-hidden="true">
              {quietName.charAt(0).toUpperCase()}
            </span>
          ) : (
            <>
              <span className="shell-switcher__space">{quietName}</span>
              <span className="shell-switcher__caret" aria-hidden="true">▾</span>
            </>
          )}
        </button>
      ) : (
        <button
          type="button"
          className="shell-switcher__trigger"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Server and space: ${label}`}
          title={props.collapsed ? label : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="shell-switcher__monogram" aria-hidden="true">{monogramOf(active)}</span>
          {!props.collapsed ? (
            <span className="shell-switcher__names">
              <span className="shell-switcher__space">{activeSpace?.name ?? 'no space'}</span>
              <span className="shell-switcher__server-line">
                <span
                  className={`shell-rail__server-status shell-rail__server-status--${active?.reachability ?? 'checking'}`}
                  aria-hidden="true"
                />
                {active?.label ?? 'server'}
              </span>
            </span>
          ) : null}
          {!props.collapsed ? <span className="shell-switcher__caret" aria-hidden="true">{open ? '▾' : '▸'}</span> : null}
        </button>
      )}

      {open ? (
        <div className="shell-switcher__pop shell-spaces" role="dialog" aria-label="Spaces and servers">
          {props.servers.map((server) => {
            const silent = server.reachability === 'offline' ? <span className="shell-spaces__state">Can’t be reached</span> : null;
            if (server.id !== props.activeServerId) {
              /* Its spaces are not read from here, so the row is the way to it and lists none. */
              return (
                <button key={server.id} type="button" className="shell-spaces__row" onClick={act(() => props.onSelectServer(server.id))}>
                  <VectorIcon paths={KIND_ART.server} size={16} />
                  <span className="shell-spaces__name">{`Go to ${nameOf(server)}`}</span>
                  {silent}
                </button>
              );
            }
            return (
              <div key={server.id} role="group" aria-label={nameOf(server)}>
                {several || silent ? <p className="shell-spaces__server"><span className="shell-spaces__name">{nameOf(server)}</span>{silent}</p> : null}
                {props.spaces.map((space) => {
                  const current = space.id === props.activeSpaceId;
                  return (
                    <button
                      key={space.id}
                      type="button"
                      className="shell-spaces__row"
                      aria-current={current ? 'true' : undefined}
                      onClick={act(() => {
                        if (!current) props.onSelectSpace(space.id);
                      })}
                    >
                      <span className="shell-spaces__check">{current ? <VectorIcon paths={CHECK_ART} size={16} /> : null}</span>
                      <span className="shell-spaces__name">{space.name}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
          <hr className="shell-spaces__rule" />
          <AddRow word="New space" reason={props.addSpaceReason ?? SWITCHER_ADD_SPACE_REASON} run={props.onAddSpace ? act(() => props.onAddSpace?.()) : null} />
          <AddRow word="Add a server" reason={props.addServerReason ?? SWITCHER_ADD_SERVER_REASON} run={props.onAddServer ? act(() => props.onAddServer?.()) : null} />
        </div>
      ) : null}
    </div>
  );
}

function AddRow({ word, reason, run }: { word: string; reason: string; run: (() => void) | null }) {
  return (
    <button
      type="button"
      className="shell-spaces__row"
      aria-disabled={run ? undefined : 'true'}
      title={run ? undefined : reason}
      onClick={() => run?.()}
    >
      <VectorIcon paths={PLUS_ART} size={16} strokeWidth={1.6} />
      <span className="shell-spaces__name">{word}</span>
    </button>
  );
}
