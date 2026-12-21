// @vitest-environment jsdom
/**
 * THE DETAIL VIEW'S STATE PANEL: one state, one next step.
 *
 * The panel never offers a button that cannot work. An app waiting on an
 * administrator says so instead of offering Connect, a member is never shown
 * the server's settings, and the technical half of the view stays folded.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConnectorDrawer } from './ConnectorDrawer';
import { forgetSetup } from './setup-needed';
import type { McpAccount, McpPort, McpServer } from './port';

afterEach(() => { cleanup(); forgetSetup(); vi.restoreAllMocks(); });

const GOOGLE_REFUSAL = 'Google connectors are not configured on this server: set TM8_GOOGLE_OAUTH_CLIENT_ID and TM8_MCP_CLIENT_SECRET_GOOGLE';
const account = (over: Partial<McpAccount> = {}): McpAccount => ({ id: 'acc', label: 'Gmail', accountLabel: 'ada@example.com', canUse: true, canManage: true, status: 'connected', sharing: 'private', scope: 'member', ...over });
function server(over: Partial<McpServer> = {}): McpServer {
  return { id: '11111111-1111-4111-8111-111111111111', version: 1, title: 'Gmail', description: '', transport: 'http', url: 'https://tm8.example/mcp/gmail',
    auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true, accounts: [],
    source: { name: 'Gmail', catalogId: 'google.gmail', firstParty: true, transport: 'http', url: 'https://tm8.example/mcp/gmail', envKeys: [], headerKeys: [], auth: { type: 'oauth2', scopes: [] }, approved: true },
    ...over };
}
function port(over: Partial<McpPort> = {}): McpPort {
  return { catalog: vi.fn(), catalogEntries: vi.fn(async () => []), addFromCatalog: vi.fn(), request: vi.fn(), patch: vi.fn(async () => undefined), register: vi.fn(), update: vi.fn(), remove: vi.fn(),
    importConfig: vi.fn(), importMany: vi.fn(), attach: vi.fn(), detach: vi.fn(), test: vi.fn(async () => ({ ok: true, message: 'ready', tools: [{ name: 'search_threads', description: 'Find conversations.' }] })),
    createKey: vi.fn(), rotateKey: vi.fn(), startOAuth: vi.fn(async () => { throw new Error(GOOGLE_REFUSAL); }),
    share: vi.fn(), revoke: vi.fn(), members: vi.fn(async () => []), ...over } as McpPort;
}
const draw = (row: McpServer, live: McpPort, admin: boolean) => render(
  <ConnectorDrawer server={row} port={live} admin={admin} busy={false} run={async action => { await action(); }} onClose={() => {}} />);

describe('an app that needs server setup', () => {
  it('tells a member in one sentence, with no Connect button and none of the server’s settings', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    draw(server({ canManage: false }), port(), false);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Setup needed');
    expect(alert.textContent).toContain('one-time setup by your server admin');
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(screen.getByText('Needs setup')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/TM8_|not configured on this server|OAuth client/);
    expect(within(alert).queryAllByRole('listitem')).toHaveLength(0);
  });

  it('gives an admin the steps and the setting names, and still no Connect button', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    draw(server(), port(), true);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Copy TM8_GOOGLE_OAUTH_CLIENT_ID' })).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Copy TM8_MCP_CLIENT_SECRET_GOOGLE' })).toBeTruthy();
    expect(within(alert).getByText('Show details')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('remembers it when the view is opened again, and Check again asks the server once more', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    const live = port();
    const first = draw(server(), live, true);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    await screen.findByRole('alert');
    first.unmount();

    draw(server(), live, true);
    // Known already, so it is drawn quietly: nothing is announced and nothing is asked.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Setup needed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).toBeNull();
    expect(live.startOAuth).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(live.startOAuth).toHaveBeenCalledTimes(2));
    await screen.findByRole('alert');
  });
});

describe('states where connecting cannot work yet', () => {
  it('explains an app waiting for approval or switched off instead of offering Connect', () => {
    draw(server({ approved: false, canManage: false, canApprove: false }), port(), false);
    expect(screen.getByText(/An admin needs to approve Gmail/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull();
    cleanup();
    draw(server({ enabled: false, canManage: false }), port(), false);
    expect(screen.getByText('An admin switched this app off.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Connect|Turn on/ })).toBeNull();
  });

  it('never draws a disabled Test connection', () => {
    draw(server(), port(), true);
    expect(screen.queryByRole('button', { name: 'Test connection' })).toBeNull();
  });
});

describe('a connected app', () => {
  it('shows the account once, with Test connection and Disconnect, and names tools in plain words', async () => {
    const live = port();
    draw(server({ accounts: [account()] }), live, true);
    // A first-party app is checked as the view opens (S12).
    expect(await screen.findByText('Search threads')).toBeTruthy();
    expect(screen.getAllByText('ada@example.com')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Disconnect' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Connect Gmail/ })).toBeNull();
    // The tool's own id is kept, one click down.
    expect(screen.getByText('search_threads')).toBeTruthy();
  });

  it('keeps the technical details folded, and the switches worded for people', () => {
    draw(server({ accounts: [account()] }), port(), true);
    const technical = screen.getByRole('region', { name: 'Technical details' });
    expect((technical.querySelector('details') as HTMLDetailsElement).open).toBe(false);
    expect(within(technical).getByText('Tool prefix')).toBeTruthy();
    const who = screen.getByRole('region', { name: 'Who can use it' });
    expect(within(who).getByRole('switch', { name: /On by default for everyone in this Space/ })).toBeTruthy();
    expect(within(who).getByRole('switch', { name: /Available to other AI apps/ })).toBeTruthy();
    expect(screen.getByRole('switch', { name: /Allow sending email/ })).toBeTruthy();
  });

  it('gives a member the same settings to read, not to change', () => {
    draw(server({ canManage: false, accounts: [account()] }), port(), false);
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText('Off by default')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove app' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit configuration' })).toBeNull();
  });
});
