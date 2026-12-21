import React from 'react';
import { createRoot } from 'react-dom/client';
import { MCP_CATALOG, type EntityDetail, type McpCallAuditRow } from '@tm8/contract';
import './styles/tokens.css';
import './styles/canvas-extra.css';
import './styles/app.css';
import './kit/kit.css';
import './shell/shell.css';
import './panels/panels.css';
import './settings-space/settings.css';
import { getKind } from './domain';
import { GenericBody } from './panels/bodies/GenericBody';
import { McpProvider } from './mcp/context';
import { ConnectorsSection } from './mcp/ConnectorsTable';
import { connectFailure } from './mcp/errors';
import { rememberSetup } from './mcp/setup-needed';
import type { McpCatalog, McpPort, McpServer } from './mcp/port';

/**
 * CONNECTORS SCRATCH HARNESS — the `settings-dev` pattern for the MCP
 * connector surfaces, which jsdom cannot judge: the Connectors settings page,
 * its row drawer, and the `mcp_server` entity page. A fake port stands in for
 * the server, so every state is drawn without a node.
 *
 * Usage: /connectors-dev.html            settings page
 *        /connectors-dev.html?open=1     settings page with test-mcp's drawer open
 *        ?app=Gmail                      settings page with that app's detail view open
 *        &state=setup|connected          Gmail waiting on server setup, or connected
 *        &member=1                       the page as a plain member sees it
 *        /connectors-dev.html?entity=1   the mcp_server entity page
 *        &theme=dark                     dark tokens
 */
const params = new URLSearchParams(window.location.search);
const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
const now = new Date('2026-10-30T22:36:10Z').toISOString();

