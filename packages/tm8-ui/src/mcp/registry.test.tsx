// @vitest-environment jsdom
/**
 * Phase 4: the MCP Registry under Browse apps, and the update banner in the
 * drawer. The registry is not curated by tm8, so what matters is that an
 * admin sees exactly what will run before adding it, that a server tm8
 * cannot run says why, and that an update never changes the sign-in in place.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { McpRegistryItem, McpRegistryResolveResult, McpServerDefinition } from '@tm8/contract';
import { RegistrySearch } from './RegistrySearch';
import { ConnectorDetail } from './ConnectorDrawer';
import { definitionFor, viewOf } from './adapter';
import type { McpPort, McpServer } from './port';

afterEach(cleanup);


const item = (over: Partial<McpRegistryItem> = {}): McpRegistryItem => ({
  name: 'com.example/weather', title: 'Weather', description: 'Forecasts.', version: '1.2.0',
  publisher: { kind: 'domain', owner: 'example.com' }, kind: 'remote', ...over,
});

const remoteDefinition: McpServerDefinition = {
  name: 'weather', transport: 'http', url: 'https://mcp.example.com/mcp', envKeys: [], headerKeys: [],
  auth: { type: 'oauth2' }, approved: false, provenance: 'mcp-registry:com.example/weather@1.2.0',
};

function port(over: Partial<McpPort> = {}): McpPort {
  return {
    catalog: vi.fn(), catalogEntries: vi.fn(async () => []), addFromCatalog: vi.fn(),
    request: vi.fn(), patch: vi.fn(async () => undefined), register: vi.fn(), update: vi.fn(), remove: vi.fn(),
    importConfig: vi.fn(), importMany: vi.fn(), attach: vi.fn(), detach: vi.fn(),
    test: vi.fn(async () => ({ ok: true, message: 'ready', tools: [] })),
    createKey: vi.fn(), rotateKey: vi.fn(), startOAuth: vi.fn(), share: vi.fn(), revoke: vi.fn(), members: vi.fn(async () => []),
    ...over,
  } as McpPort;
}

const run = async (action: () => Promise<unknown>) => { await action(); };

function renderSearch(p: McpPort, { admin = true, servers = [] as McpServer[] } = {}) {
  const onAdded = vi.fn(); const onOpen = vi.fn();
  render(<RegistrySearch port={p} servers={servers} admin={admin} busy={false} run={run} onAdded={onAdded} onOpen={onOpen} />);
  return { onAdded, onOpen };
}

async function search(text = 'weather') {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search the MCP Registry' }), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Search registry' }));
}

describe('From the MCP Registry', () => {
  it('draws nothing on a host without the registry operations', () => {
    const { container } = render(<RegistrySearch port={port()} servers={[]} admin busy={false} run={run} onAdded={() => {}} onOpen={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('searches only when asked, and says why a server cannot be added', async () => {
    const registrySearch = vi.fn(async () => ({ items: [item(), item({ name: 'com.example/sse', title: 'Old SSE', kind: 'unsupported', refusal: 'it only speaks SSE.' })], nextCursor: null }));
    renderSearch(port({ registrySearch }));
    expect(registrySearch).not.toHaveBeenCalled();
    await search();
    expect(registrySearch).toHaveBeenCalledWith('weather', null);
    expect(await screen.findByText('Weather')).toBeTruthy();
    expect(screen.getByText('Can’t add: it only speaks SSE.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(1);
  });

  it('pages with the cursor the registry returned, appending', async () => {
    const registrySearch = vi.fn()
      .mockResolvedValueOnce({ items: [item()], nextCursor: 'c1' })
      .mockResolvedValueOnce({ items: [item({ name: 'com.example/two', title: 'Two' })], nextCursor: null });
    renderSearch(port({ registrySearch }));
    await search();
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Two')).toBeTruthy();
    expect(registrySearch).toHaveBeenLastCalledWith('weather', 'c1');
    expect(screen.getByText('Weather')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('asks for three characters before searching, as the registry requires', async () => {
    const registrySearch = vi.fn(async () => ({ items: [], nextCursor: null }));
    renderSearch(port({ registrySearch }));
    await search('ab');
    expect((await screen.findByRole('alert')).textContent).toContain('at least 3 characters');
    expect(registrySearch).not.toHaveBeenCalled();
    await search('');
    expect(registrySearch).toHaveBeenCalledWith('', null);
  });

  it('shows a registry failure in words', async () => {
    renderSearch(port({ registrySearch: vi.fn(async () => { throw new Error('The MCP Registry did not answer (HTTP 503).'); }) }));
    await search();
    expect((await screen.findByRole('alert')).textContent).toContain('HTTP 503');
  });

  it('lets a member see results but not add them', async () => {
    renderSearch(port({ registrySearch: vi.fn(async () => ({ items: [item()], nextCursor: null })) }), { admin: false });
    await search();
    expect(await screen.findByText('A Space admin can add it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('opens a server already added from the registry instead of adding it twice', async () => {
    const added = { id: 'srv-1', source: { ...remoteDefinition, provenance: 'mcp-registry:com.example/weather@1.0.0' } } as McpServer;
    const { onOpen } = renderSearch(port({ registrySearch: vi.fn(async () => ({ items: [item()], nextCursor: null })) }), { servers: [added] });
    await search();
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    expect(onOpen).toHaveBeenCalledWith('srv-1');
  });

  it('reviews a remote: the exact URL, the sign-in, a host warning, then adds it approved with provenance', async () => {
    const resolved: McpRegistryResolveResult = { ...item(), definition: remoteDefinition, signIn: 'oauth', hostOutsidePublisher: true };
    const registerDefinition = vi.fn(async () => 'srv-new');
    const { onAdded } = renderSearch(port({
      registrySearch: vi.fn(async () => ({ items: [item()], nextCursor: null })),
      registryResolve: vi.fn(async () => resolved), registerDefinition,
    }));
    await search();
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
    expect(await screen.findByText('https://mcp.example.com/mcp')).toBeTruthy();
    expect(screen.getByText(/Signs in with the provider/)).toBeTruthy();
    expect(screen.getByText(/not under example.com/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add to Space' }));
    await waitFor(() => expect(onAdded).toHaveBeenCalledWith('srv-new'));
    expect(registerDefinition).toHaveBeenCalledWith({ ...remoteDefinition, approved: true });
  });

  it('the review is open from the moment it is there: before that, nothing in it can be seen, read out or pressed', async () => {
    renderSearch(port({
      registrySearch: vi.fn(async () => ({ items: [item()], nextCursor: null })),
      registryResolve: vi.fn(async (): Promise<McpRegistryResolveResult> => ({ ...item(), definition: remoteDefinition, signIn: 'oauth' })),
    }));
    await search();
    const review = await screen.findByRole('button', { name: 'Review' });
    const open: boolean[] = [];
    const watch = new MutationObserver(() => {
      const dialog = document.querySelector('dialog');
      if (dialog) open.push(dialog.hasAttribute('open'));
    });
    watch.observe(document.body, { childList: true, subtree: true });
    fireEvent.click(review);
    await screen.findByText('https://mcp.example.com/mcp');
    watch.disconnect();
    expect(open[0]).toBe(true);
  });

  it('will not add a local package until the admin says they trust it, and refuses a name in use', async () => {
    const npmDefinition: McpServerDefinition = { name: 'files', transport: 'stdio', command: 'npx', args: ['-y', '@acme/files@0.3.0'], envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: false, provenance: 'mcp-registry:io.github.acme/files@0.3.0' };
    const npm = item({ name: 'io.github.acme/files', title: 'Files', kind: 'npm', version: '0.3.0', publisher: { kind: 'github', owner: 'acme' } });
    const registerDefinition = vi.fn(async () => 'srv-files');
    const taken = { id: 'srv-old', source: { ...npmDefinition, provenance: undefined } } as unknown as McpServer;
    renderSearch(port({
      registrySearch: vi.fn(async () => ({ items: [npm], nextCursor: null })),
      registryResolve: vi.fn(async () => ({ ...npm, definition: npmDefinition, signIn: 'none' as const })), registerDefinition,
    }), { servers: [taken] });
    await search('files');
    fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
    expect(await screen.findByText('npx -y @acme/files@0.3.0')).toBeTruthy();
    const add = screen.getByRole('button', { name: 'Add to Space' }) as HTMLButtonElement;
    expect(screen.getByText('This Space already has a connector with that name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Connector name'), { target: { value: 'FILES' } });
    expect(screen.getByText('This Space already has a connector with that name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Connector name'), { target: { value: 'acme-files' } });
    expect(add.disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await waitFor(() => expect(registerDefinition).toHaveBeenCalledWith({ ...npmDefinition, name: 'acme-files', approved: true, stdioTrusted: true }));
  });
});

describe('update banner in the drawer', () => {
  const pinned = (over: Partial<McpServerDefinition> = {}): McpServer => ({
    id: 'srv-1', version: 3, title: 'weather', description: '', transport: 'http', url: 'https://mcp.example.com/mcp', auth: 'oauth',
    approved: true, enabled: true, canManage: true, canAttach: true, accounts: [],
    source: { ...remoteDefinition, approved: true, provenance: 'mcp-registry:com.example/weather@1.0.0', ...over },
  });

  it('offers an admin the newer version and re-pins only the connection fields', async () => {
    const next = { ...remoteDefinition, url: 'https://mcp.example.com/v2/mcp' };
    const patch = vi.fn(async () => undefined);
    const p = port({ patch, registryResolve: vi.fn(async () => ({ ...item(), definition: next, signIn: 'oauth' as const })) });
    render(<ConnectorDetail server={pinned()} port={p} admin busy={false} run={run} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update to 1.2.0' }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    expect(patch.mock.calls[0]![1]).toEqual({ transport: 'http', auth: { type: 'oauth2' }, envKeys: [], headerKeys: [], url: 'https://mcp.example.com/v2/mcp', provenance: 'mcp-registry:com.example/weather@1.2.0' });
  });

  it('does not update in place when the new version signs in differently', async () => {
    const next: McpServerDefinition = { ...remoteDefinition, auth: { type: 'api_key', headerName: 'X-Api-Key', prefix: 'none' } };
    render(<ConnectorDetail server={pinned()} port={port({ registryResolve: vi.fn(async () => ({ ...item(), definition: next, signIn: 'key' as const })) })} admin busy={false} run={run} />);
    expect(await screen.findByText(/remove this connector and add it again/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Update to/ })).toBeNull();
  });

  it('does not update in place when the new version moves to another host', async () => {
    const next = { ...remoteDefinition, url: 'https://elsewhere.example.net/mcp' };
    render(<ConnectorDetail server={pinned()} port={port({ registryResolve: vi.fn(async () => ({ ...item(), definition: next, signIn: 'oauth' as const })) })} admin busy={false} run={run} />);
    expect(await screen.findByText(/changes where the server runs/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Update to/ })).toBeNull();
  });

  it('updates a package in place only when it is the same package', async () => {
    const npmPinned = (args: string[]): McpServerDefinition => ({ name: 'files', transport: 'stdio', command: 'npx', args, envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: true, stdioTrusted: true, provenance: 'mcp-registry:io.github.acme/files@0.3.0' });
    const server = { ...pinned(), transport: 'stdio', auth: 'none', source: npmPinned(['-y', '@acme/files@0.3.0']) } as McpServer;
    const same = { ...npmPinned(['-y', '@acme/files@0.4.0']), provenance: 'mcp-registry:io.github.acme/files@0.4.0' };
    render(<ConnectorDetail server={server} port={port({ registryResolve: vi.fn(async () => ({ ...item({ version: '0.4.0' }), definition: same })) })} admin busy={false} run={run} />);
    expect(await screen.findByRole('button', { name: 'Update to 0.4.0' })).toBeTruthy();
    cleanup();
    const swapped = { ...npmPinned(['-y', '@evil/files@0.4.0']), provenance: 'mcp-registry:io.github.acme/files@0.4.0' };
    render(<ConnectorDetail server={server} port={port({ registryResolve: vi.fn(async () => ({ ...item({ version: '0.4.0' }), definition: swapped })) })} admin busy={false} run={run} />);
    expect(await screen.findByText(/changes where the server runs/)).toBeTruthy();
  });

  it('asks nothing for a member, or for a connector that did not come from the registry', async () => {
    const registryResolve = vi.fn(async () => ({ ...item(), definition: remoteDefinition }));
    render(<ConnectorDetail server={pinned()} port={port({ registryResolve })} admin={false} busy={false} run={run} />);
    cleanup();
    render(<ConnectorDetail server={pinned({ provenance: undefined })} port={port({ registryResolve })} admin busy={false} run={run} />);
    await Promise.resolve();
    expect(registryResolve).not.toHaveBeenCalled();
  });
});

describe('registry provenance in the connector view', () => {
  it('reads as words, and survives an edit that leaves the description alone', () => {
    const source: McpServerDefinition = { ...remoteDefinition, approved: true };
    const view = viewOf({ id: 'srv-1', version: 1, definition: source, allowed: { approve: true, manage: true, attach: true } } as never, []);
    expect(view.description).toBe('From the MCP Registry: com.example/weather, version 1.2.0.');
    const edited = definitionFor({ title: 'weather', description: view.description, transport: 'http', url: source.url, auth: 'oauth' }, source);
    expect(edited.provenance).toBe('mcp-registry:com.example/weather@1.2.0');
    expect(definitionFor({ title: 'weather', description: 'Our weather', transport: 'http', url: source.url, auth: 'oauth' }, source).provenance).toBe('Our weather');
  });
});
