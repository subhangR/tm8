import { useState, type FormEvent } from 'react';
import { mcpServerKey, parseRegistryProvenance, type McpRegistryItem, type McpRegistryResolveResult, type McpServerDefinition } from '@tm8/contract';
import { AppDetail } from './AppDetail';
import { SearchMark } from './AppCatalog';
import type { McpPort, McpServer } from './port';

/** The definition's own name rule (contract `Name`), checked before the server refuses it. */
const NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/;

const KIND_LABEL: Record<McpRegistryItem['kind'], string> = {
  remote: 'Online service',
  npm: 'Runs on this server (npm package)',
  pypi: 'Runs on this server (Python package)',
  unsupported: 'Not supported',
};

function publisherLabel(item: McpRegistryItem): string {
  if (!item.publisher) return 'Unknown publisher';
  return item.publisher.kind === 'github' ? `github.com/${item.publisher.owner}` : item.publisher.owner;
}

const SIGN_IN: Record<NonNullable<McpRegistryResolveResult['signIn']>, string> = {
  key: 'Needs an API key. You add it after the server is in this Space.',
  oauth: 'Signs in with the provider’s own sign-in page.',
  none: 'Needs no sign-in.',
  unknown: 'tm8 could not tell whether it needs a sign-in. Add it and test the connection.',
};

/** What will actually run or be called, exactly as it will be stored. */
function target(definition: McpServerDefinition): string {
  return definition.transport === 'http' ? definition.url ?? '' : [definition.command, ...(definition.args ?? [])].join(' ');
}

/**
 * Phase 4: servers from the official MCP Registry, searched live through
 * tm8. Nothing here is curated by tm8, so the review step shows exactly
 * what will be called or run before an admin adds it.
 */
