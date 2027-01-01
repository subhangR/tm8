/**
 * THE PLUGINS, OVER THE PAGE: what can be connected, and what already is. The facts and every action are Connect Apps' own
 * (`mcp/`); this lays them out to browse. Once an app is added it opens under Your plugins, where its account is connected.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { McpCatalogEntry } from '@tm8/contract';
import { VectorIcon } from '../kit/VectorIcon';
import { appCardState, displayName, type AppCardState } from '../mcp/app-card';
import { connectorAdmin } from '../mcp/ConnectorEntityBlock';
import { ConnectorLogo, serverLogo } from '../mcp/connector-logos';
import { ConnectorsTable } from '../mcp/ConnectorsTable';
import { useMcpCatalog } from '../mcp/context';
import type { McpServer } from '../mcp/port';
import { RegistrySearch } from '../mcp/RegistrySearch';
import { useConnectorRun } from '../mcp/useConnectorRun';

const ALL = 'All';
const FALLBACK = 'Productivity';
const ROWS = 3;
const START = 6;
const CLOSE_ART = ['M4 4l8 8', 'M12 4l-8 8'];
const SEARCH_ART = ['M7 11.4a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8z', 'M10.3 10.3 13.4 13.4'];
const PAUSE_ART = ['M5.6 3.4v9.2', 'M10.4 3.4v9.2'];
const PLAY_ART = ['M5 3.4 12 8l-7 4.6z'];
const NEXT_ART = ['M6 3.5 10.5 8 6 12.5'];

const categoryOf = (entry: McpCatalogEntry) => entry.category ?? FALLBACK;

export function PluginsDialog({ onClose }: { onClose(): void }) {
  const { catalog, port, error, loading, refresh } = useMcpCatalog();
  const { busy, run, message, failure, dismiss } = useConnectorRun(refresh, null);
  const [tab, setTab] = useState<'discover' | 'yours' | 'admin'>('discover');
  const [openId, setOpenId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Parameters<typeof ConnectorsTable>[0]['sheet']>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  const [entries, setEntries] = useState<McpCatalogEntry[] | null>(null);
  const [unread, setUnread] = useState(false);
  const [asked, setAsked] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  /* Focus comes in, and goes back to the button that opened it. */
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus();
  }, []);
  useEffect(() => {
    if (!port || busy) return undefined;
    let live = true;
    setUnread(false);
    void port.catalogEntries().then((all) => { if (live) setEntries(all); }, () => { if (live) setUnread(true); });
    return () => { live = false; };
  }, [port, busy, asked]);

  const admin = connectorAdmin(catalog);
  const servers = catalog?.servers ?? [];
  const attention = useMemo(() => servers.map((server) => ({ server, state: appCardState(server, admin) }))
    .filter(({ state }) => state.tone === 'warn' || state.tone === 'error'), [servers, admin]);
  const ready = (entries ?? []).filter((entry) => entry.available);
  const categories = [ALL, ...new Set((entries ?? []).map(categoryOf))];
  const words = query.trim().toLowerCase();
  const narrowed = words !== '' || category !== ALL;
  const matches = (entries ?? []).filter((entry) => (category === ALL || categoryOf(entry) === category)
    && `${entry.title} ${entry.summary} ${entry.publisher ?? ''}`.toLowerCase().includes(words));
  const start = ready.filter((entry) => !entry.added?.length).slice(0, START);
  const rest = (entries ?? []).filter((entry) => !start.includes(entry));

  const manage = (id: string) => { setOpenId(id); setTab('yours'); };
  const add = (entry: McpCatalogEntry) => void (admin
    ? run(async () => { manage((await port!.addFromCatalog(entry.id)).serverId); }, `${entry.title} added to this Space.`)
    : run(() => port!.request({ catalogId: entry.id }), `${entry.title} requested. The admins have been asked.`));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    /* A detail view inside closes itself first. */
    const inner = box.current?.querySelector('[role="dialog"]');
    if (event.key === 'Escape' && !event.defaultPrevented && !inner) { event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab' || inner) return;
    const stops = [...box.current!.querySelectorAll<HTMLElement>('button:not([disabled]), input, a[href], summary')].filter((el) => el.offsetParent !== null);
    const [first, last] = [stops[0], stops.at(-1)];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === box.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  const row = (entry: McpCatalogEntry) => <PluginRow key={entry.id} entry={entry} admin={admin} busy={busy} onAdd={() => add(entry)} onManage={manage} />;
  const notice = failure || message ? (
    <p className="plg-said" role={failure ? 'alert' : 'status'} data-failed={failure ? true : undefined}>
      {failure ?? message}<button type="button" onClick={dismiss}>Dismiss</button>
    </p>
  ) : null;

  return (
    <div className="plg-back" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={box} className="plg" role="dialog" aria-modal="true" aria-label="Plugins" tabIndex={-1} onKeyDown={onKeyDown} data-testid="plugins">
        <header className="plg-head">
          <h2>Plugins</h2>
          <div className="plg-tabs" role="group" aria-label="Plugin views">
            <button type="button" aria-pressed={tab === 'discover'} onClick={() => setTab('discover')}>Discover</button>
            <button type="button" aria-pressed={tab !== 'discover'} onClick={() => { setOpenId(null); setTab('yours'); }}>Your plugins</button>
          </div>
          {tab === 'discover' ? (
            <label className="plg-find">
              <VectorIcon paths={SEARCH_ART} size={16} />
              <input type="search" aria-label="Search plugins" placeholder={entries ? `Search ${entries.length} plugins` : 'Search plugins'} value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          ) : <span className="plg-find plg-find--none" />}
          <button type="button" className="tws-icon-btn" aria-label="Close plugins" title="Close" onClick={onClose}><VectorIcon paths={CLOSE_ART} size={17} /></button>
        </header>
        <div className="plg-body">
          {!port ? <p className="ov-note" role="status">Plugins are unavailable on this connection.</p> : tab === 'discover' ? (
            <>
              {notice}
              {unread ? <p className="plg-said" role="alert" data-failed>The plugins could not be loaded.<button type="button" onClick={() => setAsked(asked + 1)}>Try again</button></p> : null}
              {!entries && !unread ? <p className="ov-note" role="status">Loading plugins…</p> : null}
              {entries && !narrowed ? <Ribbon entries={entries} onPick={(entry) => setQuery(entry.title)} /> : null}
              {entries ? (
                <nav className="plg-cats" aria-label="Plugin categories">
                  {categories.map((name) => <button key={name} type="button" aria-pressed={category === name} onClick={() => setCategory(name)}>{name}</button>)}
                </nav>
              ) : null}
              {attention.length > 0 && !narrowed ? (
                <section>
                  <h3>Needs attention</h3>
                  {attention.map(({ server, state }) => <AttentionRow key={server.id} server={server} state={state} onOpen={() => manage(server.id)} />)}
                </section>
              ) : null}
              {entries && narrowed ? (
                <section>
                  <h3>{matches.length === 0 ? 'No plugin matches' : category === ALL ? 'Found' : category}</h3>
                  <div className="plg-grid">{matches.map(row)}</div>
                </section>
              ) : null}
              {entries && !narrowed ? (
                <>
                  {start.length > 0 ? <section><h3>Start here</h3><div className="plg-grid">{start.map(row)}</div></section> : null}
                  {rest.length > 0 ? <section><h3>All plugins</h3><div className="plg-grid">{rest.map(row)}</div></section> : null}
                </>
              ) : null}
              {entries ? <RegistrySearch port={port} servers={servers} admin={admin} busy={busy} run={run} onOpen={manage} onAdded={manage} /> : null}
            </>
          ) : (
            <div className="plg-yours mcp-settings">
              <ConnectorsTable
                key={openId ?? 'list'} {...(openId ? { openId } : {})} {...(catalog ? { catalog } : {})} {...(error ? { error } : {})}
                port={port} admin={admin} busy={busy} run={run} refresh={refresh} loading={loading} tab={tab} setTab={setTab} sheet={sheet} setSheet={setSheet} notice={notice}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Three slow lines of everything there is. It stands still for who asks for less motion, and for who presses pause. */
function Ribbon({ entries, onPick }: { entries: readonly McpCatalogEntry[]; onPick(entry: McpCatalogEntry): void }) {
  const [still, setStill] = useState(false);
  const lines = Array.from({ length: ROWS }, (_, line) => entries.filter((_entry, i) => i % ROWS === line));
  /* The second half repeats the first so that the line has no end. It is not read out. */
  const chips = (line: readonly McpCatalogEntry[], copy: boolean): ReactNode => (
    <div className="plg-line__half" aria-hidden={copy || undefined}>
      {line.map((entry) => (
        <button key={entry.id} type="button" className="plg-chip" tabIndex={copy ? -1 : undefined} onClick={() => onPick(entry)}>
          <ConnectorLogo logo={entry.logo} title={entry.title} />{entry.title}
        </button>
      ))}
    </div>
  );
  return (
    <div className="plg-ribbon" data-still={still || undefined}>
      <div className="plg-lines">{lines.map((line, i) => <div key={i} className="plg-line">{chips(line, false)}{chips(line, true)}</div>)}</div>
      <button type="button" className="plg-pause" aria-label={still ? 'Move the plugins' : 'Hold the plugins still'} title={still ? 'Play' : 'Pause'} onClick={() => setStill(!still)}>
        <VectorIcon paths={still ? PLAY_ART : PAUSE_ART} size={14} />
      </button>
    </div>
  );
}

function AttentionRow({ server, state, onOpen }: { server: McpServer; state: AppCardState; onOpen(): void }) {
  const name = displayName(server);
  return (
    <button type="button" className="plg-attention" onClick={onOpen}>
      <ConnectorLogo logo={serverLogo(server.source)} title={name} />
      <span><strong>{name}</strong><em>{state.label}</em>{state.reason ? <small>{state.reason}</small> : null}</span>
      <VectorIcon paths={NEXT_ART} size={15} />
    </button>
  );
}

function PluginRow({ entry, admin, busy, onAdd, onManage }: { entry: McpCatalogEntry; admin: boolean; busy: boolean; onAdd(): void; onManage(id: string): void }) {
  const approved = entry.added?.find((added) => added.approved);
  const pending = entry.added?.find((added) => !added.approved);
  return (
    <article className="plg-row">
      <ConnectorLogo logo={entry.logo} title={entry.title} />
      <div><strong>{entry.title}</strong><p>{entry.summary}</p></div>
      {!entry.available ? <span className="plg-row__note">Coming soon</span>
        : approved ? <button type="button" onClick={() => onManage(approved.serverId)} aria-label={`Manage ${entry.title}`}>Manage</button>
          : pending && !admin ? <span className="plg-row__note">Requested</span>
            : <button type="button" disabled={busy} onClick={onAdd} aria-label={`${pending ? 'Approve' : admin ? 'Add' : 'Request'} ${entry.title}`}>{pending ? 'Approve' : admin ? 'Add' : 'Request'}</button>}
    </article>
  );
}
