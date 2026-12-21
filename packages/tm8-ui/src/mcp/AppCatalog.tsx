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

  /** The card's one button. `primary` marks the step that gets the app into the Space. */
  function action(entry: McpCatalogEntry) {
    const approved = entry.added?.find(row => row.approved);
    const pending = entry.added?.find(row => !row.approved);
    if (!entry.available) return <button type="button" className="app-btn" disabled aria-disabled="true">Coming soon</button>;
    if (approved) return <button type="button" className="app-btn app-btn--quiet" onClick={() => { setSelected(null); onOpen(approved.serverId); }}>Manage accounts</button>;
    if (pending && !admin) return <button type="button" className="app-btn" disabled aria-disabled="true">Requested</button>;
    return <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={() => admin ? onAdd(entry) : onRequest(entry)}>
      {pending ? 'Approve request' : admin ? 'Add to Space' : 'Request'}
    </button>;
  }

  /** Where the app stands in this Space, in two or three words. Nothing is said about an app nobody has added. */
  function status(entry: McpCatalogEntry) {
    if (!entry.available) return null;
    const approved = entry.added?.some(row => row.approved);
    const accounts = servers.filter(server => server.source?.catalogId === entry.id).flatMap(server => server.accounts).filter(account => account.canUse && account.status === 'connected');
    if (accounts.length) return <span className="app-status app-status--ok"><span className="app-status__dot" aria-hidden="true" />Connected</span>;
    if (approved) return <span className="app-status app-status--idle"><span className="app-status__dot" aria-hidden="true" />In this Space</span>;
    if (entry.added?.length) return <span className="app-status app-status--wait"><span className="app-status__dot" aria-hidden="true" />Waiting for approval</span>;
    return null;
  }

  return <div className="connect-apps">
    <label className="connect-apps__search"><span aria-hidden="true">⌕</span><span className="mcp-sr">Search apps</span>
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
      <header className="mcp-drawer__head"><ConnectorLogo logo={selected.logo} title={selected.title} /><div><h3>{selected.title}</h3><p>{selected.publisher ?? 'Google'}</p></div><button type="button" className="mcp-drawer__close" onClick={() => setSelected(null)} aria-label="Close app details">×</button></header>
      <p>{selected.summary}</p><div className="mcp-actions">{action(selected)}</div>
      <section className="mcp-drawer__group"><h4>Accounts</h4><p>Connect your own account. You can add more accounts and choose who shares them once the app is in your Space.</p></section>
      <section className="mcp-drawer__group"><h4>Tools</h4><p>Available tools are discovered from the provider when you test a connected account.</p></section>
      {!!selected.scopeLabels?.length && <section className="mcp-drawer__group"><h4>Permissions</h4><ul>{selected.scopeLabels.map(label => <li key={label}>{label}</li>)}</ul></section>}
      <section className="mcp-drawer__group"><h4>Information</h4>{selected.requirement && <p>{selected.requirement}</p>}<a href={selected.docsUrl} target="_blank" rel="noopener noreferrer">Provider documentation ↗</a></section>
    </AppDetail>}
  </div>;
}