export function RegistrySearch({ port, servers, admin, busy, run, onAdded, onOpen }: {
  port: McpPort; servers: McpServer[]; admin: boolean; busy: boolean;
  run(action: () => Promise<unknown>, success: string): Promise<unknown>;
  onAdded(serverId: string): void; onOpen(serverId: string): void;
}) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<McpRegistryItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<McpRegistryResolveResult | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [trusted, setTrusted] = useState(false);

  if (!port.registrySearch) return null;

  /** Registry name → the connector already added from it, by provenance. */
  const added = new Map(servers.flatMap(server => {
    const pinned = parseRegistryProvenance(server.source?.provenance);
    return pinned ? [[pinned.name, server.id] as const] : [];
  }));
  /** The server refuses a clash on the normalised key (Foo-Bar against foo_bar), so the check is on that. */
  const takenKeys = new Set(servers.flatMap(server => server.source ? [mcpServerKey(server.source)] : []));

  async function load(next: string | null) {
    setLoading(true); setError(null);
    try {
      const page = await port.registrySearch!(query.trim(), next);
      setItems(previous => next && previous ? [...previous, ...page.items] : page.items);
      setCursor(page.nextCursor);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The MCP Registry did not answer.');
    } finally { setLoading(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    // The registry refuses a search shorter than three characters.
    if (text && text.length < 3) { setError('Search for at least 3 characters, or leave the search empty to list recent servers.'); return; }
    void load(null);
  }

  async function open(item: McpRegistryItem) {
    if (!port.registryResolve) return;
    setReviewing(item.name); setError(null);
    try {
      const resolved = await port.registryResolve(item.name);
      setReview(resolved); setTrusted(false);
      setName(resolved.definition?.name ?? '');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not read ${item.name} from the registry.`);
    } finally { setReviewing(null); }
  }

  const definition = review?.definition;
  const stdio = definition?.transport === 'stdio';
  const nameProblem = !definition ? null
    : !NAME.test(name) ? 'Use letters, numbers, - and _, starting with a letter.'
    : takenKeys.has(mcpServerKey({ name })) ? 'This Space already has a connector with that name.'
    : null;
  const canAdd = !!definition && !!port.registerDefinition && !nameProblem && (!stdio || trusted) && !busy;

  function add() {
    if (!review || !definition || !canAdd) return;
    const chosen: McpServerDefinition = { ...definition, name, approved: true, ...(stdio ? { stdioTrusted: true } : {}) };
    void run(async () => {
      const serverId = await port.registerDefinition!(chosen);
      setReview(null);
      onAdded(serverId);
    }, `${review.title} added to this Space.`);
  }

  // Folded by default: the catalog above covers what most people want, and a
  // community registry is where an admin goes looking for something specific.
  return <details className="connect-registry">
    <summary><span id="connect-registry-title">More apps from the community</span><small>Listed in the public MCP Registry. tm8 has not reviewed them.</small></summary>
    <form className="connect-registry__search" role="search" onSubmit={submit}>
      <label className="connect-apps__search"><SearchMark /><span className="mcp-sr">Search the MCP Registry</span>
        <input type="search" placeholder="Search community apps" maxLength={100} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <button type="submit" className="app-btn" aria-label="Search registry" disabled={loading}>{loading && !items ? 'Searching…' : 'Search'}</button>
    </form>
    {error && <p role="alert" className="mcp-error">{error}</p>}
    {items && items.length === 0 && <p className="mcp-note">No apps match that search.</p>}
    {items && items.length > 0 && <ul className="connect-registry__list">{items.map(item => {
      const existing = added.get(item.name);
      return <li key={item.name} className="connect-registry__row">
        <div className="connect-registry__what">
          <strong>{item.title}</strong>
          <small title={`${item.name}, version ${item.version}`}>{publisherLabel(item)} · {KIND_LABEL[item.kind]}</small>
          {item.description && <p>{item.description}</p>}
          {item.refusal && <p className="mcp-note">Can’t add: {item.refusal}</p>}
        </div>
        <div className="connect-registry__act">
          {existing ? <button type="button" className="app-btn app-btn--quiet" onClick={() => onOpen(existing)}>Open</button>
            : item.refusal ? null
            : admin ? <button type="button" className="app-btn" disabled={busy || reviewing !== null} onClick={() => void open(item)}>{reviewing === item.name ? 'Reading…' : 'Review'}</button>
            : <span className="mcp-note">A Space admin can add it.</span>}
        </div>
      </li>;
    })}</ul>}
    {cursor && <button type="button" className="app-btn connect-registry__more" disabled={loading} onClick={() => void load(cursor)}>{loading ? 'Loading…' : 'Show more'}</button>}

    {review && <AppDetail label={`Review ${review.title}`} onClose={() => setReview(null)}>
      <header className="app-detail__head"><div className="app-detail__name"><h3>{review.title}</h3><p>{publisherLabel(review)} · version {review.version}</p></div>
        <button type="button" className="mcp-drawer__close" onClick={() => setReview(null)} aria-label="Close review">×</button></header>
      <div className="app-about">
      {review.description && <p className="app-about__summary">{review.description}</p>}
      {!definition && <p role="alert" className="mcp-banner mcp-banner--warn">Can’t add: {review.refusal ?? 'tm8 cannot run this server.'}</p>}
      {definition && <>
        <section><h4>{stdio ? 'Runs this command on the server' : 'Connects to'}</h4>
          <pre className="connect-registry__target"><code>{target(definition)}</code></pre>
          {review.hostOutsidePublisher && <p role="status" className="mcp-banner mcp-banner--warn">
            This address is not under {publisherLabel(review)}, the publisher the registry verified. Add it only if you trust that host.</p>}
        </section>
        <section><h4>Sign-in</h4><p>{SIGN_IN[review.signIn ?? 'unknown']}</p></section>
        <section><label className="connect-registry__name">Connector name
          <input value={name} maxLength={80} onChange={event => setName(event.target.value)} aria-invalid={!!nameProblem} aria-describedby={nameProblem ? 'connect-registry-name-problem' : undefined} />
        </label>{nameProblem && <p id="connect-registry-name-problem" className="mcp-note" role="alert">{nameProblem}</p>}</section>
        {stdio && <label className="connect-registry__trust"><input type="checkbox" checked={trusted} onChange={event => setTrusted(event.target.checked)} />
          I trust this package. It runs on this machine with tm8’s access.</label>}
      </>}
      <div className="mcp-actions">
        {definition && <button type="button" className="app-btn app-btn--primary" disabled={!canAdd} onClick={add}>Add to Space</button>}
        <button type="button" className="app-btn app-btn--quiet" onClick={() => setReview(null)}>Cancel</button>
      </div>
      </div>
    </AppDetail>}
  </details>;
}
