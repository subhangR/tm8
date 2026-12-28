/**
 * §10.0 — THE ONE TOGGLE LIST, drawn by three surfaces.
 *
 * The chat sheet (§10.4), the launch dialogs' Connectors section (§10.5, and
 * the full list behind the launch card's chips) and the debug view's read-only
 * mode all render THIS component. The readiness logic is `selection-gate.ts`'s;
 * `McpPicker` runs it and hands its body here, which is what the plan asks for
 * and what stops the three from drifting into three vocabularies for one state.
 *
 * ---------------------------------------------------------------------------
 * THE THREE-VALUE RULE, which is the whole reason this component is careful
 * ---------------------------------------------------------------------------
 *
 * `value === undefined` means THE HUMAN HAS CHOSEN NOTHING, and the caller
 * must then omit `mcpSelections` from its request so the server resolves
 * defaults itself at launch or at the next turn (§5.3, G15, S22). `[]` means
 * every connector off, which is a choice and is sent. A non-empty list
 * replaces the set.
 *
 * So this component never converts the first into the second. Toggling a row
 * starts from the EFFECTIVE set (`value ?? defaults`) and produces an explicit
 * list; `Reset` produces `undefined`; turning the last row off produces `[]`.
 * It emits no `onChange` of its own accord — no layout effect, no
 * normalisation pass — because the defect S22 closed was exactly that: a
 * picker that rewrote "nothing chosen" into a trimmed list computed from
 * whatever the browser could see, and so turned the browser's stale view of
 * which accounts are connected into the launch's authority.
 *
 * READ-ONLY MODE is not a disabled mode. `disabled` means "you may not change
 * this now" (a launch in flight, a save failing) and keeps the switches; the
 * debug view passes `readOnly`, which draws the same rows as text, because
 * there is nothing there to change — the launch already happened.
 */
import { useId, useState, type ReactNode } from 'react';
import { Button, StateMark } from '../kit';
import { AccountSelect, wantsAccountChoice } from './AccountSelect';
import { ConnectorsLink } from './ConnectorsLink';
import { connectorRows, pinned, toggled, type ConnectorRow } from './row-model';
import type { McpCatalog, McpSelection } from './port';
import './mcp.css';

export interface ConnectorToggleListProps {
  catalog: McpCatalog;
  /** undefined = the human has chosen nothing; the Space's defaults apply. */
  value: McpSelection[] | undefined;
  onChange?(next: McpSelection[] | undefined): void;
  /** Keep the switches, refuse the change (a launch in flight, a save in flight). */
  disabled?: boolean;
  /** Draw the rows as a record. The debug view, where nothing is changeable. */
  readOnly?: boolean;
  /** A field to find one by its name, once there are more than a few. */
  filterable?: boolean;
  /** Two columns, as §10.5 draws the launch grid. */
  layout?: 'list' | 'grid';
  /** The words of the way back to the connectors that come by themselves. */
  resetLabel?: string;
  contextualDefaults?: boolean;
  /** Drawn under the header: §10.5's harness ⓘ line, a save failure, a notice. */
  notice?: ReactNode;
  /** The explicit-selection problem `McpPicker` computed, shown at the foot. */
  problem?: string | null;
  testId?: string;
}

/** Past this many connectors a name is found faster by typing it. */
const FIND_AT = 6;

/**
 * The header's verdict, and the one fact a list cannot carry.
 *
 * S21/S23 made the ROW'S EXISTENCE the difference between "the Space decides
 * this thread's connectors" and "a human decided them", and the two can be the
 * same list. So this reads `value === undefined` and nothing else — never
 * "does the list equal the defaults", which would call a human's deliberate
 * pick of exactly the default set an inherited one and then quietly let a
 * later `defaultOn` flip change their mind for them.
 */
export function usingDefaults(value: McpSelection[] | undefined): boolean {
  return value === undefined;
}