const servers: McpServer[] = [
  {
    id: '0a18de50-0000-4000-8000-000000000001', version: 3, title: 'test-mcp', description: '',
    transport: 'http', url: 'https://127.0.0.1:8787/mcp', auth: 'api_key', approved: true, enabled: true,
    canManage: true, canAttach: true, canApprove: true,
    source: {
      name: 'test-mcp', transport: 'http', url: 'https://127.0.0.1:8787/mcp', envKeys: [], headerKeys: ['Authorization'],
      auth: { type: 'api_key', headerName: 'Authorization', prefix: 'Bearer' }, approved: true, enabled: true, allowPrivateNetwork: true,
    },
    health: { ready: false, reason: 'server_unavailable', tools: [
      { name: 'search_issues', description: 'Search issues by text, label or assignee.', inputSchema: { type: 'object', required: ['query'], properties: {
        query: { type: 'string', description: 'Free text, or label:/assignee: filters.' }, limit: { type: 'integer', description: 'At most this many results (default 20).' },
        state: { type: 'string', enum: ['open', 'closed', 'all'] } } } },
      { name: 'create_issue', description: 'Create an issue in a repository.', inputSchema: { type: 'object', required: ['repo', 'title'], properties: {
        repo: { type: 'string', description: 'owner/name' }, title: { type: 'string' }, body: { type: 'string', description: 'Markdown body.' } } } },
      { name: 'add_comment', description: 'Comment on an issue or pull request.', inputSchema: { type: 'object', properties: {} } },
    ], checkedAt: now },
    accounts: [{ id: 'acc-1', label: 'subhang', canUse: true, canManage: true, status: 'connected', sharing: 'private', scope: 'member', lastUsedAt: now, authType: 'api_key' }],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000002', version: 1, title: 'Notion', description: 'Pages and databases.',
    transport: 'http', url: 'https://mcp.notion.com/mcp', auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'Notion', catalogId: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp', envKeys: [], headerKeys: [], auth: { type: 'oauth2', scopes: [] }, approved: true, defaultOn: true },
    health: { ready: true, reason: 'ready', tools: [{ name: 'search', description: 'Search the workspace.', inputSchema: {} }], checkedAt: now },
    accounts: [{ id: 'acc-2', label: 'Notion', accountLabel: 'subhang@example.com', canUse: true, canManage: true, status: 'connected', sharing: 'space', scope: 'member', lastUsedAt: now }],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000003', version: 1, title: 'yo-mcp', description: '',
    transport: 'http', url: 'https://yo.example/mcp', auth: 'api_key', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'yo-mcp', transport: 'http', url: 'https://yo.example/mcp', envKeys: [], headerKeys: ['Authorization'], auth: { type: 'api_key', headerName: 'Authorization', prefix: 'Bearer' }, approved: true },
    accounts: [],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000004', version: 1, title: 'local-files', description: '',
    transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem'], auth: 'none', approved: true, enabled: false, canManage: true, canAttach: true,
    source: { name: 'local-files', transport: 'stdio', command: 'npx', args: [], envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: true, enabled: false, stdioTrusted: true },
    accounts: [],
  },
  // What production looks like: registry and imported connectors named by
  // their package and described by their provenance, plus the Google apps.
  {
    id: '0a18de50-0000-4000-8000-000000000005', version: 1, title: 'dart',
    description: 'Dart SDK 3.9.2 MCP server, sha256:9f2c1e77ab04d1c5e8f0a3b6c7d8e9f00112233445566778899aabbccddeeff0, npx -y @dart-lang/mcp@0.4.1 --stdio, /srv/tm8/tools/dart/bin, task id 7f3a9c12',
    transport: 'stdio', command: 'npx', args: ['-y', '@dart-lang/mcp@0.4.1'], auth: 'none', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'dart', transport: 'stdio', command: 'npx', args: ['-y', '@dart-lang/mcp@0.4.1'], envKeys: [], headerKeys: [], auth: { type: 'none' }, approved: true, stdioTrusted: true },
    health: { ready: true, reason: 'ready', tools: [], checkedAt: now },
    accounts: [],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000006', version: 1, title: 'adobe-commerce-mcp', description: 'From the MCP Registry: com.adobe/commerce-mcp, version 1.4.0.',
    transport: 'http', url: 'https://commerce.adobe.example/mcp', auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'adobe-commerce-mcp', transport: 'http', url: 'https://commerce.adobe.example/mcp', envKeys: [], headerKeys: [], auth: { type: 'oauth2', scopes: [] }, approved: true },
    accounts: [],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000007', version: 1, title: 'Gmail', description: '',
    transport: 'http', url: 'https://tm8.example/mcp/google/gmail', auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'Gmail', catalogId: 'google.gmail', firstParty: true, transport: 'http', url: 'https://tm8.example/mcp/google/gmail', envKeys: [], headerKeys: [], auth: { type: 'oauth2', scopes: [] }, approved: true },
    accounts: [],
  },
  {
    id: '0a18de50-0000-4000-8000-000000000008', version: 1, title: 'Slack', description: '',
    transport: 'http', url: 'https://mcp.slack.com/mcp', auth: 'oauth', approved: true, enabled: true, canManage: true, canAttach: true,
    source: { name: 'Slack', catalogId: 'slack', transport: 'http', url: 'https://mcp.slack.com/mcp', envKeys: [], headerKeys: [], auth: { type: 'oauth2', scopes: [] }, approved: true },
    accounts: [{ id: 'acc-8', label: 'Slack', accountLabel: 'subhang@example.com', canUse: false, canManage: true, status: 'credential_expired', sharing: 'private', scope: 'member', lastUsedAt: now }],
  },
];

