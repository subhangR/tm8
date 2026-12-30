/**
 * THE CONNECTORS OF THE PERSON'S OWN CLAUDE ACCOUNT, in the launch dialog.
 *
 * OFF, EVERY TIME, unless "Remember" was ticked for this teammate: an agent
 * with one of these switched on reads and writes the person's own mail and
 * files. The section says so, and says when a launch cannot have them at all
 * (another tool, another login), instead of drawing switches that do nothing.
 *
 * ONLY WHAT A SESSION CAN REALLY USE HAS A SWITCH. The node asks Claude Code
 * what a session would find; one that needs a new sign-in is listed by name
 * with the place to do that, never as a switch.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClaudeConnectorsView } from '@tm8/contract';

import { browserStorage } from '../data/browser-store';
import { formatAge } from './launch-age';
import type { ClaudeConnectorsAsk } from './launch-options';

export interface ConnectorPick { name: string; url: string }

const REMEMBER_KEY = 'tm8.launch.claudeConnectors.v1';
/** Where a person signs in to a connector again. */
const SIGN_IN_URL = 'https://claude.ai/customize/connectors';
const POLL_MS = 1200;

function readAll(): Record<string, ConnectorPick[]> {
  try {
    const all: unknown = JSON.parse(browserStorage()?.getItem(REMEMBER_KEY) ?? '{}');
    return all && typeof all === 'object' ? all as Record<string, ConnectorPick[]> : {};
  } catch {
    return {};
  }
}

export const rememberedConnectors = (teammateId: string | null): ConnectorPick[] | null => (teammateId ? readAll()[teammateId] ?? null : null);

/** `null` forgets them. */
export function rememberConnectors(teammateId: string, picks: readonly ConnectorPick[] | null): void {
  const all = readAll();
  if (picks) all[teammateId] = picks.map(({ name, url }) => ({ name, url })); else delete all[teammateId];
  try {
    browserStorage()?.setItem(REMEMBER_KEY, JSON.stringify(all));
  } catch {
    /* a refused store: they are simply off next time */
  }
}

export interface ClaudeConnectorsState {
  /** Why this launch has none; null when it can. */
  none: string | null;
  view: ClaudeConnectorsView | null;
  /** What is switched on and works: exactly what is sent. */
  on: readonly ConnectorPick[];
  /** Switched on before, and not usable now. */
  lost: readonly string[];
  /** Launch waits for this, or is refused by it. */
  block: string | null;
  remember: boolean;
  setRemember(next: boolean): void;
  toggle(pick: ConnectorPick): void;
  /** Read the list: when the group opens. */
  look(): void;
  again(): void;
}

const shortName = (name: string) => name.replace(/^claude\.ai /, '');

export function useClaudeConnectors({ read, teammateId, agentTool, model, source }: {
  read: ((ask: ClaudeConnectorsAsk) => Promise<ClaudeConnectorsView>) | undefined;
  teammateId: string | null;
  agentTool: string | null;
  model: string | null;
  source: 'member' | 'space' | 'node' | null;
}): ClaudeConnectorsState {
  const claude = agentTool === 'claude-code';
  const [picks, setPicks] = useState<readonly ConnectorPick[]>(() => rememberedConnectors(teammateId) ?? []);
  const [remember, setRemember] = useState(() => rememberedConnectors(teammateId) !== null);
  const [wanted, setWanted] = useState(false);
  const [view, setView] = useState<ClaudeConnectorsView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /* A server from before this read says it knows no such operation. */
  const [tooOld, setTooOld] = useState(false);

  /* Another teammate: what is remembered for that one, else nothing. */
  const seen = useRef(teammateId);
  useEffect(() => {
    if (seen.current === teammateId) return;
    seen.current = teammateId;
    const kept = rememberedConnectors(teammateId);
    setPicks(kept ?? []);
    setRemember(kept !== null);
  }, [teammateId]);

  const reader = useRef(read);
  reader.current = read;
  const need = claude && Boolean(read) && (wanted || picks.length > 0);
  const [asked, setAsked] = useState(0);
  const force = useRef(false);
  useEffect(() => {
    if (!need) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      const again = force.current;
      force.current = false;
      reader.current!({ model, source, again }).then((next) => {
        if (!live) return;
        setView(next);
        setFailed(null);
        if (next.checking) timer = setTimeout(ask, POLL_MS);
      }, (error: unknown) => {
        if (!live) return;
        const e = error as { code?: string; message?: string } | null;
        if (e?.code === 'not_found' || e?.code === 'not_implemented') setTooOld(true);
        else setFailed(String(e?.message ?? error));
      });
    };
    setView(null);
    ask();
    return () => { live = false; clearTimeout(timer); };
  }, [need, model, source, asked]);

  const none = !claude
    ? 'They work in Claude Code sessions only. This launch uses another tool, so it does not get them.'
    : !read || tooOld ? 'This server cannot list them yet. It needs the newer version of tm8.' : view?.unavailable ?? null;
  const known = view !== null && view.checkedAt !== null;
  const problem = failed ?? view?.problem ?? null;
  const usable = useMemo(() => new Set((view?.connectors ?? []).filter((c) => c.state === 'ready').map((c) => c.url)), [view]);
  const on = none ? [] : picks.filter((pick) => !known || usable.has(pick.url));
  const lost = none || !known ? [] : picks.filter((pick) => !usable.has(pick.url)).map((pick) => shortName(pick.name));
  const block = none || picks.length === 0 || known ? null
    : problem ? 'Your Claude connectors could not be checked. Check again, or switch them off.'
      : 'Checking your Claude connectors…';

  const toggle = useCallback((pick: ConnectorPick) => {
    setPicks((now) => (now.some((p) => p.url === pick.url) ? now.filter((p) => p.url !== pick.url) : [...now, { name: pick.name, url: pick.url }]));
  }, []);
  const look = useCallback(() => setWanted(true), []);
  const again = useCallback(() => { force.current = true; setWanted(true); setAsked((n) => n + 1); }, []);
  return { none, view: view && problem && !view.problem ? { ...view, problem } : view ?? (failed ? EMPTY(failed) : null), on, lost, block, remember, setRemember, toggle, look, again };
}