export function ConnectorToggleList({
  catalog,
  value,
  onChange,
  disabled = false,
  readOnly = false,
  filterable = false,
  layout = 'list',
  resetLabel = 'Use the usual ones',
  contextualDefaults = false,
  notice,
  problem,
  testId = 'mcp-toggles',
}: ConnectorToggleListProps) {
  const id = useId();
  const [filter, setFilter] = useState('');
  const explicit = !usingDefaults(value);
  const selected = value ?? catalog.defaults;
  /*
   * COMPUTED EVERY RENDER, DELIBERATELY NOT MEMOIZED.
   *
   * A `useMemo` keyed on `[catalog, selected, explicit]` looks obviously right
   * and is wrong here: a revocation elsewhere in the provider mutates the
   * catalog IN PLACE and refreshes, so the object identity does not change and
   * the memo serves stale rows — a connector drawn as `ready` seconds after
   * its account was revoked. `mcp.test.tsx`'s "refreshes a mounted launch
   * picker immediately after revocation" is the cell that catches it. The work
   * is a map over at most 32 rows, which is not worth a correctness risk.
   */
  const rows = connectorRows(catalog, selected, explicit);
  const needle = filter.trim().toLowerCase();
  const shown = needle === ''
    ? rows
    : rows.filter(row => row.server.title.toLowerCase().includes(needle)
      || row.server.description.toLowerCase().includes(needle));

  const set = (next: McpSelection[]) => onChange?.(next);
  const toggle = (row: ConnectorRow, on: boolean) => set(toggled(selected, row.server.id, on));
  const pinAccount = (row: ConnectorRow, credentialId: string) => set(pinned(selected, row.server.id, credentialId));

  if (rows.length === 0) {
    return (
      <div className="mcp-toggles" data-testid={`${testId}-empty`}>
        <p className="mcp-toggles__note">
          This space has no connectors yet. <ConnectorsLink>See what there is</ConnectorsLink>
        </p>
      </div>
    );
  }

  return (
    <div className="mcp-toggles" data-testid={testId} data-layout={layout}>
      <div className="mcp-toggles__head">
        {/* WHOSE CHOICE IT IS, in one line. The usual ones are a SPACE-WIDE
            switch, not this place's own setting: what an admin switches on there
            joins every start in the space. All off (`[]`) is a choice too and
            says so, because it looks like a space that switched none on. */}
        <p className="mcp-toggles__note" id={`${id}-help`} data-testid={`${testId}-using`}>
          {explicit
            ? selected.length === 0 ? 'All are off. The agent works without connectors.' : 'Your own choice.'
            : contextualDefaults ? 'What the entry, the teammate and this space bring along.'
            : selected.length === 0 ? 'This space switched none on.' : 'Switched on by this space.'}
        </p>
        {/* S23 / §10.4: the way back sends `null` (here, `undefined`), which DELETES
            the stored row rather than writing the current defaults into it —
            the difference between going back to defaults and pinning today's
            defaults forever. Offered only once there is something to go back from. */}
        {readOnly ? null : (
          <span className="mcp-toggles__acts">
            {/* ALL OFF IN ONE PRESS, and it is not a convenience: `[]` is a
                third value with its own meaning (§5.3) and the only other way
                to reach it is to switch every row off one at a time, which on
                a Space with a dozen connectors is a chore people abandon
                half-done — leaving a selection nobody meant to make. */}
            {selected.length > 0 ? (
              <Button look="quiet" data-testid={`${testId}-none`} refused={disabled ? BUSY : null} onClick={() => onChange?.([])}>Turn all off</Button>
            ) : null}
            {explicit ? (
              <Button look="quiet" data-testid={`${testId}-reset`} refused={disabled ? BUSY : null} onClick={() => onChange?.(undefined)}>{resetLabel}</Button>
            ) : null}
          </span>
        )}
      </div>
      {notice ? <p className="mcp-toggles__note" role="note">{notice}</p> : null}
      {filterable && rows.length > FIND_AT ? (
        <input
          type="search"
          className="mcp-toggles__find"
          value={filter}
          aria-label="Find a connector"
          placeholder="Find a connector"
          data-testid={`${testId}-filter`}
          onChange={event => setFilter(event.target.value)}
        />
      ) : null}
      <ul className="mcp-toggles__rows" aria-describedby={`${id}-help`}>
        {shown.map(row => (
          <Row
            key={row.server.id}
            row={row}
            rowId={`${id}-${row.server.id}`}
            testId={testId}
            disabled={disabled}
            readOnly={readOnly}
            onToggle={on => toggle(row, on)}
            onPinAccount={credentialId => pinAccount(row, credentialId)}
          />
        ))}
        {shown.length === 0 ? (
          <li className="mcp-toggles__note" data-testid={`${testId}-nomatch`}>
            No connector is called “{filter.trim()}”.
          </li>
        ) : null}
      </ul>
      {problem ? <p className="mcp-error" role="alert">{problem}</p> : null}
      {readOnly ? null : (
        <p className="mcp-toggles__foot">
          <ConnectorsLink>Manage connectors</ConnectorsLink>
        </p>
      )}
    </div>
  );
}

