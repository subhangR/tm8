// @vitest-environment jsdom
/** The connectors of a start: what the picker tells its host, and what it draws where the host's row opens. */
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { McpProvider } from './context';
import { McpPicker, usePickerGate } from './McpPicker';
import type { McpAccount, McpCatalog, McpPort, McpSelection, McpServer } from './port';
afterEach(cleanup);

const mine: McpAccount = { id: 'work', label: 'Work', ownerId: 'me', canUse: true, canManage: true, status: 'connected', sharing: 'private' };
const server = (over: Partial<McpServer> & { id: string; title: string }): McpServer => ({
  version: 1, description: '', transport: 'http', url: `https://${over.id}.example/mcp`, auth: 'oauth',
  approved: true, enabled: true, canManage: false, canAttach: true, accounts: [], ...over,
});
/** Notion is on by default with the viewer's own account; Docs needs none; Figma is not connected. */
const catalog = (): McpCatalog => ({ canRegister: false, canAttach: true, defaults: [{ serverId: 'notion' }], servers: [
  server({ id: 'notion', title: 'Notion', source: { catalogId: 'notion' } as McpServer['source'], accounts: [mine] }),
  server({ id: 'docs', title: 'Docs', auth: 'none' }),
  server({ id: 'figma', title: 'Figma' }),
] });
const portFor = (read: McpPort['catalog']): McpPort => ({ catalog: vi.fn(read) } as unknown as McpPort);

function Launch({ port, targetId = 'task', onReady = vi.fn(), onCount = vi.fn(), onChange = vi.fn(), initial }: {
  port: McpPort; targetId?: string; onReady?(ready: boolean): void; onCount?(count: number | null): void;
  onChange?(value: McpSelection[] | undefined): void; initial?: McpSelection[];
}) {
  const [value, setValue] = useState<McpSelection[] | undefined>(initial);
  return <McpProvider port={port}>
    <McpPicker {...(targetId ? { targetId } : {})} value={value} onReady={onReady} onCount={onCount}
      onChange={next => { onChange(next); setValue(next); }} />
  </McpProvider>;
}
const switchOf = (id: string) => screen.getByTestId(`mcp-picker-toggles-switch-${id}`) as HTMLInputElement;
const listed = () => screen.findByTestId('mcp-picker-toggles');

describe('an explicit pick before the first read answers', () => {
  function Headless({ port, value, onReady }: { port: McpPort; value: McpSelection[] | undefined; onReady(ready: boolean, problem: string | null): void }) {
    return <McpProvider port={port}><McpPicker headless targetId="task" value={value} onChange={vi.fn()} onReady={onReady} /></McpProvider>;
  }

  it('is held on a headless picker until the catalog answers, then judged', async () => {
    let answer!: (catalog: McpCatalog) => void;
    const onReady = vi.fn();
    render(<Headless port={portFor(() => new Promise<McpCatalog>(resolve => { answer = resolve; }))} value={[{ serverId: 'gone' }]} onReady={onReady} />);
    expect(onReady).toHaveBeenLastCalledWith(false, 'Checking connectors…');
    await act(async () => { answer(catalog()); });
    expect(onReady).toHaveBeenLastCalledWith(false, 'A connector that was picked here no longer exists. Go back to the usual ones.');
  });

  it('never holds an untouched or empty selection, and a failed read ends the wait', async () => {
    const pending = portFor(() => new Promise<McpCatalog>(() => {}));
    const untouched = vi.fn(), empty = vi.fn(), failed = vi.fn();
    render(<Headless port={pending} value={undefined} onReady={untouched} />);
    render(<Headless port={pending} value={[]} onReady={empty} />);
    render(<Headless port={portFor(() => Promise.reject(new Error('down')))} value={[{ serverId: 'notion' }]} onReady={failed} />);
    expect(untouched).toHaveBeenLastCalledWith(true, null);
    expect(empty).toHaveBeenLastCalledWith(true, null);
    await waitFor(() => expect(failed).toHaveBeenLastCalledWith(true, null));
  });

  it('a list that is folded away still says how many are on, and draws nothing', async () => {
    const onCount = vi.fn();
    const { container } = render(<McpProvider port={portFor(async () => catalog())}>
      <McpPicker headless targetId="task" value={undefined} onChange={vi.fn()} onCount={onCount} />
    </McpProvider>);
    expect(onCount).toHaveBeenLastCalledWith(null);
    await waitFor(() => expect(onCount).toHaveBeenLastCalledWith(1));
    expect(container.textContent).toBe('');
  });
});

