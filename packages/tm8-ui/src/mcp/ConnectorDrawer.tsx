/**
 * THE ROW DRAWER (§10.1 "Row click → detail drawer").
 *
 * One connector, in the order a person asks about it: what is wrong with it,
 * the connection they own, the connection the Space owns, what tools it has,
 * what it does by default, and only then the ways to break it.
 *
 * THE VIEW IS BUILT AROUND ONE STATE PANEL. Whatever the app's state is for
 * this viewer (needs setup, not connected, signing in, connected, off), the
 * panel says it and offers at most one main action. It never draws a button
 * that cannot work: it says what has to happen instead.
 *
 * THE RULES THIS FILE KEEPS, each from a ruling rather than from taste:
 *
 *  - S8/B39. [Disconnect] on a first-party GOOGLE connection says what it
 *    actually does. One Google grant spans every Google connector and every
 *    Space, so disconnecting here stops tm8 using the connection and does NOT
 *    revoke tm8's access at Google. The copy says that and links to Google's
 *    own permissions page. Other providers keep today's wording, which is true
 *    for them.
 *  - S9. The Gmail send gate is part of the definition fingerprint (B1), so
 *    flipping it really does invalidate every connection. The confirm says how
 *    many, in BOTH directions, before the write.
 *  - §10.2. Connect and Reconnect run the POPUP flow (`useConnect`), not the
 *    same-tab link this file used to render. Every fallback row of that table
 *    shows up here: the browser blocking the window, the person closing it, the
 *    provider refusing tm8 as a client, an expired state, an admin changing the
 *    connector mid-flow.
 *  - S10/S12. A partial Google grant is not a broken connection: it stays
 *    `ready`, and the gap shows here, from `unavailableTools` on
 *    `mcp.servers.test`. The UI never computes scope coverage — if the server
 *    does not report a gap, none is drawn.
 */
import { absTime, relTime } from '../kit/time';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { mcpCatalogEntry, mcpServerKey, parseRegistryProvenance, type McpCredentialScope, type McpRegistryResolveResult, type McpServerDefinition } from '@tm8/contract';
import { ConnectorForm } from './ConnectorForm';
import { ConnectorLogo, monogram, serverLogo } from './connector-logos';
import { isGoogleConnector, kindLabel, rowStatusOf, statusLabel, STATUS_REASON_COPY } from './connector-rows';
import { failureTitle, McpUiError, testFailure } from './errors';
import { useConnect } from './useConnect';
import { AppDetail } from './AppDetail';
import { ConnectStatus, Notice, NoticeMark, SetupNeeded } from './ConnectAlert';
import { appCardState, displayName, plainSummary, technicalNote, toolLabel, type CardTone } from './app-card';
import { forgetSetup, isSetupFailure, rememberSetup, useSetupNeeded } from './setup-needed';
import { isPrivateHost } from './private-host';
import type { McpAccount, McpDefinition, McpPort, McpServer, McpTestReport } from './port';
import { failureCause } from './failure-cause';
import './connectors.css';

const GOOGLE_PERMISSIONS = 'https://myaccount.google.com/permissions';

/** S8: what a single [Disconnect] really does, per provider. */
function disconnectCopy(server: McpServer, account: McpAccount): { confirm: string; google: boolean } {
  if (isGoogleConnector(server.source)) {
    return { google: true, confirm: `Disconnect ${account.accountLabel ?? account.label}? tm8 stops using this connection. To remove tm8's access from your Google account entirely, use Google's permissions page.` };
  }
  return { google: false, confirm: `Disconnect ${account.label}? Sessions using this connection will lose access on their next tool call.` };
}

function when(value: string | null | undefined): string {
  return value ? absTime(value) || 'unknown' : 'never';
}

/**
 * One titled part of the detail view. The title is a plain heading in sentence
 * case, and the part's own action sits on the title's line.
 */
export function Section({ title, count, actions, className, children }: {
  title: string; count?: number; actions?: ReactNode; className?: string; children?: ReactNode;
}) {
  return <section className={`mcp-sec${className ? ` ${className}` : ''}`} aria-label={title}>
    <header className="mcp-sec__head">
      <h4>{title}{count !== undefined && <span className="mcp-sec__count">{count}</span>}</h4>
      {actions && <div className="mcp-sec__actions">{actions}</div>}
    </header>
    {children}
  </section>;
}

/** The status as a dot and two or three words. Colour is never the only signal. */
function StatusChip({ tone, label }: { tone: CardTone; label: string }) {
  return <span className={`app-status app-status--${tone} app-chip`}><span className="app-status__dot" aria-hidden="true" />{label}</span>;
}

/** A setting that is on or off, with one line saying what it does. */
function SwitchRow({ label, help, checked, disabled, onChange }: {
  label: string; help: string; checked: boolean; disabled: boolean; onChange(next: boolean): void;
}) {
  return <label className="app-switch">
    <span className="app-switch__text"><strong>{label}</strong><span>{help}</span></span>
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
  </label>;
}

/** The same setting for someone who cannot change it: what it is set to, in a sentence. */
function ReadOnlyRow({ label, text }: { label: string; text: string }) {
  return <div className="app-switch app-switch--read"><span className="app-switch__text"><strong>{label}</strong><span>{text}</span></span></div>;
}

/** A question asked in place, right where the person pressed. It takes focus so the keyboard lands on it. */
function Confirm({ label, danger = false, children }: { label: string; danger?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    box.focus({ preventScroll: true });
    if (typeof box.scrollIntoView === 'function') box.scrollIntoView({ block: 'nearest' });
  }, []);
  return <div ref={ref} tabIndex={-1} className={`mcp-confirm${danger ? ' mcp-confirm--danger' : ''}`} role="alertdialog" aria-label={label}>{children}</div>;
}

/**
 * The controls for a connection THIS VIEWER manages: who may use it, and (for
 * an API key) replacing the secret. Each is ONE inline row — label, control,
 * its own Save — rather than a stacked form, because they are two independent
 * writes and each is a single field.
 *
 * §10.1's Access column knows two tiers, "Just me" and "Shared", but the data
 * model has a third the page must not silently drop — `visibility: 'selected'`,
 * a member-owned connection lent to named members (§5.2, B4's legacy tier).
 * Removing the control would leave those rows unmanageable from the UI that
 * created them, so it is kept here, in the one place the owner looks.
 */