const BUSY = 'It cannot be changed just now.';

/**
 * One connector: its name and what it does, the switch, and under it only what a
 * person has to know. A ready one says nothing more. One that is not says how it
 * stands and offers the way out of it.
 */
function Row({
  row,
  rowId,
  testId,
  disabled,
  readOnly,
  onToggle,
  onPinAccount,
}: {
  row: ConnectorRow;
  rowId: string;
  testId: string;
  disabled: boolean;
  readOnly: boolean;
  onToggle(on: boolean): void;
  onPinAccount(credentialId: string): void;
}) {
  const { server } = row;
  const ready = row.status === 'ready';
  const words = <>
    <span className="mcp-toggles__name">{server.title}</span>
    {server.description ? <span className="mcp-toggles__about" title={server.description}>{server.description}</span> : null}
  </>;
  return (
    <li className="mcp-toggles__row" data-testid={`${testId}-row`} data-status={row.status} data-on={row.on || undefined}>
      {readOnly ? <>
        <span className="mcp-toggles__main">{words}</span>
        <span className="mcp-toggles__readonly">{row.on ? 'On' : 'Off'}</span>
      </> : <>
        {/* The words are the switch's too: a press on the name turns it on. */}
        <label className="mcp-toggles__main" htmlFor={rowId}>{words}</label>
        <input
          id={rowId}
          type="checkbox"
          role="switch"
          className="mcp-toggles__switch"
          checked={row.on}
          data-testid={`${testId}-switch-${server.id}`}
          disabled={disabled || !row.toggle}
          aria-label={server.title}
          aria-description={row.text}
          title={row.toggle ? undefined : row.text}
          onChange={event => onToggle(event.target.checked)}
        />
      </>}
      {ready ? null : (
        <div className="mcp-toggles__state">
          <StateMark tone={row.tone}>{row.text}</StateMark>
          {readOnly || row.action === 'none' ? null : <RowAction row={row} />}
          {/* A default that is ON but cannot open is reported, not hidden: the
              server SKIPS it at launch (§7.3 "skipped: not connected") rather
              than failing, and the person is the only one who can fix it. */}
          {row.on && row.status !== 'server_unavailable'
            ? <p className="mcp-toggles__note">It is on, but the agent goes without it until then.</p>
            : null}
        </div>
      )}
      {/*
        * THE ACCOUNT PICKER, for an explicit pick that needs an account.
        *
        * §10.0 asks for it "only when the root has more than one connection",
        * and that is not enough: a connection only SHARED with the viewer is
        * opened by the server only when it is pinned (`resolvedAccount`), so a
        * row whose one account is a share would switch on and never send. It
        * is drawn whenever there is an account to name OR a dead pin to
        * replace (`wantsAccountChoice`), and left out otherwise (the row's
        * action is [Connect] then, which is the real remedy). The control is
        * `AccountSelect`, shared with the launch chips.
        */}
      {!readOnly && wantsAccountChoice(row) ? (
        <div className="mcp-toggles__account">
          <span>Account</span>
          <AccountSelect row={row} disabled={disabled} testId={`${testId}-account-${server.id}`} onPin={onPinAccount} />
          {row.access ? <span>{row.access}</span> : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * The row's one way out. Every one leads to the Connectors page, because that is
 * where connecting and approving happen: this list is no place for a sign-in
 * window. What only an admin can do is said to everybody else, not offered.
 */
function RowAction({ row }: { row: ConnectorRow }) {
  const { action, server } = row;
  const only = (words: string) => <span className="mcp-toggles__why">{words}</span>;
  switch (action) {
    case 'connect': return <ConnectorsLink label={`Connect ${server.title}`}>Connect</ConnectorsLink>;
    case 'reconnect': return <ConnectorsLink label={`Connect ${server.title} again`}>Connect again</ConnectorsLink>;
    case 'approve': return server.canApprove ? <ConnectorsLink label={`Approve ${server.title}`}>Approve</ConnectorsLink> : null;
    case 'test': return <ConnectorsLink label={`Test ${server.title}`}>Test it</ConnectorsLink>;
    default: return server.canManage ? <ConnectorsLink label={`Settings of ${server.title}`}>Settings</ConnectorsLink> : only('An admin can allow it.');
  }
}
