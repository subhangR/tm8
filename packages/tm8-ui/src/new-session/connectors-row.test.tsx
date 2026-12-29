// @vitest-environment jsdom
/** THE CONNECTORS OF A START, in the card over a task: the row says how many are on while it is shut, and a pick that cannot be sent holds Start with a reason. */
import { act, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { McpProvider } from '../mcp/context';
import type { McpCatalog, McpPort, McpServer } from '../mcp/port';
import { writeDraft } from './launch-draft';
import { renderPopup } from './launch-test-kit';

beforeEach(() => { localStorage.clear(); });

const connector = (id: string, title: string, over: Partial<McpServer> = {}): McpServer => ({
  id, title, version: 1, description: '', transport: 'http', url: `https://${id}.example/mcp`, auth: 'none',
  approved: true, enabled: true, canManage: true, canAttach: true, accounts: [], ...over,
});
const CATALOG: McpCatalog = { canRegister: true, canAttach: true, defaults: [{ serverId: 'docs' }], servers: [connector('docs', 'Docs'), connector('wiki', 'Wiki')] };
const popup = (read: () => Promise<McpCatalog>) =>
  renderPopup({}, (card) => <McpProvider port={{ catalog: vi.fn(read) } as unknown as McpPort}>{card}</McpProvider>);
const rowOf = (view: ReturnType<typeof popup>) => view.getByTestId('nsx-connectors-row');

describe('the row of the connectors', () => {
  it('says how many are on, opens the list itself, and goes on saying it when it is shut', async () => {
    const view = popup(async () => structuredClone(CATALOG));
    fireEvent.click(view.getByTestId('nsx-dots'));
    await waitFor(() => expect(rowOf(view).textContent).toBe('Connectors1 on'));
    fireEvent.click(rowOf(view));
    fireEvent.click(await view.findByRole('switch', { name: 'Wiki' }));
    expect(rowOf(view).textContent).toBe('Connectors2 on');
    fireEvent.click(view.getByRole('button', { name: 'Turn all off' }));
    expect(rowOf(view).textContent).toBe('ConnectorsNone on');
    fireEvent.click(rowOf(view));
    expect(view.queryByTestId('nsx-connectors-menu')).toBeNull();
    expect(rowOf(view).textContent).toBe('ConnectorsNone on');
    expect((await view.spawn()).mcpSelections).toEqual([]);
  });

  it('a pick that is still looked up holds Start on the button alone, and lets it go also when the row was shut meanwhile', async () => {
    writeDraft('task-9', { notes: '', mcpSelections: [{ serverId: 'docs' }] });
    const answers: ((catalog: McpCatalog) => void)[] = [];
    const view = popup(() => new Promise((resolve) => { answers.push(resolve); }));
    await view.ready();
    expect(view.held()).toBe('Checking connectors…');
    expect(view.queryByRole('alert')).toBeNull();
    fireEvent.click(view.getByTestId('nsx-dots'));
    fireEvent.click(rowOf(view));
    fireEvent.click(rowOf(view));
    await act(async () => { for (const answer of answers) answer(structuredClone(CATALOG)); });
    expect(view.held()).toBeNull();
    expect((await view.spawn()).mcpSelections).toEqual([{ serverId: 'docs' }]);
  });

  it('a pick that the server would refuse says so before the start, without the row ever being opened', async () => {
    writeDraft('task-9', { notes: '', mcpSelections: [{ serverId: 'wiki' }] });
    const view = popup(async () => ({ ...CATALOG, servers: [connector('docs', 'Docs'), connector('wiki', 'Wiki', { approved: false, canAttach: false })] }));
    await view.ready();
    await waitFor(() => expect(view.held()).toBe('Wiki still waits for an admin. Switch it off here.'));
  });
});