function ConnectionControls({ account, server, port, busy, run }: {
  account: McpAccount; server: McpServer; port: McpPort; busy: boolean;
  run(action: () => Promise<unknown>, success: string): Promise<void>;
}) {
  const [sharing, setSharing] = useState(account.sharing);
  const [members, setMembers] = useState<{ id: string; label: string }[]>([]);
  const [memberIds, setMemberIds] = useState<string[]>(account.memberIds ?? []);
  const [memberError, setMemberError] = useState(false);
  useEffect(() => {
    let active = true;
    if (sharing === 'members') void port.members().then(
      rows => { if (active) { setMembers(rows); setMemberError(false); } },
      () => { if (active) setMemberError(true); },
    );
    return () => { active = false; };
  }, [port, sharing]);
  const changed = sharing !== account.sharing || (sharing === 'members' && memberIds.join() !== (account.memberIds ?? []).join());
  return <div className="mcp-controls">
    <div className="mcp-inline">
      <span className="mcp-inline__label">Shared with</span>
      <select aria-label="Account sharing" value={sharing} onChange={e => setSharing(e.target.value as McpAccount['sharing'])}>
        <option value="private">Only me</option><option value="members">Selected members</option><option value="space">Everyone in this Space</option>
      </select>
      {changed && <button type="button" aria-label="Save sharing" className="app-btn app-btn--primary" disabled={busy}
        onClick={() => void run(() => port.share(server.id, account.id, sharing, sharing === 'members' ? memberIds : []), 'Account sharing updated.')}>Save</button>}
    </div>
    {memberError && <p role="alert" className="mcp-note">Members could not be loaded. Reopen this account to retry.</p>}
    {sharing === 'members' && <fieldset className="mcp-members"><legend className="mcp-sr">Members who may use this account</legend>{members.map(m => <label key={m.id}>
      <input type="checkbox" checked={memberIds.includes(m.id)} onChange={e => setMemberIds(e.target.checked ? [...memberIds, m.id] : memberIds.filter(id => id !== m.id))} /> {m.label}
    </label>)}</fieldset>}
    {server.auth === 'api_key' && account.status !== 'credential_definition_changed' && <form className="mcp-inline" onSubmit={e => {
      e.preventDefault();
      const form = e.currentTarget;
      const secret = String(new FormData(form).get('secret') ?? '');
      // Cleared BEFORE the await: a rejected rotate must not leave the key
      // sitting in a live input for the next person at the screen.
      form.reset();
      void run(() => port.rotateKey(server.id, account.id, secret), 'Key replaced.');
    }}>
      <span className="mcp-inline__label">API key</span>
      <input name="secret" type="password" required autoComplete="off" aria-label="Replacement API key" placeholder="Paste a new key" />
      <button className="app-btn" disabled={busy}>Replace key</button>
    </form>}
  </div>;
}

/** Who a connection is for, in two or three words. */
function audience(account: McpAccount): string {
  if (account.scope === 'space') return 'Shared with this Space';
  if (account.sharing === 'space') return 'Shared with everyone';
  if (account.sharing === 'members') return 'Shared with selected members';
  return 'Only you';
}

/** When it was last used, as a short phrase. */
function lastUsed(account: McpAccount): string {
  const used = relTime(account.lastUsedAt);
  return used ? `Last used ${used}` : 'Not used yet';
}

/** One connection: who it is, who it is for, and its actions on one line. Its settings sit under it. */
function ConnectionRow({ account, actions, bare = false, children }: {
  account: McpAccount; actions?: ReactNode;
  /** The panel above already names this account, so only its settings are drawn. */
  bare?: boolean; children?: ReactNode;
}) {
  const name = account.accountLabel ?? account.label;
  const off = account.status !== 'connected';
  return <div className="mcp-conn">
    {!bare && <div className="mcp-conn__line">
      <div className="mcp-conn__who">
        <strong>{name}</strong>
        <span className="mcp-note">
          {off && <span className="mcp-conn__off">{ACCOUNT_STATUS[account.status] ?? account.status.replace(/_/g, ' ')}</span>}
          {off && ' · '}{audience(account)}
          {account.scope === 'space' && <> · connected by {account.ownerLabel ?? 'an admin'}</>}
          {' · '}<span title={account.lastUsedAt ? when(account.lastUsedAt) : undefined}>{lastUsed(account)}</span>
        </span>
      </div>
      {actions && <div className="mcp-actions">{actions}</div>}
    </div>}
    {children}
    {/* `grantedScopes` is what the provider SAID it granted. It is listed, never
        interpreted: deciding which tools it covers is the server's job (S10). */}
    {!!account.grantedScopes?.length && <details className="mcp-fold mcp-conn__scopes"><summary>What {name} allowed</summary>
      <ul className="mcp-scopes">{account.grantedScopes.map(scope => <li key={scope}>{scope}</li>)}</ul>
    </details>}
  </div>;
}

const ACCOUNT_STATUS: Record<string, string> = {
  connected: 'Connected', needs_reconnect: 'Needs reconnect', credential_expired: 'Expired', credential_revoked: 'Disconnected',
  revoked: 'Disconnected', credential_definition_changed: 'Connector settings changed', credential_unavailable: 'Unavailable', access_denied: 'No access',
};

/**
 * The health result in plain words: what is wrong, where, and the likeliest
 * fix — not just the pill. The probe reports a REASON and, when it knows one, a
 * `detail` built from status and error codes ("HTTP 404", "ENOTFOUND"), never
 * the transport's own error text. With no detail, the hints are read off the
 * definition: a local address over https, or private networks switched off.
 */
function healthSentence(server: McpServer, report: McpTestReport | null): string[] {
  const lines: string[] = [];
  const failed = report ? !report.ok : server.health ? !server.health.ready : false;
  if (!failed) return lines;
  const reason = report?.message ?? server.health?.reason ?? '';
  const where = server.transport === 'http' ? server.url : server.command;
  if (reason === 'server_unavailable' || reason === '') {
    const cause = failureCause(report ? report.detail : server.health?.detail, server);
    if (cause.length) return [`The last check of ${where ?? server.title} failed.`, ...cause];
    lines.push(`Can't reach ${where ?? server.title}. It did not answer the last check.`);
    if (server.transport === 'http' && isPrivateHost(server.url)) {
      if (server.url?.startsWith('https://')) lines.push(`This is a local address over https. Most local servers use plain http. Try ${server.url.replace(/^https:/, 'http:')}.`);
      if (!server.source?.allowPrivateNetwork) lines.push('“Allow private networks” is off, so tm8 will not call an address on this machine or your local network. Turn it on under Technical details.');
    } else if (server.transport === 'http') {
      lines.push('Check that the server is running and that the address is right. It often ends in /mcp.');
    }
  } else {
    lines.push(testFailure(reason));
  }
  return lines;
}

/** One tool's input schema as a parameter table: name, type, required, description. */
function ToolParams({ schema }: { schema: Record<string, unknown> | undefined }) {
  const props = schema && typeof schema.properties === 'object' && schema.properties ? schema.properties as Record<string, Record<string, unknown>> : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required as string[] : []);
  const names = Object.keys(props);
  if (names.length === 0) return <p className="mcp-note">Takes no parameters.</p>;
  return <table className="mcp-params">
    <thead><tr><th scope="col">Parameter</th><th scope="col">Type</th><th scope="col">Description</th></tr></thead>
    <tbody>{names.map(name => {
      const p = props[name] ?? {};
      const type = Array.isArray(p.type) ? p.type.join(' | ') : typeof p.type === 'string' ? p.type
        : Array.isArray(p.enum) ? 'enum' : 'any';
      return <tr key={name}>
        <td><code>{name}</code>{required.has(name) && <span className="mcp-req" title="Required">required</span>}</td>
        <td><code>{type}{Array.isArray(p.enum) ? ` (${(p.enum as unknown[]).map(String).join(', ')})` : ''}</code></td>
        <td>{typeof p.description === 'string' ? p.description : ''}</td>
      </tr>;
    })}</tbody>
  </table>;
}

