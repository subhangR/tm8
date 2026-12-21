import { AppDetail } from './AppDetail';
import { useMemo, useState } from 'react';
import type { McpCatalogEntry } from '@tm8/contract';
import { ConnectorLogo } from './connector-logos';
import type { McpServer } from './port';

export function AppCatalog({ entries, servers, admin, busy, onAdd, onRequest, onOpen }: {
  entries: McpCatalogEntry[]; servers: McpServer[]; admin: boolean; busy: boolean;
  onAdd(entry: McpCatalogEntry): void; onRequest(entry: McpCatalogEntry): void; onOpen(id: string): void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All apps');
  const [selected, setSelected] = useState<McpCatalogEntry | null>(null);
  const categories = ['All apps', ...new Set(entries.map(entry => entry.category ?? 'Productivity'))];
  const visible = useMemo(() => entries.filter(entry =>
    (category === 'All apps' || (entry.category ?? 'Productivity') === category)
    && `${entry.title} ${entry.summary} ${entry.publisher ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())), [entries, query, category]);

  /**
   * The card's one button. `primary` marks the step that gets the app into the
   * Space. An app that cannot be acted on has no button: its status says why.
   */
  function action(entry: McpCatalogEntry) {
    const approved = entry.added?.find(row => row.approved);
    const pending = entry.added?.find(row => !row.approved);
    if (!entry.available) return null;
    if (approved) return <button type="button" className="app-btn app-btn--quiet" onClick={() => { setSelected(null); onOpen(approved.serverId); }}>Manage accounts</button>;
    if (pending && !admin) return null;
    return <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={() => admin ? onAdd(entry) : onRequest(entry)}>
      {pending ? 'Approve request' : admin ? 'Add to Space' : 'Request'}
    </button>;
  }

  /** Where the app stands in this Space, in two or three words. Nothing is said about an app nobody has added. */
  function status(entry: McpCatalogEntry) {
    if (!entry.available) return <span className="app-status app-status--off"><span className="app-status__dot" aria-hidden="true" />Coming soon</span>;
    const approved = entry.added?.some(row => row.approved);
    const accounts = servers.filter(server => server.source?.catalogId === entry.id).flatMap(server => server.accounts).filter(account => account.canUse && account.status === 'connected');
    if (accounts.length) return <span className="app-status app-status--ok"><span className="app-status__dot" aria-hidden="true" />Connected</span>;
    if (approved) return <span className="app-status app-status--idle"><span className="app-status__dot" aria-hidden="true" />In this Space</span>;
    if (entry.added?.length) return <span className="app-status app-status--wait"><span className="app-status__dot" aria-hidden="true" />{admin ? 'A member asked for this' : 'Requested. Waiting for an admin'}</span>;
    return null;
  }

  return <div className="connect-apps">
    <label className="connect-apps__search"><SearchMark /><span className="mcp-sr">Search apps</span>
      <input type="search" placeholder="Search apps" value={query} onChange={event => setQuery(event.target.value)} />
    </label>
    <nav className="connect-apps__categories" aria-label="App categories">{categories.map(value =>
      <button type="button" key={value} aria-pressed={category === value} onClick={() => setCategory(value)}>{value}</button>)}</nav>
    <div className="app-grid">{visible.map(entry => <article className="app-card" key={entry.id}>
      <button type="button" className="app-card__open" onClick={() => setSelected(entry)} aria-label={`About ${entry.title}`}>
        <ConnectorLogo logo={entry.logo} title={entry.title} />
        <span className="app-card__text"><strong>{entry.title}</strong><span>{entry.summary}</span></span>
      </button>
      <div className="app-card__foot">{status(entry)}<span className="app-card__grow" />{action(entry)}</div>
    </article>)}</div>
    {visible.length === 0 && <div className="mcp-empty app-empty"><p>No apps match your search.</p><button type="button" className="app-btn" onClick={() => { setQuery(''); setCategory('All apps'); }}>Clear filters</button></div>}
    {selected && <AppDetail label={`${selected.title} app details`} onClose={() => setSelected(null)}>
      <header className="app-detail__head">
        <ConnectorLogo logo={selected.logo} title={selected.title} />
        <div className="app-detail__name"><h3>{selected.title}</h3>{selected.publisher && <p>By {selected.publisher}</p>}</div>
        <button type="button" className="mcp-drawer__close" onClick={() => setSelected(null)} aria-label="Close app details">×</button>
      </header>
      <div className="app-about">
        <p className="app-about__summary">{selected.summary}</p>
        <div className="app-about__action">{status(selected)}{action(selected)}</div>
        <section aria-label="What it can do">
          <h4>What it can do</h4>
          {selected.scopeLabels?.length
            ? <><p>When you connect, {selected.title} will ask to:</p><ul className="app-asks">{selected.scopeLabels.map(label => <li key={label}>{label}</li>)}</ul></>
            : <p>You will see the full list after you connect an account.</p>}
        </section>
        <section aria-label="How it works">
          <h4>How it works</h4>
          <ol className="app-about__steps">
            <li>{admin ? 'Add it to this Space.' : 'Ask for it. An admin adds it to this Space.'}</li>
            <li>Connect your own account. You choose who else can use it.</li>
            <li>Switch it on in a chat or session when you need it.</li>
          </ol>
        </section>
        {selected.requirement && <details className="mcp-fold"><summary>Setup notes for admins</summary><p>{selected.requirement}</p></details>}
        <a className="app-link" href={selected.docsUrl} target="_blank" rel="noopener noreferrer">{selected.title} documentation<span aria-hidden="true"> ↗</span></a>
      </div>
    </AppDetail>}
  </div>;
}

/** A magnifying glass, drawn inline so it takes the text colour and needs no asset. */
export function SearchMark() {
  return <svg className="connect-apps__mark" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
    <path fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10Zm3.6-1.4L14 14" />
  </svg>;
}
