import { AppCatalog } from './AppCatalog';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { McpCatalogEntry } from '@tm8/contract';
import { SectionFrame } from '../settings-space';
import { ConnectorLogo, serverLogo } from './connector-logos';
import { ConnectorDrawer } from './ConnectorDrawer';
import { ConnectorForm } from './ConnectorForm';
import { ImportMcpJson } from './ImportMcpJson';
import { RegistrySearch } from './RegistrySearch';
import { matchesFilter, matchesSearch, rowStatusOf, typeLabel, FILTERING, NO_FILTER, type ConnectorFilter } from './connector-rows';
import { appCardState, attentionFirst, displayName, plainSummary, type AppCardState } from './app-card';
import { ConnectStatus, Notice } from './ConnectAlert';
import { useConnect, type ConnectController } from './useConnect';
import { useMcpCatalog } from './context';
import { takeConnectedToast, takeConnectionFailure } from './oauth-callback';
import { McpUiError, testFailure } from './errors';
import { connectorAdmin } from './ConnectorEntityBlock';
import { useConnectorRun } from './useConnectorRun';
import type { McpImportRow } from './adapter';
import type { McpCatalog, McpPort, McpServer } from './port';
import './mcp.css';
import './connectors.css';

type Tab = 'yours' | 'discover' | 'admin';
type Sheet = null | { kind: 'custom' } | { kind: 'import' };

/** A `details` popover stays open after its choice unless the choice closes it. */
const close = (event: { currentTarget: HTMLElement }) => event.currentTarget.closest('details')?.removeAttribute('open');