/** How the connector signs in, as one line of the Details list. */
function signInLabel(server: McpServer): string {
  const auth = server.source?.auth;
  if (!auth || auth.type === 'none') return 'None';
  if (auth.type === 'api_key') {
    if (auth.headerName) return `API key · header ${auth.headerName}${auth.prefix === 'Bearer' ? ' (Bearer)' : ''}`;
    return `API key · env ${auth.envKey ?? 'API_KEY'}`;
  }
  return auth.issuer ? `OAuth · ${auth.issuer}` : 'OAuth';
}

/** Who added the connector and when — the entity envelope's facts, which the catalog row does not carry. */
export interface ConnectorProvenance { createdBy?: string | null; createdAt?: string | null }

export interface ConnectorDetailProps {
  server: McpServer;
  port: McpPort;
  admin: boolean;
  busy: boolean;
  run(action: () => Promise<unknown>, success: string): Promise<void>;
  /** Called after the connector is deleted, so the host can close the view it was drawn in. */
  onDeleted?(): void;
  provenance?: ConnectorProvenance;
  /** Sections only one surface draws (the entity page's Used by and Recent calls), placed before the danger zone. */
  extra?: ReactNode;
  /** The connector was added a moment ago: check it once as the view opens, if it needs no account. */
  checkNow?: boolean;
  /** The person pressed Connect on the card: open the account form as the view opens, so they are not asked twice. */
  addNow?: boolean;
  /**
   * The host's own heading, handed the status chip to place in it. The sheet
   * draws the app's mark and name there. Left out, the body leads with the
   * chip and one line about the app.
   */
  head?(chip: ReactNode): ReactNode;
  /** Start with Technical details open: the entity page, which is read by whoever maintains the app. */
  technicalOpen?: boolean;
}

/**
 * THE CONNECTOR, in the order a person asks about it: is it working, the
 * connection they own, the connection the Space owns, what tools it has, how
 * it is configured, and only then the ways to break it.
 *
 * It is the BODY both surfaces draw — the Connectors page's row drawer and the
 * `mcp_server` entity page — so the two can never disagree about a connector.
 */
/** Where a connector runs and how it signs in, without the version: equal shapes may be updated in place. */
function connectorShape(definition: McpServerDefinition): string {
  let where: string;
  if (definition.transport === 'http') {
    try { where = new URL(definition.url ?? '').host; } catch { where = definition.url ?? ''; }
  } else {
    // `npx -y pkg@1.2.0` or `uvx pkg==1.2.0`: the package, version dropped.
    const pinned = definition.args?.find(arg => arg !== '-y') ?? '';
    where = `${definition.command} ${pinned.replace(/==.*$/, '').replace(/(.)@[^@/]*$/, '$1')}`;
  }
  return JSON.stringify([definition.transport, where, definition.auth, [...definition.headerKeys].sort(), [...definition.envKeys].sort()]);
}

/** The fields a registry update re-pins. Name, approval, gates and defaults stay as the Space set them. */
function registryUpdate(next: McpServerDefinition): Partial<McpServerDefinition> {
  return {
    transport: next.transport, auth: next.auth, envKeys: next.envKeys, headerKeys: next.headerKeys,
    ...(next.url !== undefined ? { url: next.url } : {}),
    ...(next.command !== undefined ? { command: next.command } : {}),
    ...(next.args !== undefined ? { args: next.args } : {}),
    ...(next.provenance !== undefined ? { provenance: next.provenance } : {}),
  };
}

/** How many tools are listed before "Show all". A long list buries the settings under it. */
const TOOLS_SHOWN = 6;

/** Which of the panel's states the app is in for this viewer. Exactly one, and each has at most one main action. */
type PanelKind = 'approval' | 'off' | 'review' | 'unavailable' | 'setup' | 'connected' | 'unreachable' | 'reconnect' | 'connect';

const RECONNECT_STATUSES = new Set(['credential_expired', 'credential_revoked', 'needs_reconnect', 'credential_definition_changed']);

/** Why a connection has to be made again, for an app that signs in and for one that takes a key. */
function reconnectReason(status: string, key: boolean, who: string): string {
  if (status === 'credential_definition_changed') return `An admin changed this app. ${key ? 'Add the key' : 'Sign in'} for ${who} again to keep using it.`;
  if (key) return `The key for ${who} stopped working.`;
  return status === 'credential_expired' ? `The sign-in for ${who} expired.` : `The sign-in for ${who} stopped working.`;
}