/** `&member=1` draws the page as a plain member sees it. */
const member = params.get('member') === '1';
const GOOGLE_REFUSAL = 'Google connectors are not configured on this server: set TM8_GOOGLE_OAUTH_CLIENT_ID and TM8_MCP_CLIENT_SECRET_GOOGLE';
const gmail = servers.find(server => server.title === 'Gmail')!;
if (params.get('state') === 'setup') rememberSetup(gmail.id, connectFailure(new Error(GOOGLE_REFUSAL), { name: 'Gmail', admin: !member }));
if (params.get('state') === 'connected') {
  gmail.accounts = [{ id: 'acc-7', label: 'Gmail', accountLabel: 'priya@example.com', canUse: true, canManage: true, status: 'connected', sharing: 'private', scope: 'member', lastUsedAt: now, authType: 'oauth2' }];
  gmail.source = { ...gmail.source!, gates: { gmailSend: false } };
  gmail.health = { ready: true, reason: 'ready', checkedAt: now, tools: [
    { name: 'search_threads', description: 'Find conversations by sender, subject or words in the message.', inputSchema: { type: 'object', required: ['query'], properties: { query: { type: 'string', description: 'What to look for.' } } } },
    { name: 'get_thread', description: 'Read every message in one conversation.', inputSchema: { type: 'object', properties: {} } },
    { name: 'create_draft', description: 'Write a draft reply or a new message.', inputSchema: { type: 'object', properties: {} } },
    { name: 'list_labels', description: 'List the labels in the mailbox.', inputSchema: { type: 'object', properties: {} } },
    { name: 'send_message', description: 'Send an email.', inputSchema: { type: 'object', properties: {} } },
  ] };
}
if (member) for (const server of servers) { server.canManage = false; server.canApprove = false; }
const catalog: McpCatalog = { servers, defaults: [], canRegister: !member, canAttach: true };
const ok = async () => undefined;
const port: McpPort = {
  catalog: async () => catalog, catalogEntries: async () => MCP_CATALOG.map(entry => entry.id === 'notion' ? { ...entry, added: [{ serverId: servers[1]!.id, approved: true }] } : entry), addFromCatalog: async () => ({ serverId: servers[0]!.id, adopted: false }),
  request: ok, patch: ok, register: async () => 'dev-server', update: ok, remove: ok, importConfig: async () => '', importMany: ok, attach: ok, detach: ok,
  test: async selection => ({ ok: true, message: 'ready', tools: servers.find(server => server.id === selection.serverId)?.health?.tools ?? [] }),
  createKey: ok, rotateKey: ok,
  // Gmail fails the way production did this week, so the setup alert can be seen.
  startOAuth: async (serverId: string) => {
    if (serverId.endsWith('07')) throw new Error(GOOGLE_REFUSAL);
    return { authorizationUrl: 'https://id.example/a' };
  },
  share: ok, revoke: ok, members: async () => [],
  audit: async (serverId: string) => ({ scope: 'space', nextCursor: null, items: [
    { outcome: 'failed', tool: 'search_issues', via: 'session', latencyMs: 31, occurredAt: new Date(Date.now() - 4 * 60_000).toISOString() },
    { outcome: 'succeeded', tool: 'search_issues', via: 'chat', latencyMs: 212, occurredAt: new Date(Date.now() - 52 * 60_000).toISOString() },
    { outcome: 'denied', tool: 'create_issue', via: 'session', latencyMs: null, denyReason: 'credential_required', occurredAt: new Date(Date.now() - 3 * 3600_000).toISOString() },
  ].map((row, i) => ({ id: `a${i}`, spaceId: 'space', sessionId: null, chatId: null, serverId, credentialId: null, credentialScope: null, method: 'tools/call' as const,
    rootMemberId: null, chain: [], mcpTokenId: null, requestBytes: null, responseBytes: null, denyReason: null, ...row })) as McpCallAuditRow[] }),
};

const opened = params.get('app') ? servers.find(server => server.title === params.get('app')) : params.get('open') === '1' ? servers[0] : undefined;
if (opened) window.location.hash = `#/settings/connectors?connector=${opened.id}`;

const detail = {
  id: servers[0]!.id, kind: 'mcp_server', title: 'test-mcp', version: 3, spaceId: 'space',
  createdAt: '2026-10-30T17:02:00Z', updatedAt: now, createdBy: { id: 'm1', kind: 'team_member', displayName: 'subhang' },
  content: { kind: 'mcp_server', definition: servers[0]!.source }, connections: { outgoing: [], incoming: [{ type: 'equips', edges: [
    { id: 'e1', type: 'equips', source: { id: 't1', kind: 'task', title: 'Triage the inbound bug queue' } },
    { id: 'e2', type: 'equips', source: { id: 'm2', kind: 'team_member', title: 'Worker' } },
  ] }] },
} as unknown as EntityDetail;

function Harness() {
  return (
    <div className="cv2-root shell-scope" data-theme={theme} style={{ minHeight: '100vh', background: 'var(--pn-paper)', display: 'flow-root' }}>
      <McpProvider port={port}>
        {params.get('entity') === '1'
          // The panel's shape: a fixed-height column whose `.pn-body` is the scroller, as in the app.
          ? <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', maxWidth: 820, margin: '0 auto', background: 'var(--pn-paper)' }}>
            <GenericBody detail={detail} blocks={getKind('mcp_server').panel.blocks ?? []} /></div>
          : <div className="set-root" style={{ height: '100vh' }}><div className="set-card"><div style={{ flex: 1, overflow: 'auto' }}><ConnectorsSection /></div></div></div>}
      </McpProvider>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><Harness /></React.StrictMode>);