/** `?connector=<id>` on the connectors route opens that row's drawer (§10.1 deep link). */
function deepLinkedConnector(hash = window.location.hash): string | null {
  const query = hash.indexOf('?');
  if (query < 0) return null;
  const id = new URLSearchParams(hash.slice(query + 1)).get('connector');
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

function SkeletonRows() {
  return <>{[0, 1, 2, 3, 4].map(n => <tr key={n} className="mcp-row--skeleton" aria-hidden="true">
    <td><span /></td><td><span /></td><td><span /></td><td><span /></td>
  </tr>)}</>;
}

/** Placeholder cards while the first read is in flight, so the grid does not jump when it lands. */
function SkeletonCards() {
  return <div className="app-grid" aria-hidden="true">{[0, 1, 2].map(n => <div key={n} className="app-card app-card--skeleton">
    <span /><span /><span />
  </div>)}</div>;
}

/**
 * ONE APP: its mark, its name, one line about it, ONE status and ONE action.
 *
 * Everything else about the app (accounts, sharing, tools, configuration, the
 * technical description) is a click away in the detail view, which the name
 * opens. While a sign-in started from this card is in flight, or has failed,
 * the card shows that instead of its ordinary status line.
 */
function AppCard({ server, state, admin, busy, connect, onOpen, onAction, onRetryConnect, onSettings }: {
  server: McpServer; state: AppCardState; admin: boolean; busy: boolean;
  /** The page's sign-in, when THIS card started it; null for every other card. */
  connect: ConnectController | null;
  onOpen(): void; onAction(): void; onRetryConnect(): void; onSettings(): void;
}) {
  const name = displayName(server);
  const live = connect && connect.phase.kind !== 'idle' ? connect : null;
  const action = live ? undefined : state.action;
  // A failed sign-in tints the card like its alert: waiting on an admin is a
  // caution, something the person did themselves is nothing, the rest is an error.
  const failed = live?.phase.kind === 'failed' ? live.phase.failure.tone ?? 'error' : null;
  const tone = failed === null ? state.tone : failed === 'setup' ? 'warn' : failed === 'info' ? 'idle' : 'error';
  return <article className="app-card" data-tone={tone}>
    <button type="button" className="app-card__open" aria-label={`Open ${name}`} onClick={onOpen}>
      <ConnectorLogo logo={serverLogo(server.source)} title={name} />
      <span className="app-card__text"><strong>{name}</strong><span>{plainSummary(server)}</span></span>
    </button>
    {!live && <div className="app-card__foot">
      <span className={`app-status app-status--${state.tone}`}><span className="app-status__dot" aria-hidden="true" />{state.label}</span>
      {state.account && <span className="app-card__account" title={state.account}>{state.account}</span>}
      <span className="app-card__grow" />
      {action && <button type="button" className={`app-btn ${action.primary ? 'app-btn--primary' : 'app-btn--quiet'}`}
        aria-label={`${action.label} ${name}`} disabled={busy} onClick={onAction}>{action.label}</button>}
    </div>}
    {!live && state.reason && <p className="app-card__reason">{state.reason}</p>}
    {live && <ConnectStatus connect={live} admin={admin} busy={busy} compact onRetry={onRetryConnect} onSettings={onSettings} />}
  </article>;
}

export function ConnectorsTable({ catalog, port, admin, busy, run, refresh, loading, error, tab, setTab, sheet, setSheet, notice }: {
  catalog?: McpCatalog; port: McpPort; admin: boolean; busy: boolean;
  run(action: () => Promise<unknown>, success: string): Promise<void>;
  refresh(): void; loading: boolean; error?: string;
  /** Held by the section so the head's menu can switch tabs and open a sheet. */
  tab: Tab; setTab(tab: Tab): void; sheet: Sheet; setSheet(sheet: Sheet): void;
  /** The page's message line. Drawn above the apps, or inside the detail view while that covers the page. */
  notice?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ConnectorFilter>(NO_FILTER);
  const [active, setActive] = useState<string | null>(() => deepLinkedConnector());
  /** The connector just added here: its drawer checks it once, as it opens. */
  const [justAdded, setJustAdded] = useState<string | null>(null);
  /** The card's Connect opened the detail view: it shows the account form at once. */
  const [addNow, setAddNow] = useState(false);
  const [entries, setEntries] = useState<McpCatalogEntry[] | null>(null);
  const [entriesError, setEntriesError] = useState(false);

  // A deep link to the admin tab is not a way in: a non-admin lands on Yours
  // (§10.3's redirect), and the server would refuse the writes anyway.
  useEffect(() => { if (!admin && tab === 'admin') setTab('yours'); }, [admin, tab]);

  /** Discover loads the catalog once the tab is opened, so the common page load stays one read. */
  useEffect(() => {
    if (tab !== 'discover' && tab !== 'admin') return;
    // `busy` is the trigger, not a condition: a write that changes `added`
    // re-runs this when it SETTLES. Reading mid-write would just race it.
    if (busy) return;
    let live = true;
    setEntriesError(false);
    void port.catalogEntries().then(
      items => { if (live) setEntries(items); },
      () => { if (live) setEntriesError(true); },
    );
    return () => { live = false; };
  }, [port, tab, busy]);

  const servers = catalog?.servers ?? [];
  const visible = useMemo(() => servers
    .filter(server => matchesSearch(server, query))
    .filter(server => matchesFilter(server, rowStatusOf(server).status, filter)),
    [servers, query, filter]);
  const drawer = servers.find(server => server.id === active);

  const cards = useMemo(() => attentionFirst(visible.map(server => ({ server, state: appCardState(server, admin) }))), [visible, admin]);

  const open = (server: McpServer) => { setAddNow(false); setActive(server.id); };
  const approve = (server: McpServer) => run(() => port.patch(server, { approved: true }), `${displayName(server)} approved.`);

  /**
   * A sign-in started FROM A CARD. It is the page's own `useConnect`, separate
   * from the detail view's, so "Connect" on a card is one click: the provider's
   * window opens at once and the card shows the wait, the blocked-window link
   * or the failure in place. `connecting` names the card that owns it.
   */
  const [connecting, setConnecting] = useState<string | null>(null);
  const announce = useCallback((result: { provider: string; accountLabel?: string }) => {
    setConnecting(null);
    void run(async () => undefined, result.accountLabel ? `${result.provider} connected as ${result.accountLabel}.` : `${result.provider} connected.`);
  }, [run]);
  const connect = useConnect({ port, admin, onConnected: announce });
  /** MUST run inside the click: the browser only lets a click open the sign-in window. */
  const signIn = (server: McpServer) => { setConnecting(server.id); void connect.start(server, { label: server.title, scope: 'member' }); };

  /** The card's one button. Each kind is the shortest honest path to a working app. */
  function act(server: McpServer, state: AppCardState) {
    switch (state.action?.kind) {
      case 'connect':
        // An OAuth app with no account of the viewer's own needs no form: go
        // straight to the provider. A key has to be typed, so that opens the
        // detail view with the form already showing.
        if (server.auth === 'oauth' && !server.accounts.some(account => account.scope !== 'space' && account.canManage && account.status !== 'revoked')) signIn(server);
        else { setAddNow(true); setActive(server.id); }
        return;
      case 'reconnect': setAddNow(true); setActive(server.id); return;
      case 'retry':
        void run(async () => {
          const usable = state.row.account;
          const result = await port.test({ serverId: server.id, ...(usable ? { credentialId: usable.id } : {}) });
          if (!result.ok) throw new McpUiError(testFailure(result.message));
        }, `${displayName(server)} is responding again.`);
        return;
      case 'approve': void approve(server); return;
      case 'enable': void run(() => port.patch(server, { enabled: true }), `${displayName(server)} is on.`); return;
      default: open(server);
    }
  }

  async function importRows(rows: McpImportRow[], trustLocal: boolean) {
    await run(async () => {
      await port.importMany(rows.flatMap(row => row.definition
        ? [{ ...row.definition, ...(row.transport === 'stdio' ? { stdioTrusted: trustLocal } : {}) }]
        : []));
      setSheet(null);
    }, `${rows.length} connector${rows.length === 1 ? '' : 's'} imported.`);
  }

  return <>
    {!drawer && notice}
    <nav className="mcp-tabs app-tabs" aria-label="Connector views">
      <button type="button" aria-pressed={tab === 'yours'} onClick={() => setTab('yours')}>Your apps</button>
      <button type="button" aria-pressed={tab === 'discover'} onClick={() => setTab('discover')}>Browse apps</button>
      {admin && <button type="button" aria-pressed={tab === 'admin'} onClick={() => setTab('admin')}>Space admin</button>}
      <div className="mcp-tabs__grow" />
      {tab !== 'discover' && servers.length > 0 && <>
        <label className="mcp-search app-search"><span className="mcp-sr">Search connectors</span>
          <input type="search" value={query} placeholder="Search your apps" onChange={e => setQuery(e.target.value)} />
        </label>
        <details className="mcp-filter">
          <summary aria-label={FILTERING(filter) ? 'Filter connectors (active)' : 'Filter connectors'}>Filter{FILTERING(filter) && <span className="app-filter__on" aria-hidden="true" />}</summary>
          <div>
            <label>Status<select value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value as ConnectorFilter['status'] })}>
              <option value="all">Any</option><option value="connected">Connected</option><option value="attention">Needs attention</option><option value="unconnected">Not connected</option>
            </select></label>
            <label>Who can use it<select value={filter.access} onChange={e => setFilter({ ...filter, access: e.target.value as ConnectorFilter['access'] })}>
              <option value="all">Any</option><option value="personal">Just me</option><option value="shared">Shared</option>
            </select></label>
            <label>Kind<select value={filter.type} onChange={e => setFilter({ ...filter, type: e.target.value as ConnectorFilter['type'] })}>
              <option value="all">Any</option><option value="first_party">Built into tm8</option><option value="remote">Online service</option><option value="local">Runs on this server</option>
            </select></label>
            {FILTERING(filter) && <button type="button" onClick={() => setFilter(NO_FILTER)}>Clear filter</button>}
          </div>
        </details>
      </>}
    </nav>

    {error && <Notice tone="error" title="Couldn’t load connectors" actions={<button type="button" className="app-btn app-btn--primary" onClick={refresh}>Try again</button>}>
      <p>tm8 did not answer. Check your connection, then try again.</p>
    </Notice>}

    {sheet?.kind === 'custom' && <section className="mcp-card mcp-sheet">
      <h3>{admin ? 'Add a custom connector' : 'Request a connector'}</h3>
      <ConnectorForm mode={admin ? 'manage' : 'request'} busy={busy} onCancel={() => setSheet(null)} onSave={(input, note) => run(async () => {
        // Since 405 any member registers, and the connector is live at once.
        // `approved: true` stays explicit for a node that predates it. Only a
        // viewer the server does not let register still goes to request.
        if (admin) {
          const serverId = await port.register({ ...input, approved: true });
          setActive(serverId); setJustAdded(serverId); setTab('yours');
        } else await port.request({ definition: input }, note);
        setSheet(null);
      }, admin ? `${input.title} added. Connect an account to start using it.` : 'Request sent to the administrators.')} />
    </section>}

    {sheet?.kind === 'import' && <section className="mcp-card">
      <h3>Import from .mcp.json</h3>
      <ImportMcpJson busy={busy} onImport={importRows} />
      <button type="button" onClick={() => setSheet(null)}>Cancel</button>
    </section>}

    {tab === 'discover' && <>
      {entriesError && <Notice tone="error" title="Couldn’t load the app catalog" actions={<button type="button" className="app-btn app-btn--primary" onClick={refresh}>Try again</button>}>
        <p>tm8 did not answer. Check your connection, then try again.</p>
      </Notice>}
      {!entries && !entriesError && <p role="status" className="app-progress"><span className="app-spinner" aria-hidden="true" />Loading apps&hellip;</p>}
      {entries && <AppCatalog entries={entries} servers={servers} admin={admin} busy={busy}
        onOpen={serverId => { setAddNow(false); setActive(serverId); setTab('yours'); }}
        onAdd={entry => void run(async () => {
          const outcome = await port.addFromCatalog(entry.id);
          setActive(outcome.serverId);
          setTab('yours');
        }, `${entry.title} added to this Space.`)}
        onRequest={entry => void run(() => port.request({ catalogId: entry.id }), `${entry.title} requested. The administrators have been asked.`)}
      />}
      <RegistrySearch port={port} servers={servers} admin={admin} busy={busy} run={run}
        onOpen={serverId => { setActive(serverId); setTab('yours'); }}
        onAdded={serverId => { setActive(serverId); setJustAdded(serverId); setTab('yours'); }} />
    </>}

    {(tab === 'yours' || tab === 'admin') && <>

      {tab === 'yours' && loading && !catalog && <SkeletonCards />}
      {tab === 'yours' && cards.length > 0 && <div className="app-grid">{cards.map(({ server, state }) =>
        <AppCard key={server.id} server={server} state={state} admin={admin} busy={busy}
          connect={connecting === server.id ? connect : null}
          onOpen={() => open(server)} onAction={() => act(server, state)}
          onRetryConnect={() => signIn(server)}
          onSettings={() => { connect.reset(); open(server); }} />)}</div>}
      {tab === 'admin' && <table className="mcp-table">
        <thead><tr>
          <th scope="col">Connector</th><th scope="col">Type</th>
          <th scope="col">Default on</th><th scope="col">Shared connection</th><th scope="col">External clients</th><th scope="col">Used by</th>
        </tr></thead>
        <tbody>
          {loading && !catalog && <SkeletonRows />}
          {catalog && visible.map(server => {
            const connections = server.accounts.filter(account => account.status !== 'revoked');
            return <tr key={server.id}>
              <td>
                {/* An explicit name: the mark is decorative and the `Custom`
                    pill is part of the cell, so the button's own accessible
                    name has to be the connector, not the cell's text. */}
                <button type="button" className="mcp-row__open" aria-label={`Open ${displayName(server)}`} onClick={() => open(server)}>
                  <ConnectorLogo logo={serverLogo(server.source)} title={displayName(server)} />
                  <span>{displayName(server)}</span>
                  {!server.source?.catalogId && <span className="mcp-pill">Custom</span>}
                </button>
              </td>
              <td>{typeLabel(server)}</td>
              <>
                <td><label><span className="mcp-sr">On by default for everyone in this Space: {server.title}</span>
                  <input type="checkbox" checked={server.source?.defaultOn === true} disabled={busy || !server.canManage}
                    onChange={e => void run(() => port.patch(server, { defaultOn: e.target.checked }), 'Space default updated.')} />
                </label></td>
                <td>{server.accounts.some(a => a.scope === 'space' && a.status !== 'revoked') ? 'Yes' : 'No'}</td>
                <td><label><span className="mcp-sr">Available to external MCP clients: {server.title}</span>
                  <input type="checkbox" checked={server.source?.allowExternalClients === true} disabled={busy || !server.canManage}
                    onChange={e => void run(() => port.patch(server, { allowExternalClients: e.target.checked }), 'External client access updated.')} />
                </label></td>
                <td>{connections.filter(a => a.scope !== 'space').length}</td>
              </>
            </tr>;
          })}
        </tbody>
      </table>}

      {catalog && servers.length === 0 && !loading && <div className="mcp-empty app-empty">
        <strong>No apps yet</strong>
        {admin
          ? <><p>Connect Gmail, Figma, Calendar and more so your teammates can use them.</p>
            <div className="mcp-actions">
              <button type="button" className="app-btn app-btn--primary" onClick={() => setTab('discover')}>Browse apps</button>
              <button type="button" className="app-btn app-btn--quiet" onClick={() => setSheet({ kind: 'custom' })}>Custom connector</button>
            </div></>
          : <><p>This Space has no apps yet. Ask an admin, or request one.</p>
            <div className="mcp-actions">
              <button type="button" className="app-btn app-btn--primary" onClick={() => setTab('discover')}>Browse apps</button>
              <button type="button" className="app-btn app-btn--quiet" onClick={() => setSheet({ kind: 'custom' })}>Request a connector</button>
            </div></>}
      </div>}

      {catalog && servers.length > 0 && visible.length === 0 && <div className="mcp-empty app-empty">
        <strong>No apps match {query ? `“${query}”` : 'these filters'}</strong>
        <div className="mcp-actions">
          {query && <button type="button" className="app-btn" onClick={() => setQuery('')}>Clear search</button>}
          {FILTERING(filter) && <button type="button" className="app-btn" onClick={() => setFilter(NO_FILTER)}>Clear filter</button>}
          {tab === 'yours' && <button type="button" className="app-btn app-btn--quiet" onClick={() => setTab('discover')}>Browse apps</button>}
        </div>
      </div>}

      {tab === 'admin' && servers.some(server => server.transport === 'stdio') && <p className="mcp-note">
        Local connectors run on the tm8 host and can hold an API key only.
      </p>}
    </>}


    {drawer && <ConnectorDrawer key={drawer.id} server={drawer} port={port} admin={admin} busy={busy} run={run} checkNow={drawer.id === justAdded}
      addNow={addNow} notice={notice} onClose={() => { setActive(null); setJustAdded(null); setAddNow(false); }} />}
  </>;
}