export function ConnectorDetail({ server, port, admin, busy, run, onDeleted, provenance, extra, checkNow = false, addNow = false, head, technicalOpen = false }: ConnectorDetailProps) {
  const [report, setReport] = useState<McpTestReport | null>(null);
  const [confirming, setConfirming] = useState<{ kind: 'disconnect'; account: McpAccount } | { kind: 'gate'; gate: string; open: boolean } | { kind: 'delete' } | { kind: 'disable' } | { kind: 'config'; input: McpDefinition } | null>(null);
  const [editing, setEditing] = useState(false);
  const [technical, setTechnical] = useState(technicalOpen);
  const [allTools, setAllTools] = useState(false);
  const [typed, setTyped] = useState('');
  const [adding, setAdding] = useState(addNow && server.auth !== 'none' && server.approved && server.enabled);
  const [scope, setScope] = useState<McpCredentialScope>('member');

  /**
   * §10.2. `run` is the page's single-action wrapper: it reports one sentence
   * and refreshes the catalog. A connect is not one action — it is a `begin`,
   * then a window the person uses, then a message back — so the popup flow owns
   * its own phase and reaches for `run` only at the END, to announce the
   * connection and pull the fresh row in.
   */
  const announce = useCallback((result: { provider: string; accountLabel?: string }) => {
    setAdding(false);
    void run(async () => undefined, result.accountLabel
      ? `${result.provider} connected as ${result.accountLabel}.`
      : `${result.provider} connected.`);
  }, [run]);
  const connect = useConnect({ port, admin, onConnected: announce });

  const definition = server.source;
  const name = displayName(server);
  const note = technicalNote(server);
  const google = isGoogleConnector(definition);
  const key = server.auth === 'api_key';
  const row = rowStatusOf(server);
  const live = server.accounts.filter(account => account.status !== 'revoked');
  const mine = live.filter(account => account.scope !== 'space' && account.canManage);
  const shared = live.filter(account => account.scope === 'space');
  const lent = live.filter(account => account.scope !== 'space' && !account.canManage);
  const usable = live.find(account => account.canUse && account.status === 'connected');

  /**
   * A refused Connect that only an administrator can fix. It is remembered for
   * the visit (`setup-needed.ts`), so the panel keeps saying what has to happen
   * instead of offering the same Connect again. `provider_blocked` arrives this
   * way too: only a failed `mcp.oauth.begin` can produce it.
   */
  const remembered = useSetupNeeded(server.id);
  const refused = connect.phase.kind === 'failed' && isSetupFailure(connect.phase.failure) ? connect.phase.failure : null;
  useEffect(() => { if (refused) rememberSetup(server.id, refused); }, [server.id, refused]);
  const setup = refused ?? remembered;

  /**
   * S12: the view tests on open for a first-party connection, because that is
   * where `unavailableTools` comes from and the call is in-process and cheap.
   * A remote connector is NOT probed on open — that would be an outbound
   * request to a provider every time someone clicked a row.
   */
  const usableId = usable?.id;
  useEffect(() => {
    let active = true;
    setReport(null);
    if (!definition?.firstParty || !usableId) return;
    void port.test({ serverId: server.id, credentialId: usableId }).then(
      result => { if (active) setReport(result); },
      () => { /* The Tools list falls back to the stored health check. */ },
    );
    return () => { active = false; };
    // The connection's ID, not the object: `usable` is recomputed every
    // render, so depending on it would re-run this effect, which sets state,
    // which renders again — a loop that only a first-party connector reaches.
  }, [port, server.id, definition?.firstParty, usableId]);

  const canCheck = server.auth === 'none' || !!usable;
  const check = () => run(async () => {
    const result = await port.test({ serverId: server.id, ...(usable ? { credentialId: usable.id } : {}) });
    setReport(result);
    if (!result.ok) throw new McpUiError(testFailure(result.message));
  }, 'Connection tested.');
  /**
   * The one remote probe this view makes unasked: right after someone added
   * the connector, which is when "does it work?" is the question. Once per
   * opening. A connector that needs an account waits for the Connect below.
   */
  const checkedOnOpen = useRef(false);
  useEffect(() => {
    if (!checkNow || checkedOnOpen.current || busy || !canCheck || !server.approved || !server.enabled) return;
    checkedOnOpen.current = true;
    void check();
    // `check` is rebuilt each render; the guard above makes this run once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkNow, busy, canCheck, server.approved, server.enabled]);

  /**
   * Phase 4: a connector added from the MCP Registry is pinned to the version
   * it was added at (its provenance). An admin opening it asks tm8 for the
   * registry's latest; tm8 keeps that answer in memory for a few minutes, so
   * this is a read of tm8, not of the provider.
   */
  const pinned = parseRegistryProvenance(definition?.provenance);
  const [latest, setLatest] = useState<McpRegistryResolveResult | null>(null);
  useEffect(() => {
    let active = true;
    setLatest(null);
    if (!admin || !pinned || !port.registryResolve) return;
    void port.registryResolve(pinned.name).then(
      result => { if (active) setLatest(result); },
      () => { /* No banner when the registry cannot be read. */ },
    );
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [port, admin, pinned?.name, pinned?.version]);
  const newer = latest?.definition && pinned && latest.version !== pinned.version ? latest.definition : null;
  /**
   * Updated in place only when the new version keeps WHERE it runs (the same
   * remote host, or the same package) and HOW it signs in (the same auth, key
   * header or variable). Otherwise existing keys would go to a new host, or a
   * new package would run on the old trust grant, so the admin re-adds it.
   */
  const sameShape = !!newer && !!definition && connectorShape(newer) === connectorShape(definition);

  const tools = report?.tools ?? server.health?.tools ?? [];
  const unavailable = report?.unavailableTools ?? [];
  const unavailableByName = new Map(unavailable.map(tool => [tool.name, tool.scopes]));
  /** S9: a gated tool is listed only while its gate is open, and never as "missing". */
  const gates = definition?.gates ?? {};
  const closedGateTools = new Set(Object.entries(gates).flatMap(([gate, open]) => open === false ? (GATE_TOOLS[gate] ?? []) : []));
  const shownTools = tools.filter(tool => !closedGateTools.has(tool.name));
  const listedTools = allTools ? shownTools : shownTools.slice(0, TOOLS_SHOWN);
  const checked = relTime(server.health?.checkedAt);
  const health = healthSentence(server, report);
  const gateRows = Object.entries(GATE_COPY).filter(([gate]) => gate in gates || GATE_APPLIES(server, gate));
  /** What the app asks for at sign-in, from the catalog. Shown before any tool has been listed. */
  const asks = definition?.catalogId ? mcpCatalogEntry(definition.catalogId)?.scopeLabels ?? [] : [];

  async function patchDefinition(patch: Parameters<McpPort['patch']>[1], success: string) {
    await run(() => port.patch(server, patch), success);
  }
  const startAdding = (as: McpCredentialScope) => {
    forgetSetup(server.id);
    if (as === 'member' && server.auth === 'oauth' && mine.length === 0) { void connect.start(server, { label: server.title, scope: as }); return; }
    setAdding(true); setScope(as);
  };
  const openSettings = () => { connect.reset(); setTechnical(true); setEditing(true); };

  const canFix = admin && server.canManage;
  const canApprove = server.canApprove ?? admin;
  const unreachable = row.status === 'server_unavailable';
  const waiting = row.account && live.includes(row.account) && RECONNECT_STATUSES.has(row.status) ? row.account : null;
  const kind: PanelKind = row.status === 'not_approved' ? 'approval'
    : row.status === 'disabled' ? 'off'
    : row.status === 'stdio_not_trusted' ? 'review'
    : row.status === 'invalid_definition' || row.status === 'no_human_provenance' ? 'unavailable'
    : usable || server.auth === 'none' ? (unreachable ? 'unreachable' : 'connected')
    : setup ? 'setup'
    : waiting ? 'reconnect'
    : 'connect';
  const card = appCardState(server, admin);
  const chip = kind === 'setup' ? <StatusChip tone="off" label="Needs setup" />
    : kind === 'connect' ? <StatusChip tone="idle" label="Not connected" />
    : <StatusChip tone={card.tone} label={card.label} />;

  /** A sign-in or a key form in progress. It takes the place of the button that started it. */
  const flowing = adding || connect.phase.kind !== 'idle';
  const flow = <>
    {/* While a connect is in flight the form gives way to its status: §10.2
        shows the person ONE thing at a time — "Waiting for Google…", the
        same-tab link, or the error with [Try again], which brings this back. */}
    {adding && connect.phase.kind === 'idle' && server.auth !== 'none' && <form className="mcp-add-account" onSubmit={e => {
      e.preventDefault();
      const form = e.currentTarget;
      const data = new FormData(form);
      const label = String(data.get('label'));
      const secret = String(data.get('secret') ?? '');
      if (server.auth !== 'api_key') { void connect.start(server, { label, scope }); return; }
      // Cleared BEFORE the await: a rejected create must not leave the key
      // sitting in a live input for the next person at the screen.
      form.reset();
      void run(async () => {
        await port.createKey(server.id, label, secret, scope);
        setAdding(false);
      }, 'Connection added.');
    }}>
      {/* A first-party Google connection is NAMED BY GOOGLE: `accountLabel` is
          filled from userinfo at the callback (#1323). Making someone invent a
          label for it first is a question with no useful answer, so the
          connector's own name is offered and the real account arrives after. */}
      <label><span>Account label</span><input name="label" required autoComplete="off" defaultValue={google ? server.title : ''} placeholder="For example, Work" /></label>
      <p className="mcp-note">{google ? 'Google supplies the account name once you sign in.' : 'A name so you can tell your accounts apart.'}</p>
      {key && <label><span>API key</span><input name="secret" type="password" required autoComplete="off" /></label>}
      {/* §10.2 step 2: only a Space admin is offered the Space-owned scope.
          A member's connection is always their own. */}
      {admin && <fieldset className="mcp-seg"><legend>Who uses this connection</legend>
        <label><input type="radio" name="scope" value="member" checked={scope === 'member'} onChange={() => setScope('member')} /> Just me</label>
        <label><input type="radio" name="scope" value="space" checked={scope === 'space'} onChange={() => setScope('space')} /> Shared with this Space</label>
      </fieldset>}
      {admin && scope === 'space' && <p className="mcp-note">Everyone&rsquo;s sessions in this Space will act as this account.</p>}
      <div className="app-state__actions">
        <button type="submit" className="app-btn app-btn--primary" disabled={busy}>{key ? 'Save connection' : 'Continue to sign-in'}</button>
        <button type="button" className="app-btn app-btn--quiet" onClick={() => setAdding(false)}>Cancel</button>
      </div>
    </form>}
    {kind !== 'setup' && <ConnectStatus connect={connect} admin={admin} busy={busy} dismissLabel="Back"
      onRetry={() => { connect.reset(); startAdding(scope); }}
      onSettings={openSettings} />}
  </>;

  const disconnectConfirm = (account: McpAccount) => confirming?.kind === 'disconnect' && confirming.account.id === account.id && (() => {
    const copy = disconnectCopy(server, account);
    return <Confirm label="Confirm disconnect">
      <p>{copy.confirm}</p>
      {copy.google && <p><a href={GOOGLE_PERMISSIONS} target="_blank" rel="noopener noreferrer">Google&rsquo;s permissions page</a></p>}
      <div className="mcp-actions">
        <button type="button" className="app-btn app-btn--danger" disabled={busy} onClick={() => void run(async () => {
          await port.revoke(server.id, account.id);
          setConfirming(null);
        }, copy.google
          ? "tm8 stops using this connection. To remove tm8's access from your Google account entirely, use Google's permissions page."
          : 'Connection disconnected.')}>Confirm disconnect</button>
        <button type="button" className="app-btn app-btn--quiet" onClick={() => setConfirming(null)}>Cancel</button>
      </div>
    </Confirm>;
  })();

  /** The lines under the account: a check that failed, or how fresh the last good one is. */
  const checkResult = health.length > 0
    ? <div className="app-state__result" data-tone="error" role="status">{health.map(line => <p key={line}>{line}</p>)}</div>
    : report?.ok
      ? <p className="app-state__result" data-tone="ok" role="status">Working. {shownTools.length > 0 ? `${shownTools.length} action${shownTools.length === 1 ? '' : 's'} available.` : 'Checked just now.'}</p>
      : checked ? <p className="app-state__result">Last checked {checked}.</p> : null;
  /** May this viewer disconnect the account the panel is showing? A shared one is an admin's to remove. */
  const canDisconnect = !!usable && usable.canManage && (usable.scope !== 'space' || admin);

  const panel = (() => {
    switch (kind) {
      case 'approval': return <div className="app-state" data-tone="wait">
        <div className="app-state__head"><NoticeMark tone="info" /><strong className="app-state__title">Waiting for approval</strong></div>
        <p className="app-state__text">{canApprove ? `A member asked for ${name}. Approve it so people can connect.` : `An admin needs to approve ${name} before anyone can connect.`}</p>
        {canApprove && <div className="app-state__actions">
          <button type="button" className="app-btn app-btn--primary app-btn--lg" disabled={busy} onClick={() => void patchDefinition({ approved: true }, `${name} approved.`)}>Approve {name}</button>
        </div>}
      </div>;
      case 'off': return <div className="app-state" data-tone="off">
        <div className="app-state__head"><NoticeMark tone="info" /><strong className="app-state__title">{name} is off</strong></div>
        <p className="app-state__text">{canFix ? 'Nobody can use this app while it is off. Accounts stay connected.' : 'An admin switched this app off.'}</p>
        {canFix && <div className="app-state__actions">
          <button type="button" className="app-btn app-btn--primary app-btn--lg" disabled={busy} onClick={() => void patchDefinition({ enabled: true }, `${name} is on.`)}>Turn on {name}</button>
        </div>}
      </div>;
      case 'review': return <div className="app-state" data-tone="warn">
        <div className="app-state__head"><NoticeMark tone="warn" /><strong className="app-state__title">{canFix ? 'Review before use' : 'Needs setup'}</strong></div>
        <p className="app-state__text">{canFix ? 'This app runs a command on the tm8 server. Check the command, then mark it as trusted.' : 'An admin needs to finish setting this app up.'}</p>
        {canFix && !editing && <div className="app-state__actions">
          <button type="button" className="app-btn app-btn--primary app-btn--lg" onClick={openSettings}>Review the command</button>
        </div>}
      </div>;
      case 'unavailable': return <div className="app-state" data-tone="off">
        <div className="app-state__head"><NoticeMark tone="info" /><strong className="app-state__title">Unavailable</strong></div>
        <p className="app-state__text">{canFix ? 'tm8 could not read this app’s settings. Open the settings below and save them again.' : 'This app’s settings could not be read. Ask an admin to check it.'}</p>
        {canFix && !editing && <div className="app-state__actions"><button type="button" className="app-btn" onClick={openSettings}>Open settings</button></div>}
      </div>;
      case 'setup': return <SetupNeeded failure={setup!} admin={admin} busy={busy} live={!!refused}
        title={setup!.status === 'provider_blocked' ? statusLabel('provider_blocked', { name: server.title }) : failureTitle(setup!)}
        onCheck={() => startAdding(scope)} onSettings={openSettings} />;
      case 'connected': case 'unreachable': return <div className="app-state" data-tone={kind === 'unreachable' ? 'error' : 'ok'}>
        {usable
          ? <div className="app-state__head">
            <span className="app-avatar" aria-hidden="true">{monogram(usable.accountLabel ?? usable.label)}</span>
            <div className="app-state__who">
              <strong className="app-state__title">{usable.accountLabel ?? usable.label}</strong>
              <span className="mcp-note">{audience(usable)} · <span title={usable.lastUsedAt ? when(usable.lastUsedAt) : undefined}>{lastUsed(usable)}</span></span>
            </div>
          </div>
          : <div className="app-state__head"><NoticeMark tone={kind === 'unreachable' ? 'error' : 'ok'} /><strong className="app-state__title">{kind === 'unreachable' ? `${name} is not responding` : 'Ready to use'}</strong></div>}
        {!usable && kind === 'connected' && <p className="app-state__text">No sign-in needed. Everyone in this Space can use it.</p>}
        {usable && !usable.canManage && usable.scope !== 'space' && <p className="app-state__text">{usable.label} is shared with you by {usable.ownerLabel ?? 'another member'}. Its owner manages it.</p>}
        {usable && usable.scope === 'space' && !admin && <p className="app-state__text">An admin connected this account for everyone in this Space.</p>}
        {/* S10/S12: a partial grant is ACTIVE. The line states the gap and offers
            the reconnect that closes it; Google then asks only for what is missing. */}
        {unavailable.length > 0 && <div className="app-state__result" data-tone="warn" role="status">
          <p>Reconnect to restore {unavailable.length} tool{unavailable.length === 1 ? '' : 's'}.</p>
          {usable && <button type="button" className="app-btn" disabled={busy} onClick={() => startAdding(usable.scope ?? 'member')}>Reconnect</button>}
        </div>}
        {checkResult}
        <div className="app-state__actions">
          <button type="button" className="app-btn" disabled={busy} onClick={() => void check()}>{kind === 'unreachable' ? 'Try again' : 'Test connection'}</button>
          <span className="app-state__grow" />
          {canDisconnect && usable && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => setConfirming({ kind: 'disconnect', account: usable })}>Disconnect</button>}
        </div>
        {usable && disconnectConfirm(usable)}
      </div>;
      case 'reconnect': return <div className="app-state" data-tone="warn">
        <div className="app-state__head"><NoticeMark tone="warn" /><strong className="app-state__title">{key ? 'Connect again' : 'Sign in again'}</strong></div>
        <p className="app-state__text">{row.statusReason
          ? `${waiting!.accountLabel ?? waiting!.label} stopped working: ${STATUS_REASON_COPY[row.statusReason]}.`
          : reconnectReason(row.status, key, waiting!.accountLabel ?? waiting!.label)}</p>
        {flowing ? flow : <div className="app-state__actions">
          <button type="button" className="app-btn app-btn--primary app-btn--lg" disabled={busy} onClick={() => startAdding(waiting!.scope ?? 'member')}>Reconnect {name}</button>
        </div>}
      </div>;
      default: return <div className="app-state" data-tone="idle">
        {flowing ? flow : <>
          <button type="button" className="app-btn app-btn--primary app-btn--lg app-btn--block" disabled={busy} onClick={() => startAdding('member')}>Connect {name}</button>
          <p className="app-state__text app-state__text--center">{key
            ? `You will need an API key from ${name}.`
            : 'A sign-in window will open. Sign in there and approve access.'}</p>
          {lent.filter(account => !account.canUse).map(account => <p className="app-state__text app-state__text--center" key={account.id}>
            {account.label} belongs to {account.ownerLabel ?? 'another member'} and is not shared with you.</p>)}
          {admin && <button type="button" className="app-btn app-btn--quiet app-btn--block" disabled={busy} onClick={() => { forgetSetup(server.id); setAdding(true); setScope('space'); }}>Connect one account for the whole Space</button>}
        </>}
      </div>;
    }
  })();

  /** Connections listed under the panel: every one except the account the panel is already showing a member who cannot manage it. */
  const lentListed = lent.filter(account => account.id !== usable?.id && (account.canUse || kind !== 'connect'));
  const hasAccounts = server.auth !== 'none' && (mine.length > 0 || shared.length > 0 || lentListed.length > 0);
  const canAdd = server.approved && server.enabled && kind !== 'setup' && kind !== 'review' && kind !== 'unavailable';
  /** One account, and the panel is already showing it: its settings are drawn without naming it twice. */
  const solo = !!usable && mine.length + shared.length + lentListed.length === 1 && (mine[0] ?? shared[0])?.id === usable.id;
  /** The panel owns the form in these states. Everywhere else it opens under the account list. */
  const flowInPanel = kind === 'connect' || kind === 'reconnect';

  return <div className="mcp-detail app-detail">
    {head ? head(chip) : <div className="app-detail__lead">{chip}<p className="app-detail__desc">{plainSummary(server)}</p></div>}

    <section className="app-detail__state" aria-label="Connection">{panel}</section>

    {newer && latest && pinned && <Notice tone="info" title={`Version ${latest.version} is available`} role="status"
      actions={sameShape && <button type="button" className="app-btn" disabled={busy} onClick={() => void patchDefinition(registryUpdate(newer), `${server.title} updated to ${latest.version}.`)}>Update to {latest.version}</button>}>
      <p>This app is on version {pinned.version}.
        {sameShape ? <> The new one will use <code>{newer.transport === 'http' ? newer.url : [newer.command, ...(newer.args ?? [])].join(' ')}</code>.</>
          : ' It changes where the server runs or how it signs in, so remove this connector and add it again from Browse apps.'}</p>
    </Notice>}

    {hasAccounts && <Section title={solo ? 'Account' : 'Accounts'} actions={canAdd && !flowing && <>
      {solo && mine.length > 0 && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => startAdding('member')}>Reconnect</button>}
      {solo && shared.length > 0 && admin && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => startAdding('space')}>Replace</button>}
      <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => { forgetSetup(server.id); setAdding(true); setScope('member'); }}>
        {mine.length ? 'Add another account' : 'Connect your own account'}
      </button>
    </>}>
      {mine.map(account => <ConnectionRow key={account.id} account={account} bare={solo} actions={<>
        {account.id !== waiting?.id && <button type="button" className="app-btn" disabled={busy} onClick={() => startAdding('member')}>Reconnect</button>}
        {account.id !== usable?.id && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => setConfirming({ kind: 'disconnect', account })}>Disconnect</button>}
      </>}>
        <ConnectionControls account={account} server={server} port={port} busy={busy} run={run} />
        {account.id !== usable?.id && disconnectConfirm(account)}
      </ConnectionRow>)}
      {shared.map(account => <ConnectionRow key={account.id} account={account} bare={solo} actions={admin && <>
        <button type="button" className="app-btn" disabled={busy} onClick={() => startAdding('space')}>Replace</button>
        {account.id !== usable?.id && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => setConfirming({ kind: 'disconnect', account })}>Disconnect</button>}
      </>}>
        {admin && account.canManage && <ConnectionControls account={account} server={server} port={port} busy={busy} run={run} />}
        {account.id !== usable?.id && disconnectConfirm(account)}
      </ConnectionRow>)}
      {lentListed.map(account => <p className="mcp-note" key={account.id}>
        {account.canUse
          ? `${account.label} is shared with you by ${account.ownerLabel ?? 'another member'}. Its owner manages it.`
          : `${account.label} belongs to ${account.ownerLabel ?? 'another member'} and is not shared with you.`}
      </p>)}
      {!flowInPanel && flowing && flow}
    </Section>}
    {!hasAccounts && !flowInPanel && flowing && flow}

    <Section title="What it can do" {...(shownTools.length ? { count: shownTools.length } : {})}>
      {shownTools.length === 0 && asks.length > 0 && <>
        <p className="mcp-note">{kind === 'connected' ? `${name} is allowed to:` : `When you connect, ${name} will ask to:`}</p>
        <ul className="app-asks">{asks.map(label => <li key={label}>{label}</li>)}</ul>
      </>}
      {shownTools.length === 0 && asks.length === 0 && <p className="mcp-note">{kind === 'connected' || kind === 'unreachable'
        ? 'tm8 has not listed what this app can do yet. Press Test connection above to list it.'
        : kind === 'connect' || kind === 'reconnect'
          ? `Connect ${name} to see what it can do.`
          : `You will see what ${name} can do once it is connected.`}</p>}
      {shownTools.length > 0 && <ul className="mcp-tools">
        {listedTools.map(tool => {
          const missing = unavailableByName.get(tool.name);
          const schema = tool.inputSchema;
          return <li key={tool.name} className={missing ? 'mcp-tool--unavailable' : undefined}>
            <details>
              <summary>
                <span className="mcp-tool__name">{toolLabel(tool.name)}</span>
                {tool.description && <span className="mcp-tool__desc">{tool.description}</span>}
              </summary>
              <p className="mcp-note">Tool name: <code>{tool.name}</code></p>
              <ToolParams schema={schema} />
            </details>
            {missing && <span className="mcp-note mcp-tool__missing">Needs more Google access: {missing.join(', ') || 'an additional scope'}</span>}
          </li>;
        })}
      </ul>}
      {shownTools.length > TOOLS_SHOWN && <button type="button" className="app-btn app-btn--quiet app-tools__more" aria-expanded={allTools} onClick={() => setAllTools(!allTools)}>
        {allTools ? 'Show fewer' : `Show all ${shownTools.length}`}
      </button>}
      {/* S9: the gate is admin-only, is part of the fingerprint, and the confirm
          comes first in BOTH directions. */}
      {gateRows.map(([gate, copy]) => {
        const open = gates[gate] !== false;
        return <div key={gate} className="app-perm">
          {admin
            ? <SwitchRow label={copy.label} help={open ? copy.on : copy.off} checked={open} disabled={busy} onChange={() => setConfirming({ kind: 'gate', gate, open: !open })} />
            : <ReadOnlyRow label={copy.label} text={`${open ? copy.on : copy.off} An admin controls this.`} />}
          {confirming?.kind === 'gate' && confirming.gate === gate && <Confirm label="Confirm tool change">
            <p>This changes what {name} can do. {live.length} connected account{live.length === 1 ? '' : 's'} will need to reconnect.</p>
            <div className="mcp-actions">
              <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={() => {
                const next = confirming.open;
                setConfirming(null);
                void patchDefinition({ gates: { ...gates, [gate]: next } }, next ? 'Tool enabled.' : 'Tool disabled.');
              }}>Confirm change</button>
              <button type="button" className="app-btn app-btn--quiet" onClick={() => setConfirming(null)}>Cancel</button>
            </div>
          </Confirm>}
        </div>;
      })}
    </Section>

    {/* defaultOn is SPACE-WIDE: it joins the default set of every chat and
        session in this Space, for every member. Saying "new chats and
        sessions" without saying whose was the D4-shaped falsehood this page
        exists to stop. */}
    <Section title="Who can use it">
      {admin
        ? <>
          <SwitchRow label="On by default for everyone in this Space" checked={definition?.defaultOn === true} disabled={busy}
            help="Every member’s new chats and sessions start with this app switched on."
            onChange={next => void patchDefinition({ defaultOn: next }, 'Space default updated.')} />
          <SwitchRow label="Available to other AI apps" checked={definition?.allowExternalClients === true} disabled={busy}
            help="AI apps outside tm8 that are connected to this Space can use it too."
            onChange={next => void patchDefinition({ allowExternalClients: next }, 'External client access updated.')} />
        </>
        : <>
          <ReadOnlyRow label={definition?.defaultOn ? 'On by default for everyone in this Space' : 'Off by default'}
            text={definition?.defaultOn ? 'New chats and sessions start with this app switched on.' : 'Switch it on in a chat or session when you need it.'} />
          <ReadOnlyRow label={definition?.allowExternalClients ? 'Available to other AI apps' : 'Only inside tm8'}
            text={definition?.allowExternalClients ? 'AI apps outside tm8 that are connected to this Space can use it too.' : 'AI apps outside tm8 cannot use it.'} />
        </>}
    </Section>

    {extra}

    <section className="mcp-sec app-tech" aria-label="Technical details">
      <details open={technical} onToggle={event => setTechnical(event.currentTarget.open)}>
        <summary><h4>Technical details</h4></summary>
        {!editing && <dl className="mcp-facts">
          {server.title !== name && <><dt>Name</dt><dd><code>{server.title}</code></dd></>}
          <dt>Kind</dt><dd>{kindLabel(server)}{google ? ' (Google)' : ''} · {server.transport === 'http' ? 'HTTP' : 'stdio'}</dd>
          <dt>{server.transport === 'http' ? 'Address' : 'Command'}</dt>
          <dd><code>{server.transport === 'http' ? server.url : [server.command, ...(server.args ?? [])].join(' ')}</code></dd>
          <dt>Sign-in</dt><dd>{signInLabel(server)}</dd>
          {server.transport === 'http' && <><dt>Private networks</dt><dd>{definition?.allowPrivateNetwork ? 'Allowed' : 'Blocked'}</dd></>}
          {definition && <><dt>Tool prefix</dt><dd><code>mcp__{mcpServerKey(definition)}__</code></dd></>}
          <dt>ID</dt><dd><code>{server.id}</code></dd>
          {(provenance?.createdBy || provenance?.createdAt) && <><dt>Added</dt>
            <dd>{provenance.createdBy ? `by ${provenance.createdBy}` : ''}{provenance.createdBy && provenance.createdAt ? ' · ' : ''}{provenance.createdAt ? when(provenance.createdAt) : ''}</dd></>}
        </dl>}
        {/* What the card leaves out: the package spec, version, hash and paths a
            registry or imported connector is described by. True, and for whoever
            maintains the server, so it is here and folded. */}
        {!editing && note && <details className="mcp-fold"><summary>Technical description</summary><p>{note}</p></details>}
        {!editing && canFix && <button type="button" className="app-btn app-tech__edit" onClick={() => setEditing(true)}>Edit configuration</button>}
        {editing && <ConnectorForm server={server} busy={busy} onCancel={() => setEditing(false)} onSave={async input => {
          // §10.3: a field that changes how the connector SIGNS IN bumps the
          // security revision, and every connection then reads
          // `credential_definition_changed`. The person is told how many before
          // the write, not after it.
          if (changesSignIn(server, input)) { setConfirming({ kind: 'config', input }); return; }
          await run(() => port.patch(server, definitionPatch(input)), 'Connector saved.');
          setEditing(false);
        }} />}
        {confirming?.kind === 'config' && <Confirm label="Confirm sign-in change">
          <p>This changes how {name} signs in. {live.length} connected account{live.length === 1 ? '' : 's'} will need to reconnect.</p>
          <div className="mcp-actions">
            <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={() => {
              const input = confirming.input;
              setConfirming(null);
              void run(async () => { await port.patch(server, definitionPatch(input)); setEditing(false); }, 'Connector saved.');
            }}>Confirm change</button>
            <button type="button" className="app-btn app-btn--quiet" onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        </Confirm>}
      </details>
    </section>

    {admin && <section className="app-remove" aria-label="Remove app">
      {confirming?.kind !== 'delete' && confirming?.kind !== 'disable' && <>
        {server.enabled && <button type="button" className="app-btn app-btn--quiet" disabled={busy} onClick={() => setConfirming({ kind: 'disable' })}>Turn off {name}</button>}
        <button type="button" className="app-btn app-btn--quiet app-btn--danger" disabled={busy} onClick={() => { setTyped(''); setConfirming({ kind: 'delete' }); }}>Remove app</button>
      </>}
      {confirming?.kind === 'disable' && <Confirm label="Confirm turning off">
        <p>Turn off {name}? Chats and sessions stop using it at once. Accounts stay connected, and you can turn it back on.</p>
        <div className="mcp-actions">
          <button type="button" className="app-btn app-btn--primary" disabled={busy} onClick={() => { setConfirming(null); void patchDefinition({ enabled: false }, `${name} is off.`); }}>Turn off</button>
          <button type="button" className="app-btn app-btn--quiet" onClick={() => setConfirming(null)}>Cancel</button>
        </div>
      </Confirm>}
      {confirming?.kind === 'delete' && <Confirm label="Confirm remove" danger>
        <p>Remove {name} from this Space? {live.length} connected account{live.length === 1 ? '' : 's'} will be disconnected. This cannot be undone.</p>
        <label className="app-remove__type"><span>Type <strong>{server.title}</strong> to confirm</span>
          <input aria-label="Type the app’s name to confirm" value={typed} onChange={e => setTyped(e.target.value)} autoComplete="off" /></label>
        <div className="mcp-actions">
          <button type="button" className="app-btn app-btn--danger" disabled={busy || typed !== server.title} onClick={() => void run(async () => {
            await port.remove(server);
            setConfirming(null);
            onDeleted?.();
          }, `${name} removed.`)}>Remove app</button>
          <button type="button" className="app-btn app-btn--quiet" onClick={() => setConfirming(null)}>Cancel</button>
        </div>
      </Confirm>}
    </section>}
  </div>;
}

