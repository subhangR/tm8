// @vitest-environment jsdom
/**
 * CONNECT APPS: one card, one status, one action.
 *
 * The card's words are decided in `app-card.ts` and the alert's in `errors.ts`,
 * so most of this is asserted without rendering. The rendered half proves the
 * two things a pure test cannot: that Connect on a card starts the sign-in in
 * the same click, and that a failure is said on the card, in authored words,
 * with the technical half kept from a member.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { appCardState, attentionFirst, displayName, isTechnicalText, plainSummary, technicalNote } from './app-card';
import { ConnectorsTable } from './ConnectorsTable';
import { McpProvider } from './context';
import { connectFailure, failureCopyables, failureTitle } from './errors';
import type { McpAccount, McpPort, McpServer } from './port';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const NOISE = 'Dart SDK 3.9.2 MCP server, sha256:9f2c1e77ab04d1c5e8f0a3b6c7d8e9f0, npx -y @dart-lang/mcp@0.4.1 --stdio, /srv/tm8/tools/dart/bin, task id 7f3a9c12';
const GOOGLE_REFUSAL = 'Google connectors are not configured on this server: set TM8_GOOGLE_OAUTH_CLIENT_ID and TM8_MCP_CLIENT_SECRET_GOOGLE';

const account = (over: Partial<McpAccount> = {}): McpAccount => ({ id: 'acc', label: 'Work', accountLabel: 'ada@example.com', canUse: true, canManage: true, status: 'connected', sharing: 'private', scope: 'member', ...over });
function server(over: Partial<McpServer> = {}): McpServer {
  return { id: '11111111-1111-4111-8111-111111111111', version: 1, title: 'Gmail', description: '', transport: 'http', url: 'https://tm8.example/mcp/gmail',
    auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true, accounts: [], ...over };
}
function port(over: Partial<McpPort> = {}): McpPort {
  return { catalog: vi.fn(), catalogEntries: vi.fn(async () => []), addFromCatalog: vi.fn(), request: vi.fn(), patch: vi.fn(async () => undefined), register: vi.fn(), update: vi.fn(), remove: vi.fn(),
    importConfig: vi.fn(), importMany: vi.fn(), attach: vi.fn(), detach: vi.fn(), test: vi.fn(async () => ({ ok: true, message: 'ready', tools: [] })),
    createKey: vi.fn(), rotateKey: vi.fn(), startOAuth: vi.fn(async () => ({ authorizationUrl: 'https://id.example/authorize?state=s' })),
    share: vi.fn(), revoke: vi.fn(), members: vi.fn(async () => []), ...over } as McpPort;
}
function page(servers: McpServer[], live: McpPort, admin: boolean) {
  const run = vi.fn(async (action: () => Promise<unknown>) => { await action(); });
  render(<McpProvider port={live}>
    <ConnectorsTable catalog={{ servers, defaults: [], canRegister: admin, canAttach: true }} port={live} admin={admin} busy={false}
      run={run} refresh={() => {}} loading={false} tab="yours" setTab={() => {}} sheet={null} setSheet={() => {}} />
  </McpProvider>);
  return run;
}

describe('the card says the app in plain words', () => {
  it('turns a raw id into a name, and leaves a typed name alone', () => {
    expect(displayName({ title: 'dart' })).toBe('Dart');
    expect(displayName({ title: 'adobe-commerce-mcp' })).toBe('Adobe Commerce');
    expect(displayName({ title: 'mcp-server-sql_api' })).toBe('SQL API');
    expect(displayName({ title: 'mcp' })).toBe('Mcp');
    expect(displayName({ title: 'Team Wiki' })).toBe('Team Wiki');
    expect(displayName({ title: 'GitHub' })).toBe('GitHub');
  });

  it('keeps versions, hashes, package specs, paths and task ids off the card', () => {
    expect(isTechnicalText(NOISE)).toBe(true);
    expect(isTechnicalText('From the MCP Registry: com.adobe/commerce-mcp, version 1.4.0.')).toBe(true);
    expect(isTechnicalText('Pages and databases for the product team.')).toBe(false);
    const noisy = server({ title: 'dart', description: NOISE, transport: 'stdio', auth: 'none' });
    expect(plainSummary(noisy)).toBe('A custom app that runs on this tm8 server.');
    // Nothing is thrown away: the detail view shows it under Details.
    expect(technicalNote(noisy)).toBe(NOISE);
    expect(technicalNote(server({ description: 'Pages and databases.' }))).toBeNull();
  });

  it('uses the catalog line for a catalog app and a written description when it reads as prose', () => {
    const gmail = server({ description: NOISE, source: { name: 'Gmail', catalogId: 'google.gmail' } as McpServer['source'] });
    expect(plainSummary(gmail)).toBe('Search and read mail, prepare drafts, and send messages when enabled.');
    expect(plainSummary(server({ description: 'Pages and databases. Kept by the docs team.' }))).toBe('Pages and databases.');
    expect(plainSummary(server({ description: 'word '.repeat(60) })).length).toBeLessThanOrEqual(97);
  });
});

describe('one status and one action per state', () => {
  const read = (s: McpServer, admin = false) => { const state = appCardState(s, admin); return [state.label, state.action?.label ?? null, state.tone]; };

  it('offers exactly the next step', () => {
    expect(read(server())).toEqual(['Not connected', 'Connect', 'idle']);
    expect(read(server({ accounts: [account()] }))).toEqual(['Connected', 'Manage', 'ok']);
    expect(appCardState(server({ accounts: [account()] }), false).account).toBe('ada@example.com');
    expect(read(server({ auth: 'none' }))).toEqual(['Ready', 'Manage', 'ok']);
    expect(read(server({ accounts: [account({ canUse: false, status: 'credential_expired' })] }))).toEqual(['Needs attention', 'Reconnect', 'warn']);
    expect(read(server({ auth: 'none', health: { ready: false, reason: 'server_unavailable', tools: [] } as McpServer['health'] }))).toEqual(['Not responding', 'Try again', 'error']);
    expect(read(server({ accounts: [account({ unavailableToolCount: 2 })] }))).toEqual(['Limited access', 'Fix', 'warn']);
  });

  it('gives an admin the fix and tells a member who has it', () => {
    const off = server({ enabled: false });
    expect(read(off, true)).toEqual(['Off', 'Turn on', 'off']);
    expect(read({ ...off, canManage: false }, false)).toEqual(['Off', null, 'off']);
    expect(appCardState({ ...off, canManage: false }, false).reason).toBe('An admin switched this app off.');
    const waiting = server({ approved: false });
    expect(read({ ...waiting, canApprove: true }, true)).toEqual(['Waiting for approval', 'Approve', 'wait']);
    expect(read({ ...waiting, canApprove: false }, false)).toEqual(['Waiting for approval', null, 'wait']);
  });

  it('puts the cards that need something first and keeps the rest in order', () => {
    const cards = [server({ id: 'a' }), server({ id: 'b', accounts: [account({ canUse: false, status: 'needs_reconnect' })] }), server({ id: 'c', accounts: [account()] })]
      .map(s => ({ server: s, state: appCardState(s, false) }));
    expect(attentionFirst(cards).map(card => card.server.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('a Google app on a server with no Google setup', () => {
  const refusal = new Error(GOOGLE_REFUSAL);

  it('tells a member it needs a one-time setup, with no server setting named', () => {
    const member = connectFailure(refusal, { name: 'Gmail', admin: false });
    expect(failureTitle(member)).toBe('Setup needed');
    expect(member.message).toBe('Gmail needs a one-time setup by your server admin. Ask them to finish it, then connect.');
    expect(member.retry).toBe(false);
    expect(JSON.stringify(member)).not.toMatch(/TM8_|OAuth|client secret/i);
    expect(failureCopyables(member)).toEqual([]);
  });

  it('gives an admin the steps and both settings to add', () => {
    const admin = connectFailure(refusal, { name: 'Gmail', admin: true });
    expect(admin.steps).toHaveLength(3);
    expect(failureCopyables(admin)).toEqual(['TM8_GOOGLE_OAUTH_CLIENT_ID', 'TM8_MCP_CLIENT_SECRET_GOOGLE']);
    expect(admin.cause).toBe(GOOGLE_REFUSAL);
  });

  it('keeps a diagnosis out of the sentence everyone reads', () => {
    const raw = new Error('OAuth issuer or PKCE unsupported: https://id.example answered 400 (invalid_request).');
    const member = connectFailure(raw, { name: 'Linear', admin: false });
    expect(member.message).toBe('tm8 could not start the Linear sign-in. Try again.');
    expect(member.adminHint).toBeUndefined();
    expect(connectFailure(raw, { name: 'Linear', admin: true }).adminHint).toContain('PKCE');
    // An unrecognised failure never forwards its text, to anyone.
    expect(JSON.stringify(connectFailure(new Error('db password=hunter2'), { name: 'Linear', admin: true }))).not.toContain('hunter2');
  });
});

describe('the Your apps grid', () => {
  it('shows a clean name and line, and no technical text', () => {
    page([server({ title: 'dart', description: NOISE, transport: 'stdio', auth: 'none', source: { name: 'dart', transport: 'stdio', stdioTrusted: true } as McpServer['source'] })], port(), false);
    const open = screen.getByRole('button', { name: 'Open Dart' });
    expect(open.textContent).toBe('DDartA custom app that runs on this tm8 server.');
    expect(document.body.textContent).not.toMatch(/sha256|npx|3\.9\.2|task id|\/srv\//);
    expect(document.body.textContent).not.toContain('—');
  });

  it('starts the sign-in from the card in the same click, and says a failure on the card', async () => {
    const child = { close: vi.fn(), focus: vi.fn(), location: { href: 'about:blank' }, closed: false };
    const opened = vi.spyOn(window, 'open').mockReturnValue(child as unknown as Window);
    const live = port({ startOAuth: vi.fn(async () => { throw new Error(GOOGLE_REFUSAL); }) });
    page([server()], live, false);

    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    // The window is opened by the click itself, before the server answers.
    expect(opened).toHaveBeenCalledTimes(1);
    expect(live.startOAuth).toHaveBeenCalledWith(server().id, 'Gmail', 'member', expect.anything());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Setup needed');
    expect(alert.textContent).toContain('one-time setup by your server admin');
    expect(document.body.textContent).not.toMatch(/TM8_|not configured on this server/);
    // The half-open window is not left behind, and the detail view was not needed.
    expect(child.close).toHaveBeenCalled();
    expect(screen.queryByRole('complementary')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeTruthy();
  });

  it('shows an admin what to set, with the server’s own words folded away', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    page([server()], port({ startOAuth: vi.fn(async () => { throw new Error(GOOGLE_REFUSAL); }) }), true);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Copy TM8_GOOGLE_OAUTH_CLIENT_ID' })).toBeTruthy();
    expect(within(alert).getByRole('button', { name: 'Copy TM8_MCP_CLIENT_SECRET_GOOGLE' })).toBeTruthy();
    expect(within(alert).getByText('Show details')).toBeTruthy();
    expect(within(alert).getAllByRole('listitem').length).toBeGreaterThanOrEqual(3);
  });

  it('opens the key form at once for an app that needs a key', () => {
    page([server({ title: 'keyed', auth: 'api_key' })], port(), false);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Keyed' }));
    expect(within(screen.getByRole('complementary', { name: 'Keyed connector' })).getByLabelText('API key')).toBeTruthy();
  });

  it('lets an admin turn an app back on from the card, and checks a silent one again', async () => {
    const live = port();
    const off = server({ id: 'off', title: 'Notes', enabled: false });
    const silent = server({ id: 'silent', title: 'Wiki', auth: 'none', health: { ready: false, reason: 'server_unavailable', tools: [] } as McpServer['health'] });
    page([off, silent], live, true);
    fireEvent.click(screen.getByRole('button', { name: 'Turn on Notes' }));
    await waitFor(() => expect(live.patch).toHaveBeenCalledWith(off, { enabled: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again Wiki' }));
    await waitFor(() => expect(live.test).toHaveBeenCalledWith({ serverId: 'silent' }));
  });
});