/**
 * The mounted section. The name stays `McpSettings` so the one place that
 * mounts it (`views/GateApp.tsx`) needs no edit, and the Space switcher at the
 * top of Settings keeps deciding which Space's connectors are listed (G16).
 */
export function ConnectorsSection() {
  const { catalog, port, error, loading, refresh } = useMcpCatalog();
  // §10.2's popup-blocked fallback finishes in a FULL PAGE NAVIGATION, so the
  // "connected as …" line cannot be handed over in React state. The callback
  // page parks the one authored sentence and this reads it once, on the way in.
  const [parked] = useState(() => takeConnectedToast());
  const [callbackFailure, setCallbackFailure] = useState(() => takeConnectionFailure());
  const { busy, run, message, failure: actionFailure, dismiss: dismissAction } = useConnectorRun(refresh, parked);
  const failure = actionFailure ?? callbackFailure;
  const dismiss = () => { dismissAction(); setCallbackFailure(null); };
  const [tab, setTab] = useState<Tab>('yours');
  useEffect(() => {
    if (!loading && catalog?.servers.length === 0) setTab('discover');
  }, [loading, catalog]);
  const [sheet, setSheet] = useState<Sheet>(null);

  if (!port) {
    return <SectionFrame title="Connect Apps" bodyTestId="connectors-body">
      <p role="status">Connectors are unavailable on this connection.</p>
    </SectionFrame>;
  }
  // S19: the list-level admin flag (`allowed.register` is `is_space_admin`),
  // widened by any single connector this viewer may approve or manage. Hiding
  // the tab is presentation; the server stays the boundary.
  const admin = connectorAdmin(catalog);
  const notice = failure
    ? <Notice tone="error" title="That did not work" actions={<button type="button" className="app-btn app-btn--quiet" onClick={dismiss}>Dismiss</button>}><p>{failure}</p></Notice>
    : message
      ? <Notice tone="ok" title={message} compact actions={<button type="button" className="app-btn app-btn--quiet" onClick={dismiss}>Dismiss</button>} />
      : null;
  return <SectionFrame title="Connect Apps" bodyTestId="connectors-body" measure={false}
    action={<details className="mcp-add"><summary className="app-more" aria-label="More options">More</summary>
      <div>
        <button type="button" onClick={e => { close(e); setSheet(null); setTab('discover'); }}>From catalog…</button>
        <button type="button" onClick={e => { close(e); setTab('yours'); setSheet({ kind: 'custom' }); }}>{admin ? 'Custom connector…' : 'Request a connector…'}</button>
        <button type="button" onClick={e => { close(e); setTab('yours'); setSheet({ kind: 'import' }); }}>Import from .mcp.json…</button>
      </div>
    </details>}>
    <section className="mcp-settings" aria-label="Connector management" aria-busy={busy}>
      <p className="app-intro">Connect the apps you use so your teammates can work with them.</p>
      <ConnectorsTable catalog={catalog} port={port} admin={admin} busy={busy} run={run} refresh={refresh}
        loading={loading} tab={tab} setTab={setTab} sheet={sheet} setSheet={setSheet} notice={notice} {...(error ? { error } : {})} />
    </section>
  </SectionFrame>;
}