/**
 * The Connect Apps detail view: the app's mark, its name, one line about it
 * and its status, over the shared detail body, docked to the side as a sheet.
 *
 * `notice` is the page's own message line (a write that landed, or one that
 * did not). The sheet is modal and covers the page, so a message left behind
 * it would never be read: it is drawn here while the sheet is open.
 */
export function ConnectorDrawer({ server, port, admin, busy, run, checkNow = false, addNow = false, notice, onClose }: {
  server: McpServer;
  port: McpPort;
  admin: boolean;
  busy: boolean;
  run(action: () => Promise<unknown>, success: string): Promise<void>;
  /** Set for a connector added a moment ago: see `ConnectorDetail`'s `checkNow`. */
  checkNow?: boolean;
  /** Set when the card's own Connect opened this view: see `ConnectorDetail`'s `addNow`. */
  addNow?: boolean;
  notice?: ReactNode;
  onClose(): void;
}) {
  const name = displayName(server);
  const headingId = `mcp-app-${server.id}`;
  return <AppDetail sheet labelledBy={headingId} onClose={onClose}>
    <aside className="mcp-app-sheet" aria-label={`${name} connector`}>
      <ConnectorDetail server={server} port={port} admin={admin} busy={busy} run={run} checkNow={checkNow} addNow={addNow} onDeleted={onClose}
        head={chip => <>
          <header className="app-detail__head">
            <ConnectorLogo logo={serverLogo(server.source)} title={name} />
            <div className="app-detail__name">
              <div className="app-detail__title"><h3 id={headingId}>{name}</h3>{chip}</div>
              <p>{plainSummary(server)}</p>
            </div>
            <button type="button" className="mcp-drawer__close" onClick={onClose} aria-label="Close connector details">×</button>
          </header>
          {notice}
        </>} />
    </aside>
  </AppDetail>;
}