describe('what the row of a start opens', () => {
  it('is the list itself: no frame, no title and no second fold', async () => {
    const { container } = render(<Launch port={portFor(async () => catalog())} />);
    const list = await listed();
    expect(container.firstElementChild).toBe(list);
    expect(container.querySelector('fieldset, legend, details, summary')).toBeNull();
    expect(within(list).getAllByRole('switch').map(one => one.getAttribute('aria-label'))).toEqual(['Notion', 'Docs', 'Figma']);
  });

  it('says that the space has none, and where they come from', async () => {
    const data = catalog(); data.servers = []; data.defaults = [];
    const onCount = vi.fn(), onReady = vi.fn();
    render(<Launch port={portFor(async () => data)} onCount={onCount} onReady={onReady} />);
    expect((await screen.findByTestId('mcp-picker-toggles-empty')).textContent).toBe('This space has no connectors yet. See what there is');
    expect(onCount).toHaveBeenLastCalledWith(0); expect(onReady).toHaveBeenLastCalledWith(true, null);
  });

  it('is one quiet line while the first read is in flight, and never holds the start', () => {
    const onCount = vi.fn(), onReady = vi.fn();
    render(<Launch port={portFor(() => new Promise<McpCatalog>(() => {}))} onCount={onCount} onReady={onReady} />);
    expect(screen.getByRole('status').textContent).toBe('Reading the connectors');
    expect(onReady).toHaveBeenLastCalledWith(true, null); expect(onCount).toHaveBeenLastCalledWith(null);
  });

  it('says that they could not be read, that it can start all the same, and reads them again', async () => {
    const onReady = vi.fn(); const port = portFor(() => Promise.reject(new Error('token=secret-value')));
    render(<Launch port={port} onReady={onReady} />);
    const said = await screen.findByRole('alert');
    expect(said.textContent).toBe('The connectors could not be read. You can still start. The agent then gets the ones this space usually gives.Try again');
    expect(onReady).toHaveBeenLastCalledWith(true, null);
    fireEvent.click(within(said).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(port.catalog).toHaveBeenCalledTimes(2));
  });

  it('says why there is no list: nobody is chosen yet, or this person may not choose', async () => {
    const closed = { ...catalog(), canAttach: false, defaults: [] };
    const onCount = vi.fn();
    const { unmount } = render(<Launch port={portFor(async () => closed)} targetId="" onCount={onCount} />);
    expect((await screen.findByTestId('mcp-picker-closed')).textContent).toBe('The connectors depend on who does it. Choose a teammate, and they are listed here.');
    expect(onCount).toHaveBeenLastCalledWith(null);
    unmount();
    render(<Launch port={portFor(async () => closed)} />);
    expect((await screen.findByTestId('mcp-picker-closed')).textContent).toBe('You cannot choose connectors here.');
  });

  it('counts what the agent gets, and switches from what is on by itself, never from an empty list', async () => {
    const onChange = vi.fn(), onCount = vi.fn();
    render(<Launch port={portFor(async () => catalog())} onChange={onChange} onCount={onCount} />);
    await listed();
    expect(onChange).not.toHaveBeenCalled();
    expect(switchOf('notion').checked).toBe(true);
    expect(onCount).toHaveBeenLastCalledWith(1);
    fireEvent.click(switchOf('docs'));
    expect(onChange).toHaveBeenLastCalledWith([{ serverId: 'notion' }, { serverId: 'docs' }]);
    expect(onCount).toHaveBeenLastCalledWith(2);
    fireEvent.click(switchOf('notion'));
    fireEvent.click(switchOf('docs'));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(onCount).toHaveBeenLastCalledWith(0);
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual ones' }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(onCount).toHaveBeenLastCalledWith(1);
  });

  it('shows the ones that wait for an admin, and counts none of them', async () => {
    // As the server sends it: an unapproved connector is never attachable.
    const data = catalog(); data.defaults = [];
    data.servers = [server({ id: 'linear', title: 'Linear', approved: false, canAttach: false }), server({ id: 'jira', title: 'Jira', enabled: false, canAttach: false })];
    const onCount = vi.fn(), onReady = vi.fn();
    render(<Launch port={portFor(async () => data)} onCount={onCount} onReady={onReady} />);
    const list = await listed();
    expect(within(list).getByText('Waits for an admin')).toBeTruthy();
    expect(within(list).getByText('Switched off by an admin')).toBeTruthy();
    expect(switchOf('linear').disabled && switchOf('jira').disabled).toBe(true);
    expect(onCount).toHaveBeenLastCalledWith(0); expect(onReady).toHaveBeenLastCalledWith(true, null);
  });

  it('holds the start only for a pick with no account the server will open', async () => {
    const data = catalog();
    data.servers[2]!.accounts = [{ id: 'shared', label: 'Team Figma', ownerId: 'them', canUse: true, canManage: false, status: 'connected', sharing: 'members' }];
    const onReady = vi.fn(); render(<Launch port={portFor(async () => data)} onReady={onReady} />);
    await listed();
    fireEvent.click(switchOf('figma'));
    expect(onReady).toHaveBeenLastCalledWith(false, 'Choose an account for Figma: a connection shared with you is used only when you pick it.');
    expect(screen.getByRole('alert').textContent).toBe('Choose an account for Figma: a connection shared with you is used only when you pick it.');
    fireEvent.change(screen.getByRole('combobox', { name: 'Account for Figma' }), { target: { value: 'shared' } });
    expect(onReady).toHaveBeenLastCalledWith(true, null);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('one that is on by itself and whose access broke neither holds the start nor counts', async () => {
    const data = catalog(); data.servers[0]!.accounts = [{ ...mine, status: 'needs_reconnect', canUse: false }];
    const onReady = vi.fn(), onCount = vi.fn(); render(<Launch port={portFor(async () => data)} onReady={onReady} onCount={onCount} />);
    const list = await listed();
    expect(within(list).getByText('It is on here, but the agent goes without it.')).toBeTruthy();
    // A default is the server's to skip (§7.3).
    expect(onReady).toHaveBeenLastCalledWith(true, null);
    expect(onCount).toHaveBeenLastCalledWith(0);
  });

  it('is there at once when it is opened again, and then read anew', async () => {
    let answer = catalog();
    let release: (value: McpCatalog) => void = () => {};
    const port = portFor(() => new Promise<McpCatalog>(resolve => { release = resolve; }));
    const first = render(<Launch port={port} />);
    await act(async () => { release(answer); });
    await listed();
    first.unmount();

    const onCount = vi.fn();
    render(<Launch port={port} onCount={onCount} />);
    // First frame: the list, not the line that says it is being read, while the second read is in flight.
    expect(switchOf('notion')).toBeTruthy();
    expect(onCount).toHaveBeenCalledWith(1);
    expect(port.catalog).toHaveBeenCalledTimes(2);
    answer = catalog(); answer.servers = answer.servers.filter(s => s.id !== 'docs');
    await act(async () => { release(answer); });
    await waitFor(() => expect(screen.queryByTestId('mcp-picker-toggles-switch-docs')).toBeNull());
    cleanup();

    // Another task is another scope: its defaults are not this one's.
    render(<Launch port={port} targetId="other-task" />);
    expect(screen.getByTestId('mcp-picker-loading')).toBeTruthy();
  });

  it('is there at once even when it was shut before the first read landed', async () => {
    let release: (value: McpCatalog) => void = () => {};
    const port = portFor(() => new Promise<McpCatalog>(resolve => { release = resolve; }));
    render(<Launch port={port} />).unmount();
    await act(async () => { release(catalog()); });
    render(<Launch port={port} />);
    expect(switchOf('notion')).toBeTruthy();
  });

  it('keeps the list when a later read fails, says so over it, and keeps counting', async () => {
    let fail = false;
    const port = portFor(async () => { if (fail) throw new Error('down'); return catalog(); });
    const onCount = vi.fn();
    render(<Launch port={port} onCount={onCount} />);
    await listed();
    fail = true;
    // Window focus is the provider's refresh: the catalog is read again, and fails.
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect((await screen.findByRole('alert')).textContent).toBe('This list could not be read again and may be out of date.Try again');
    expect(switchOf('notion')).toBeTruthy();
    expect(onCount).toHaveBeenLastCalledWith(1);
    expect(port.catalog).toHaveBeenCalledTimes(2);
  });

  it('hands the host the gate’s own sentence for every pick bind would refuse', async () => {
    const data = catalog(); data.servers[1] = { ...data.servers[1]!, approved: false, canAttach: false };
    const port = portFor(async () => data);
    function Host() {
      const [value, setValue] = useState<McpSelection[] | undefined>([{ serverId: 'docs' }]);
      const [gate, onReady] = usePickerGate();
      return <McpProvider port={port}>
        <McpPicker targetId="task" value={value} onChange={setValue} onReady={onReady} />
        <p data-testid="host-refusal">{gate.problem ?? 'ready'}</p>
      </McpProvider>;
    }
    render(<Host />);
    await waitFor(() => expect(screen.getByTestId('host-refusal').textContent).toBe('Docs still waits for an admin. Switch it off here.'));
    // It is ON, so its switch can be moved whatever its state — and then the host is ready.
    fireEvent.click(switchOf('docs'));
    expect(screen.getByTestId('host-refusal').textContent).toBe('ready');
  });

  it('offers the account control for a dead pin, and Choose for me unpins it', async () => {
    const data = catalog();
    data.servers[0]!.accounts = [{ ...mine, status: 'revoked', canUse: false }, { id: 'team', label: 'Team', canUse: true, canManage: false, status: 'connected', sharing: 'space' }];
    const onChange = vi.fn(), onReady = vi.fn();
    render(<Launch port={portFor(async () => data)} initial={[{ serverId: 'notion', credentialId: 'work' }]} onChange={onChange} onReady={onReady} />);
    const select = await screen.findByRole('combobox', { name: 'Account for Notion' }) as HTMLSelectElement;
    // The value names an option that exists: the dead account, drawn as such.
    expect(select.value).toBe('work');
    expect(within(select).getByRole('option', { name: 'Work (connection lost)' })).toBeTruthy();
    expect(onReady).toHaveBeenLastCalledWith(false, 'Choose a connected account for Notion.');
    fireEvent.change(select, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith([{ serverId: 'notion' }]);
    expect(onReady).toHaveBeenLastCalledWith(true, null);
  });

  it('a pick whose connector is gone can be taken back, also where the space has none left', async () => {
    const data = catalog(); data.servers = []; data.defaults = [];
    const onReady = vi.fn(), onChange = vi.fn();
    render(<Launch port={portFor(async () => data)} initial={[{ serverId: 'gone' }]} onReady={onReady} onChange={onChange} />);
    const gone = 'A connector that was picked here no longer exists. Go back to the usual ones.';
    expect((await screen.findByRole('alert')).textContent).toBe(gone);
    expect(onReady).toHaveBeenLastCalledWith(false, gone);
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual ones' }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(onReady).toHaveBeenLastCalledWith(true, null);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