const EMPTY = (problem: string): ClaudeConnectorsView => ({ login: null, unavailable: null, connectors: [], checkedAt: null, checking: false, problem });

export function ClaudeConnectors({ state, teammateName, disabled }: { state: ClaudeConnectorsState; teammateName: string | null; disabled: boolean }) {
  const { none, view, on, lost } = state;
  const [showOther, setShowOther] = useState(false);
  if (none) return <p className="lcd-p" data-testid="claude-connectors-none">{none}</p>;
  const ready = view?.connectors.filter((c) => c.state === 'ready') ?? [];
  const other = view?.connectors.filter((c) => c.state !== 'ready') ?? [];
  const signIn = other.filter((c) => c.state === 'needs-sign-in').length;
  return (
    <div data-testid="claude-connectors">
      <p className="lcd-p">Off unless you switch them on. The agent then acts as you, with your own account.</p>
      {ready.map((c) => (
        <label key={c.url} className="lcd-r">
          <input type="checkbox" role="switch" className="lcd-switch" checked={on.some((p) => p.url === c.url)} disabled={disabled}
            data-testid={`claude-connector-${c.label}`} onChange={() => state.toggle(c)} />
          <span className="lcd-r__n">{c.label}</span>
          <span className="lcd-r__s">{c.tools === null ? '' : `${String(c.tools)} tool${c.tools === 1 ? '' : 's'}`}</span>
        </label>
      ))}
      {lost.length > 0 ? <p className="lcd-p lcd-p--warn" role="status" data-testid="claude-connectors-lost">{lost.join(', ')} cannot be used now, so this launch goes without {lost.length === 1 ? 'it' : 'them'}.</p> : null}
      {view === null || (view.checking && view.checkedAt === null)
        ? <p className="lcd-p" role="status" data-testid="claude-connectors-checking">Asking Claude Code which ones a session can use. This takes about ten seconds.</p> : null}
      {view?.problem ? <p className="lcd-p lcd-p--warn" role="alert">{view.problem}</p> : null}
      {view?.checkedAt && view.connectors.length === 0 ? <p className="lcd-p">This Claude account has no connectors. <a href={SIGN_IN_URL} target="_blank" rel="noreferrer">Add one at claude.ai</a></p> : null}
      {other.length > 0 ? (
        <div className="lcd-other">
          <button type="button" className="lcd-link" aria-expanded={showOther} data-testid="claude-connectors-other" onClick={() => setShowOther((v) => !v)}>
            {signIn === other.length ? `${String(signIn)} need${signIn === 1 ? 's' : ''} a new sign-in` : `${String(other.length)} cannot be used now`}
          </button>
          {showOther ? (
            <>
              <ul>{other.map((c) => <li key={c.url}><span>{c.label}</span><span className="lcd-r__s">{c.state === 'needs-sign-in' ? 'Sign in again' : c.state === 'failed' ? 'Does not work' : 'No answer'}</span></li>)}</ul>
              <p className="lcd-p"><a href={SIGN_IN_URL} target="_blank" rel="noreferrer">Sign in at claude.ai</a>, then check again.</p>
            </>
          ) : null}
        </div>
      ) : null}
      {view?.checkedAt || view?.problem ? (
        <p className="lcd-p">
          {view.checkedAt ? <span data-testid="claude-connectors-age">Checked {formatAge(view.checkedAt)}. </span> : null}
          {view.checking ? 'Checking again…' : <button type="button" className="lcd-link" data-testid="claude-connectors-again" onClick={state.again}>Check again</button>}
        </p>
      ) : null}
      {ready.length > 0 ? (
        <label className="lcd-r lcd-r--small">
          <input type="checkbox" checked={state.remember} disabled={disabled} data-testid="claude-connectors-remember" onChange={(event) => state.setRemember(event.target.checked)} />
          <span className="lcd-r__n">Remember these for {teammateName ?? 'this teammate'}</span>
        </label>
      ) : null}
    </div>
  );
}