/**
 * The permission switches this build can draw, and the tools each one covers.
 *
 * It mirrors `MCP_CATALOG`'s `gates` (contract/mcp-catalog.ts) rather than
 * reading it, because a connector added from a catalog entry keeps only
 * `definition.gates` — the labels stay on the entry. Keeping the pair here
 * means an unknown gate key draws no switch at all instead of one labelled
 * with a raw identifier.
 */
const GATE_COPY: Record<string, { label: string; on: string; off: string }> = {
  gmailSend: {
    label: 'Allow sending email',
    on: 'Teammates can send email from the connected account.',
    off: 'Teammates can read mail and write drafts, but cannot send.',
  },
};
/**
 * The form's fields as a definition patch. `port.patch` merges onto the STORED
 * definition, so the fields the form has no input for (catalogId, serverKey,
 * firstParty, defaultOn, allowExternalClients, gates) survive untouched —
 * which is the whole reason the admin toggles do not go through `port.update`.
 */
function definitionPatch(input: McpDefinition): Partial<import('@tm8/contract').McpServerDefinition> {
  const slot = input.secretSlot || (input.transport === 'http' ? 'Authorization' : 'API_KEY');
  return {
    name: input.title, provenance: input.description || undefined, transport: input.transport,
    ...(input.transport === 'http'
      ? { url: input.url, command: undefined, args: undefined }
      : { command: input.command, args: input.args ?? [], url: undefined, stdioTrusted: input.trustedCode ?? false }),
    allowPrivateNetwork: input.allowPrivateNetwork ?? false,
    envKeys: input.auth === 'api_key' && input.transport === 'stdio' ? [slot] : [],
    headerKeys: input.auth === 'api_key' && input.transport === 'http' ? [slot] : [],
    auth: input.auth === 'none' ? { type: 'none' } : input.auth === 'api_key'
      ? { type: 'api_key', ...(input.transport === 'http' ? { headerName: slot, prefix: input.prefix ?? 'Bearer' } : { envKey: slot }) }
      : { type: 'oauth2', ...(input.issuer ? { issuer: input.issuer } : {}), ...(input.authorizationUrl ? { authorizationUrl: input.authorizationUrl } : {}), ...(input.tokenUrl ? { tokenUrl: input.tokenUrl } : {}), ...(input.clientId ? { clientId: input.clientId } : {}), ...(input.clientSecretEnv ? { clientSecretEnv: input.clientSecretEnv } : {}), scopes: input.scopes ?? [] },
  };
}

/** Does this edit touch a field in the definition FINGERPRINT (B1)? If so, every connection must reconnect. */
function changesSignIn(server: McpServer, input: McpDefinition): boolean {
  const before = server.source;
  if (!before) return true;
  if ((before.auth.type === 'oauth2' ? 'oauth' : before.auth.type) !== input.auth) return true;
  if (before.transport !== input.transport) return true;
  if (input.transport === 'http' ? before.url !== input.url : before.command !== input.command) return true;
  if (before.auth.type === 'oauth2') {
    const scopes = (before.auth.scopes ?? []).join(' ');
    if ((before.auth.issuer ?? '') !== input.issuer || (before.auth.clientId ?? '') !== (input.clientId ?? '')) return true;
    if (scopes !== (input.scopes ?? []).join(' ')) return true;
  }
  return false;
}
const GATE_TOOLS: Record<string, string[]> = { gmailSend: ['send_message'] };
/** A gate absent from the definition is OPEN (`mcpGateOpen`), so only offer one the connector actually has. */
const GATE_APPLIES = (server: McpServer, gate: string): boolean =>
  gate === 'gmailSend' && (server.source?.catalogId ?? '') === 'google.gmail';
