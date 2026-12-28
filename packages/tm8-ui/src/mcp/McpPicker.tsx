/**
 * THE CONNECTORS OF A START — one read, one gate, one number, and the list.
 *
 * Inputs: the scope (`targetId`, `teamMemberId`), the selection the host holds
 * (`undefined` = the Space's defaults, `[]` = none, a list = exactly these) and
 * `onChange`. Outputs, reported from layout effects so a host never paints a
 * stale answer:
 *  - `onReady(ready, problem)` — the gate (`selection-gate.ts`): false only for
 *    an explicit pick `bind` would refuse, with the sentence that names it,
 *    or an explicit non-empty pick still waiting on this mount's first read
 *    ("Checking connectors…"). An untouched or empty selection never waits,
 *    and a failed read ends the wait. A host shows
 *    `problem` as its refusal (`usePickerGate` keeps both for it).
 *  - `onCount(count)` — how many connectors the agent gets: switched on and
 *    ready, counted as the chat counts them. `null` until that is known.
 *
 * It draws the list and nothing around it: the host's own row carries the name,
 * and what that row opens is the list. Where there is no list, a line says why.
 *
 * `headless` reports and draws nothing. The chat mounts it so, for its gate. A
 * start whose row is shut needs it too: a list that is folded away is not
 * mounted, so it can report neither.
 */
import { useCallback, useLayoutEffect, useState } from 'react';
import { WORDS } from '../domain/words';
import { Button } from '../kit';
import { ConnectorToggleList } from './ConnectorToggleList';
import { useMcpCatalog } from './context';
import { connectorRows, readyCount } from './row-model';
import { OPEN_GATE, selectionGate, type SelectionGate } from './selection-gate';
import type { McpSelection } from './port';
import './mcp.css';

/**
 * The gate's WAIT sentence: an explicit pick held until this mount's own read.
 * A host holds its start on it, as the reason of the button and not as a refusal.
 */
export const CHECKING_CONNECTORS = 'Checking connectors…';
const CHECKING: SelectionGate = { blocked: true, problem: CHECKING_CONNECTORS };

/**
 * A host's state for the picker's verdict: the gate, and a STABLE `onReady`
 * that stores it. Stable because the picker reports from a layout effect keyed
 * on `onReady`, so a fresh arrow per render would report, set state and render
 * again forever.
 */
export function usePickerGate(): [SelectionGate, (ready: boolean, problem: string | null) => void] {
  const [gate, setGate] = useState<SelectionGate>(OPEN_GATE);
  const onReady = useCallback((ready: boolean, problem: string | null) => {
    setGate(current => (current.blocked === !ready && current.problem === problem
      ? current
      : ready ? OPEN_GATE : { blocked: true, problem }));
  }, []);
  return [gate, onReady];
}

/** Whose connectors they are, and what was picked of them. */
export interface ConnectorPick {
  targetId?: string | undefined;
  teamMemberId?: string | undefined;
  value: McpSelection[] | undefined;
  onChange(value: McpSelection[] | undefined): void;
}

/**
 * G15: IT NEVER SENDS A TRIMMED DEFAULT LIST. It used to notice that some
 * default had no connected account and call `onChange(usableDefaults(catalog))`
 * from a layout effect — which turned "the user chose nothing" into an explicit
 * selection, computed from whatever the browser could see. §5.3's rule is the
 * opposite: the field is sent ONLY when the user changed something, so defaults
 * resolve server-side at launch, under the provenance root's own claims, with
 * §3's account order and a `skipped: not connected` report for the ones it
 * cannot open. The browser's view of "usable" was never the authority, and
 * sending it meant a connector connected between the page load and the launch
 * was silently left off.
 *
 * The gate is open before the catalog arrives for an unedited picker for the
 * same reason: it resolves server-side, so no host waits on this read to
 * launch. An edited one (a chat thread's stored picks, say) waits for it.
 */
export function McpPicker({ targetId, teamMemberId, value, onChange, onReady, onCount, disabled = false, headless = false }: ConnectorPick & {
  /** `problem` is the gate's sentence when `ready` is false, null otherwise. */
  onReady?(ready: boolean, problem: string | null): void;
  /** How many the agent gets, for the end of the host's row: "None on", "2 on". */
  onCount?(count: number | null): void;
  disabled?: boolean;
  /** Report, and draw nothing: the list is drawn elsewhere, or is folded away. */
  headless?: boolean;
}) {
  // The drawn one starts with what this scope showed last, so a list that is opened again is there at once.
  const { phase, catalog, port, refresh, seeded } = useMcpCatalog(targetId, teamMemberId, { lastKnown: !headless });
  // An EXPLICIT pick is judged only against this mount's own read — never
  // against nothing, never against the last-known photograph: until that read
  // answers it waits with a named reason, so a first-frame press (or a chat
  // thread's stored dead pick) cannot pass here and meet the server's raw
  // refusal. An untouched or empty selection is the server's to resolve and
  // never waits; a failed read ends the wait.
  const waiting = (value?.length ?? 0) > 0 && (phase === 'loading' || (seeded && phase === 'revalidating'));
  // `[]` is never judged: bind cannot refuse "no connectors".
  const gate = waiting ? CHECKING : !catalog ? OPEN_GATE : selectionGate(catalog, value);
  const count = catalog?.canAttach ? readyCount(connectorRows(catalog, value ?? catalog.defaults, value !== undefined)) : null;
  useLayoutEffect(() => { onReady?.(!gate.blocked, gate.problem); }, [gate.blocked, gate.problem, onReady]);
  useLayoutEffect(() => { onCount?.(count); }, [count, onCount]);
  if (!port || headless) return null;

  const unread = phase === 'failed' ? (
    <div className="mcp-toggles" role="alert" data-testid="mcp-picker-error">
      <p className="mcp-toggles__note">
        {catalog ? 'This list could not be read again and may be out of date.'
          : `The connectors could not be read. You can still start.${value === undefined ? ' The agent then gets the ones this space usually gives.' : ''}`}
      </p>
      <Button onClick={refresh}>{WORDS.tryAgain}</Button>
    </div>
  ) : null;
  if (!catalog) return unread ?? <Line testId="mcp-picker-loading" words="Reading the connectors" />;
  if (!catalog.canAttach) {
    return <Line testId="mcp-picker-closed" words={targetId || teamMemberId ? 'You cannot choose connectors here.'
      : 'The connectors depend on who does it. Choose a teammate, and they are listed here.'} />;
  }
  return <>
    {unread}
    <ConnectorToggleList
      catalog={catalog}
      value={value}
      onChange={onChange}
      disabled={disabled}
      testId="mcp-picker-toggles"
      problem={waiting ? null : gate.problem}
    />
  </>;
}

function Line({ words, testId }: { words: string; testId: string }) {
  return <div className="mcp-toggles" role="status" data-testid={testId}><p className="mcp-toggles__note">{words}</p></div>;
}
