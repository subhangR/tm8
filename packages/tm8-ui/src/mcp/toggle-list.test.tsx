// @vitest-environment jsdom
/** The one list of connectors: what it says about each of them, in words, and what a press does. */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectorToggleList } from './ConnectorToggleList';
import type { McpAccount, McpCatalog, McpSelection, McpServer } from './port';
import type { ConnectorStatus } from './row-model';

afterEach(cleanup);

const mine: McpAccount = { id: 'work', label: 'ada@example.com', ownerId: 'me', canUse: true, canManage: true, status: 'connected', sharing: 'private' };
const server = (over: Partial<McpServer> = {}): McpServer => ({
  id: 'wiki', title: 'Wiki', version: 1, description: 'Reads the pages', transport: 'http', url: 'https://wiki.example/mcp', auth: 'oauth',
  approved: true, enabled: true, canApprove: true, canManage: true, canAttach: true, accounts: [mine], ...over,
});
const broken = (status: string) => server({ accounts: [{ ...mine, status, canUse: false }] });
const catalog = (...servers: McpServer[]): McpCatalog => ({ canRegister: true, canAttach: true, defaults: [], servers });
const list = (one: McpServer, value?: McpSelection[], onChange = vi.fn()) => {
  render(<ConnectorToggleList catalog={catalog(one)} value={value} onChange={onChange} testId="list" />);
  return onChange;
};

/** Every status a row can have: how to come to it, its words, whether its lamp is red, and the way out. */
const STATES: [ConnectorStatus, McpServer, string, boolean, string | null][] = [
  ['ready', server(), 'Ready', false, null],
  ['credential_required', server({ accounts: [] }), 'Not connected', false, 'Connect Wiki'],
  ['credential_expired', broken('credential_expired'), 'Access has run out', true, 'Connect Wiki again'],
  ['credential_revoked', broken('revoked'), 'Access was taken back', true, 'Connect Wiki again'],
  ['needs_reconnect', broken('needs_reconnect'), 'Connection lost', true, 'Connect Wiki again'],
  ['credential_definition_changed', broken('credential_definition_changed'), 'Settings have changed', true, 'Connect Wiki again'],
  ['not_approved', server({ approved: false, canAttach: false }), 'Waits for an admin', false, 'Approve Wiki'],
  ['disabled', server({ enabled: false, canAttach: false }), 'Switched off by an admin', false, null],
  ['stdio_not_trusted', server({ transport: 'stdio', auth: 'none', accounts: [] }), 'Not allowed on this server yet', false, 'Settings of Wiki'],
  ['server_unavailable', server({ health: { ready: false, reason: 'server_unavailable', tools: [] } as unknown as McpServer['health'] }), 'Does not answer', true, 'Test Wiki'],
];

describe('how a connector stands', () => {
  it.each(STATES)('%s: in words, without a sign, with one way out', (status, one, words, red, wayOut) => {
    list(one);
    const row = screen.getByTestId('list-row');
    expect(row.getAttribute('data-status')).toBe(status);
    // A reader hears it with the switch; on the screen only what is not ready says so.
    expect(screen.getByRole('switch', { name: 'Wiki' }).getAttribute('aria-description')).toBe(words);
    const mark = row.querySelector('.kit-state');
    expect(mark?.textContent ?? null).toBe(status === 'ready' ? null : words);
    expect(mark?.getAttribute('data-tone') === 'trouble').toBe(red);
    expect(within(row).queryByRole('link')?.getAttribute('aria-label') ?? null).toBe(wayOut);
    expect(row.textContent).not.toMatch(/[●○⚠⏳⛔⦸—]|\bnode\b|revoked|approval/);
  });

  it('one that is not open to this person is not in the list at all', () => {
    list(server({ canAttach: false }));
    expect(screen.getByTestId('list-empty').textContent).toBe('This space has no connectors yet. See what there is');
  });

  it('what only an admin can do is said to everybody else, not offered', () => {
    list(server({ approved: false, canAttach: false, canApprove: false }));
    expect(within(screen.getByTestId('list-row')).queryByRole('link')).toBeNull();
    cleanup();
    list(server({ transport: 'stdio', auth: 'none', accounts: [], canManage: false }));
    expect(screen.getByTestId('list-row').textContent).toContain('An admin can allow it.');
  });

  it('one that is on and cannot be opened says that the agent goes without it', () => {
    list(broken('needs_reconnect'), [{ serverId: 'wiki' }]);
    expect(screen.getByTestId('list-row').textContent).toContain('It is on, but the agent goes without it until then.');
  });
});

describe('whose choice it is', () => {
  const says = () => screen.getByTestId('list-using').textContent;
  it('in one line: the space’s, your own, or none', () => {
    list(server());
    expect(says()).toBe('This space switched none on.');
    cleanup();
    render(<ConnectorToggleList catalog={{ ...catalog(server()), defaults: [{ serverId: 'wiki' }] }} value={undefined} testId="list" />);
    expect(says()).toBe('Switched on by this space.');
    cleanup();
    list(server(), [{ serverId: 'wiki' }]);
    expect(says()).toBe('Your own choice.');
    cleanup();
    list(server(), []);
    expect(says()).toBe('All are off. The agent works without connectors.');
  });

  it('a press on the name turns it on, and one press goes back to the usual ones', () => {
    const picked = list(server());
    fireEvent.click(screen.getByText('Wiki'));
    expect(picked).toHaveBeenLastCalledWith([{ serverId: 'wiki' }]);
    cleanup();
    const back = list(server(), []);
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual ones' }));
    expect(back).toHaveBeenLastCalledWith(undefined);
  });

  it('says whose account it opens, and offers the others', () => {
    const team: McpAccount = { ...mine, id: 'team', label: 'Team', ownerId: 'them', canManage: false, sharing: 'members' };
    list(server({ accounts: [mine, team] }), [{ serverId: 'wiki' }]);
    const line = screen.getByRole('combobox', { name: 'Account for Wiki' }).parentElement!;
    expect(line.textContent).toContain('Yours');
    cleanup();
    list(server({ accounts: [mine, team] }), [{ serverId: 'wiki', credentialId: 'team' }]);
    expect(screen.getByRole('combobox', { name: 'Account for Wiki' }).parentElement!.textContent).toContain('Shared with you');
  });
});

it('a name is looked for only once there are more than a few', () => {
  const many = (count: number) => catalog(...Array.from({ length: count }, (_, n) => server({ id: `c${String(n)}`, title: `Connector ${String(n)}` })));
  const { rerender } = render(<ConnectorToggleList catalog={many(6)} value={undefined} filterable testId="list" />);
  expect(screen.queryByTestId('list-filter')).toBeNull();
  rerender(<ConnectorToggleList catalog={many(7)} value={undefined} filterable testId="list" />);
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find a connector' }), { target: { value: 'zzz' } });
  expect(screen.getByTestId('list-nomatch').textContent).toBe('No connector is called “zzz”.');
});
