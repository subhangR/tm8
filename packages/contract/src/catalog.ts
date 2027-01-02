/**
 * The operation catalog (T-L12, api-design 02 §4) — canonical, transport-
 * independent operation names + their HTTP bindings, extended with the tm8
 * families (`execution.*` per R16, `entityKinds.*` per T-L4, `projects.*` +
 * `files.*` per AM-2).
 *
 * HTTP facade, CLI, and future MCP tools are projections of THIS list — never
 * parallel APIs. `status: 'reserved'` operations are part of the contract but
 * deliberately unbuilt in v1: every deployment must answer them with an honest
 * `501 not_implemented` (DEV-13), never a 404.
 *
 * Path params use `:param` notation; all paths are relative to the server
 * origin (tm8-server, port 4610 by default) and already include the `/v2`
 * mount.
 */

export type OperationKind = 'read' | 'command' | 'stream';
export type OperationStatus = 'v1' | 'reserved';

export interface OperationBinding {
  name: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'WS';
  path: string;
  kind: OperationKind;
  status: OperationStatus;
  /**
   * THIS ROW RE-DECLARES AN EXISTING BINDING; it does not add a mount.
   *
   * Every other row owns its `method path` pair exclusively, and the
   * conformance generator asserts that — a duplicate binding is normally a
   * copy-paste defect that would shadow a real route. One case is legitimate:
   * a family wants its socket DISCOVERABLE under its own name while sharing
   * one physical endpoint with another family (`containers.stream` and
   * `events.subscribe` are both `WS /v2/ws`; the socket dispatches on the
   * grant, per TM8-CONTAINERS-DESIGN §4.1).
   *
   * Declaring it here is what keeps the uniqueness invariant's teeth: an
   * alias is legal ONLY when it says so and names what it aliases, so any
   * duplicate that is a mistake still fails. Anything that MOUNTS routes
   * (the HTTP router, the WS upgrade handler, the router inventory) must skip
   * alias rows; anything that LISTS operations (discovery, the CLI catalog,
   * help) must include them — being listed is the entire point.
   */
  aliasOf?: string;
  /**
   * THE DOOR ADMITS ONLY A HUMAN SESSION: the handler is wrapped in
   * `requireHumanSession` / `requireHumanLinkSession`, whose test is
   * `isHumanAuthKind` (`./human-auth.ts`, the mirror of 083's
   * `internal.require_human_auth_kind()`). Static: a property of the door,
   * identical on every target. Discovery joins it with the caller's auth kind
   * into a row's `refused` column; the CLI reads it to tell an agent to ask
   * its human. Set op by op against the handler tables, never by prefix;
   * `humanOnly ⇔ wrapped` is asserted per registration file by the
   * server's human-only registration test.
   */
  humanOnly?: true;
}

export const BASE_PATH = '/v2';

export const OPERATIONS = [
  { name: 'tools.create', method: 'POST', path: '/v2/spaces/:spaceId/tools', kind: 'command', status: 'v1' },
  { name: 'tools.update', method: 'PATCH', path: '/v2/tools/:toolId', kind: 'command', status: 'v1' },
  { name: 'tools.get', method: 'GET', path: '/v2/tools/:toolId', kind: 'read', status: 'v1' },
  { name: 'tools.list', method: 'GET', path: '/v2/spaces/:spaceId/tools', kind: 'read', status: 'v1' },
  { name: 'tools.help', method: 'GET', path: '/v2/tools/:toolId/help', kind: 'read', status: 'v1' },
  { name: 'tools.config.set', method: 'PUT', path: '/v2/tools/:toolId/config', kind: 'command', status: 'v1' },
  { name: 'tools.config.unset', method: 'POST', path: '/v2/tools/:toolId/config/unset', kind: 'command', status: 'v1' },
  { name: 'tools.secrets.bind', method: 'POST', path: '/v2/tools/:toolId/secrets/bind', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'tools.secrets.unbind', method: 'POST', path: '/v2/tools/:toolId/secrets/unbind', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'tools.run', method: 'POST', path: '/v2/tools/:toolId/run', kind: 'command', status: 'v1' },
  { name: 'tools.runs.list', method: 'GET', path: '/v2/tools/:toolId/runs', kind: 'read', status: 'v1' },
  { name: 'tools.runs.get', method: 'GET', path: '/v2/tool-runs/:sessionId', kind: 'read', status: 'v1' },
  // loops (design of record 01a182d4 §4.1): runNow and runs.* answer 501 until PR2 registers them.
  { name: 'loops.create', method: 'POST', path: '/v2/spaces/:spaceId/loops', kind: 'command', status: 'v1' },
  { name: 'loops.update', method: 'PATCH', path: '/v2/loops/:loopId', kind: 'command', status: 'v1' },
  { name: 'loops.get', method: 'GET', path: '/v2/loops/:loopId', kind: 'read', status: 'v1' },
  { name: 'loops.list', method: 'GET', path: '/v2/spaces/:spaceId/loops', kind: 'read', status: 'v1' },
  { name: 'loops.enable', method: 'POST', path: '/v2/loops/:loopId/enable', kind: 'command', status: 'v1' },
  { name: 'loops.disable', method: 'POST', path: '/v2/loops/:loopId/disable', kind: 'command', status: 'v1' },
  { name: 'loops.pause', method: 'POST', path: '/v2/loops/:loopId/pause', kind: 'command', status: 'v1' },
  { name: 'loops.resume', method: 'POST', path: '/v2/loops/:loopId/resume', kind: 'command', status: 'v1' },
  { name: 'loops.runNow', method: 'POST', path: '/v2/loops/:loopId/run', kind: 'command', status: 'v1' },
  { name: 'loops.runs.list', method: 'GET', path: '/v2/loops/:loopId/runs', kind: 'read', status: 'v1' },
  { name: 'loops.runs.get', method: 'GET', path: '/v2/loop-runs/:runId', kind: 'read', status: 'v1' },
  { name: 'loops.runs.stop', method: 'POST', path: '/v2/loop-runs/:runId/stop', kind: 'command', status: 'v1' },
  { name: 'loops.schedule.preview', method: 'POST', path: '/v2/spaces/:spaceId/loops/schedule-preview', kind: 'read', status: 'v1' },
  // bridges (BRIDGE-ENTITY-DESIGN §3.4, B0a, migration 395). The CLI noun
  // `bridge` now names these; the reserved `bridge.fetchBlob` row (files section) keeps
  // its slot until its retirement (D11) lands with its tests. create/retarget/remove are
  // human-only in SQL, as is participants.update (420, D52); handles.claim, log.read and listen admit any session in the space (D23).
  { name: 'bridges.list', method: 'GET', path: '/v2/spaces/:spaceId/bridges', kind: 'read', status: 'v1' },
  { name: 'bridges.get', method: 'GET', path: '/v2/bridges/:bridgeId', kind: 'read', status: 'v1' },
  { name: 'bridges.create', method: 'POST', path: '/v2/spaces/:spaceId/bridges', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.update', method: 'PATCH', path: '/v2/bridges/:bridgeId', kind: 'command', status: 'v1' },
  { name: 'bridges.retarget', method: 'POST', path: '/v2/bridges/:bridgeId/retarget', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.pause', method: 'POST', path: '/v2/bridges/:bridgeId/pause', kind: 'command', status: 'v1' },
  { name: 'bridges.resume', method: 'POST', path: '/v2/bridges/:bridgeId/resume', kind: 'command', status: 'v1' },
  { name: 'bridges.remove', method: 'POST', path: '/v2/bridges/:bridgeId/remove', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.participants.list', method: 'GET', path: '/v2/bridges/:bridgeId/participants', kind: 'read', status: 'v1' },
  { name: 'bridges.participants.update', method: 'PATCH', path: '/v2/bridges/:bridgeId/participants/:externalId', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.handles.list', method: 'GET', path: '/v2/bridges/:bridgeId/handles', kind: 'read', status: 'v1' },
  { name: 'bridges.handles.claim', method: 'POST', path: '/v2/spaces/:spaceId/handles', kind: 'command', status: 'v1' },
  { name: 'bridges.log.read', method: 'GET', path: '/v2/bridges/:bridgeId/log', kind: 'read', status: 'v1' },
  { name: 'bridges.listen', method: 'POST', path: '/v2/bridges/:bridgeId/listen', kind: 'command', status: 'v1' },
  // B1b-5 (421): the caller's own connections (numbers), offered to spaces as
  // server-only credentials. begin's QR or pairing code arrives on the caller's
  // own socket as `bridge.connection.auth`, never in a response (§2.5).
  { name: 'bridges.connections.list', method: 'GET', path: '/v2/me/bridge-connections', kind: 'read', status: 'v1' },
  { name: 'bridges.connections.begin', method: 'POST', path: '/v2/me/bridge-connections', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.connections.offer', method: 'POST', path: '/v2/me/bridge-connections/:connectionId/offer', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.connections.withdraw', method: 'POST', path: '/v2/me/bridge-connections/:connectionId/withdraw', kind: 'command', status: 'v1', humanOnly: true },
  // B1b-7 (423): removing a number logs the device out and ends its bridges; the
  // group list is the owner's only, asked of the runtime live and never stored (D28).
  { name: 'bridges.connections.remove', method: 'POST', path: '/v2/me/bridge-connections/:connectionId/remove', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.conversations.list', method: 'GET', path: '/v2/me/bridge-connections/:connectionId/conversations', kind: 'read', status: 'v1', humanOnly: true },
  // A new group on the owner's number, always bridged in the same call (to a target, or
  // a new session for a teammate): owner only, and a space admin of the bridge's space,
  // checked before the group is made.
  { name: 'bridges.conversations.create', method: 'POST', path: '/v2/me/bridge-connections/:connectionId/conversations', kind: 'command', status: 'v1', humanOnly: true },
  // Q7/Q8 (D55, D56; 424): hand a bridge to another member's connection. All
  // human-only (D9: never from a group). accept asks the receiving number's
  // runtime for its live group list before the one-transaction move.
  { name: 'bridges.handover.offer', method: 'POST', path: '/v2/bridges/:bridgeId/handover', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.handover.accept', method: 'POST', path: '/v2/bridge-handovers/:handoverId/accept', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.handover.decline', method: 'POST', path: '/v2/bridge-handovers/:handoverId/decline', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.handover.withdraw', method: 'POST', path: '/v2/bridge-handovers/:handoverId/withdraw', kind: 'command', status: 'v1', humanOnly: true },
  // labels (410; BRIDGE-ENTITY-DESIGN §3.8, D27). Archive is the delete.
  { name: 'labels.list', method: 'GET', path: '/v2/spaces/:spaceId/labels', kind: 'read', status: 'v1' },
  { name: 'labels.create', method: 'POST', path: '/v2/spaces/:spaceId/labels', kind: 'command', status: 'v1' },
  { name: 'labels.update', method: 'PATCH', path: '/v2/labels/:labelId', kind: 'command', status: 'v1' },
  { name: 'labels.archive', method: 'POST', path: '/v2/labels/:labelId/archive', kind: 'command', status: 'v1' },
  // v2 §4.3: the agent's door to /work — the same server path, handles, provenance and announcement.
  { name: 'bridges.work.start', method: 'POST', path: '/v2/bridges/:bridgeId/work', kind: 'command', status: 'v1' },
  // L4 (448): an agent asks a linked member to choose, to approve one exact gated
  // action (a single-use token L3's browser guard consumes) or to give a one-time
  // value that tm8 hides and never stores. Off unless TM8_BRIDGE_ASKS=1 (501).
  { name: 'bridges.asks.open', method: 'POST', path: '/v2/bridges/:bridgeId/asks', kind: 'command', status: 'v1' },
  { name: 'bridges.asks.get', method: 'GET', path: '/v2/bridge-asks/:askId', kind: 'read', status: 'v1' },
  { name: 'bridges.asks.consume', method: 'POST', path: '/v2/bridge-asks/consume', kind: 'command', status: 'v1' },
  // 494: a campaign post approved by a quoted WhatsApp reply. open/get/consume are for a
  // running tool run only (SQL); the policy is set by the Buffer key's owner, by hand.
  // Off unless TM8_BRIDGE_POST_APPROVALS=1 (501).
  { name: 'bridges.postApprovals.open', method: 'POST', path: '/v2/bridges/:bridgeId/post-approvals', kind: 'command', status: 'v1' },
  { name: 'bridges.postApprovals.get', method: 'GET', path: '/v2/bridge-post-approvals/:approvalId', kind: 'read', status: 'v1' },
  { name: 'bridges.postApprovals.consume', method: 'POST', path: '/v2/bridge-post-approvals/:approvalId/consume', kind: 'command', status: 'v1' },
  { name: 'bridges.postApprovals.policy.get', method: 'GET', path: '/v2/tools/:toolId/post-approval-policy', kind: 'read', status: 'v1' },
  { name: 'bridges.postApprovals.policy.set', method: 'POST', path: '/v2/tools/:toolId/post-approval-policy', kind: 'command', status: 'v1', humanOnly: true },
  // D83 (432): the session a bridge lands on forks its group into a new one on the
  // same number, bridged to a new session. Not humanOnly: the owner's agentGroups
  // opt-in, the source roster and rate limits are the guards (supersedes D28 here).
  { name: 'bridges.groups.fork', method: 'POST', path: '/v2/bridges/:bridgeId/fork', kind: 'command', status: 'v1' },
  { name: 'bridges.memories.proposals.list', method: 'GET', path: '/v2/bridges/:bridgeId/memory-proposals', kind: 'read', status: 'v1' },
  { name: 'bridges.memories.proposals.resolve', method: 'POST', path: '/v2/bridges/:bridgeId/memory-proposals/:proposalId/resolve', kind: 'command', status: 'v1', humanOnly: true },
  // B3 (417, §4.6, D58): the caller's own identity links. Begin and revoke are
  // human-only in SQL; the routes sit under /v2/identity, beside the profile.
  { name: 'bridges.links.begin', method: 'POST', path: '/v2/identity/bridge-links', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'bridges.links.list', method: 'GET', path: '/v2/identity/bridge-links', kind: 'read', status: 'v1' },
  { name: 'bridges.links.revoke', method: 'POST', path: '/v2/identity/bridge-links/:linkId/revoke', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.credentials.rotate', method: 'POST', path: '/v2/mcp/credentials/:credentialId/rotate', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.servers.list', method: 'GET', path: '/v2/spaces/:spaceId/mcp/servers', kind: 'read', status: 'v1' },
  { name: 'mcp.servers.get', method: 'GET', path: '/v2/mcp/servers/:serverId', kind: 'read', status: 'v1' },
  { name: 'mcp.servers.create', method: 'POST', path: '/v2/spaces/:spaceId/mcp/servers', kind: 'command', status: 'v1' },
  { name: 'mcp.servers.update', method: 'PATCH', path: '/v2/mcp/servers/:serverId', kind: 'command', status: 'v1' },
  { name: 'mcp.servers.delete', method: 'DELETE', path: '/v2/mcp/servers/:serverId', kind: 'command', status: 'v1' },
  { name: 'mcp.servers.import', method: 'POST', path: '/v2/spaces/:spaceId/mcp/servers/import', kind: 'command', status: 'v1' },
  { name: 'mcp.servers.test', method: 'POST', path: '/v2/mcp/servers/:serverId/test', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.resolve', method: 'POST', path: '/v2/spaces/:spaceId/mcp/resolve', kind: 'read', status: 'v1' },
  { name: 'mcp.credentials.create', method: 'POST', path: '/v2/mcp/servers/:serverId/credentials', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.credentials.list', method: 'GET', path: '/v2/mcp/servers/:serverId/credentials', kind: 'read', status: 'v1' },
  { name: 'mcp.credentials.readiness', method: 'GET', path: '/v2/mcp/credentials/:credentialId/readiness', kind: 'read', status: 'v1' },
  { name: 'mcp.credentials.revoke', method: 'POST', path: '/v2/mcp/credentials/:credentialId/revoke', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.credentials.share', method: 'POST', path: '/v2/mcp/credentials/:credentialId/share', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.credentials.revokeAll', method: 'POST', path: '/v2/mcp/credentials/revoke-all', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.credentials.unshare', method: 'POST', path: '/v2/mcp/credentials/:credentialId/unshare', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.oauth.begin', method: 'POST', path: '/v2/mcp/servers/:serverId/oauth/begin', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.oauth.callback', method: 'POST', path: '/v2/mcp/oauth/callback', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.audit.list', method: 'GET', path: '/v2/spaces/:spaceId/mcp/audit', kind: 'read', status: 'v1', humanOnly: true },
  { name: 'mcp.proxy.request', method: 'POST', path: '/v2/mcp/sessions/:sessionId/servers/:serverId', kind: 'command', status: 'v1' },
  // §11. The connector catalog (§8.2) is NODE-level static data, so the Space is
  // an optional QUERY param: given one, each entry also reports where it is
  // already registered there, which is what Discover's "Added" / "Requested"
  // states read (B16).
  { name: 'mcp.catalog.list', method: 'GET', path: '/v2/mcp/catalog', kind: 'read', status: 'v1' },
  // The official MCP Registry, read live (contract/mcp-registry.ts). humanOnly:
  // both make this node reach the registry, and resolve also asks one listed
  // server whether it wants a sign-in, so an agent must not be able to drive them.
  { name: 'mcp.registry.search', method: 'GET', path: '/v2/mcp/registry', kind: 'read', status: 'v1', humanOnly: true },
  { name: 'mcp.registry.resolve', method: 'GET', path: '/v2/mcp/registry/resolve', kind: 'read', status: 'v1', humanOnly: true },
  // A MEMBER asks the Space's admins to add a connector. It creates the
  // connector UNAPPROVED — inert until an admin approves with
  // `mcp.servers.update` — plus an attention request on it (B13, §10.1).
  { name: 'mcp.servers.request', method: 'POST', path: '/v2/spaces/:spaceId/mcp/servers/request', kind: 'command', status: 'v1', humanOnly: true },
  // §5.5 / D9. Member-owned, NODE-level tokens (no `:spaceId` in the path, by
  // design): one token acts as its member across the Spaces it lists, and the
  // Space it may touch is checked per call on `/mcp`. humanOnly on all three —
  // a credential that acts as a member is minted by that member, never by their
  // agent carrying their identity — and an `mcp` token can reach none of them,
  // because every non-/mcp transport refuses it outright.
  { name: 'mcp.tokens.create', method: 'POST', path: '/v2/mcp/tokens', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'mcp.tokens.list', method: 'GET', path: '/v2/mcp/tokens', kind: 'read', status: 'v1', humanOnly: true },
  { name: 'mcp.tokens.revoke', method: 'POST', path: '/v2/mcp/tokens/:tokenId/revoke', kind: 'command', status: 'v1', humanOnly: true },
  // §6/§10.6 (S6). The provenance OUTCOME of a launch, for the session debug
  // view: the recorded root, the bearer chain nearest-hop-first, the Spaces it
  // crossed, and whether that root is still admitted to every one of them. A
  // thin pass-through of `public.mcp_session_provenance`, which owns the whole
  // rule — the debug view must not re-derive §6 from parts it can see.
  { name: 'mcp.sessions.provenance', method: 'GET', path: '/v2/mcp/sessions/:sessionId/provenance', kind: 'read', status: 'v1', humanOnly: true },
  // The caller's own GitHub repositories, read with their Agent-logins token (never the node's).
  { name: 'github.repos.list', method: 'GET', path: '/v2/github/repos', kind: 'read', status: 'v1', humanOnly: true },
  { name: 'skills.roots', method: 'GET', path: '/v2/spaces/:spaceId/skills/roots', kind: 'read', status: 'v1' },
  { name: 'skills.create', method: 'POST', path: '/v2/spaces/:spaceId/skills', kind: 'command', status: 'v1' },
  { name: 'skills.edit', method: 'PATCH', path: '/v2/skills/:id', kind: 'command', status: 'v1' },
  { name: 'skills.equip', method: 'POST', path: '/v2/skills/:id/equip', kind: 'command', status: 'v1' },
  { name: 'skills.unequip', method: 'POST', path: '/v2/skills/:id/unequip', kind: 'command', status: 'v1' },
  { name: 'skills.scan', method: 'POST', path: '/v2/spaces/:spaceId/skills/scan', kind: 'command', status: 'v1' },
  { name: 'skills.list', method: 'GET', path: '/v2/spaces/:spaceId/skills', kind: 'read', status: 'v1' },
  { name: 'skills.preview', method: 'GET', path: '/v2/spaces/:spaceId/skills/preview', kind: 'read', status: 'v1' },
  { name: 'skills.show', method: 'GET', path: '/v2/skills/:id', kind: 'read', status: 'v1' },
  // launch.suggest — Jev's launch-sheet advice (design 01a0cb80 §5.1). UI only:
  // no CLI, no dispatch, no spawn-time call. A command because it writes the
  // jev_runs / jev_calls cost rows; `requestId` in the body is its idempotency key.
  { name: 'launch.suggest', method: 'POST', path: '/v2/spaces/:spaceId/launch/suggest', kind: 'command', status: 'v1' },
  // launch.defaults — what a launch loads per selection group when nothing is
  // selected (design 01a0d348 §5.1, I9): spawn's own default loaders, read in
  // the caller's RLS tx, so the launch sheet pre-ticks exactly what spawn loads.
  { name: 'launch.defaults', method: 'GET', path: '/v2/spaces/:spaceId/launch/defaults', kind: 'read', status: 'v1' },
  // launch.claudeConnectors — the connectors of the caller's own claude.ai
  // account and the state a session would find them in. Human only: they are a
  // person's own mail and files, not something an agent looks up.
  { name: 'launch.claudeConnectors', method: 'GET', path: '/v2/spaces/:spaceId/launch/claude-connectors', kind: 'read', status: 'v1', humanOnly: true },
  // Per-kind chat defaults (entity-chat design 01a0da4e §3.4, migration 229):
  // space-wide teammate + model per entity kind. Read by any member; written
  // by a human owner/admin, the interactionProfile.setDefault gate.
  { name: 'spaces.chatDefaults.get',                      method: 'GET',    path: '/v2/spaces/:spaceId/chat-defaults',                                  kind: 'read',    status: 'v1' },
  { name: 'spaces.chatDefaults.set',                      method: 'PUT',    path: '/v2/spaces/:spaceId/chat-defaults',                                  kind: 'command', status: 'v1' },
  // identity & spaces
  { name: 'identity.get',            method: 'GET',    path: '/v2/identity',                                kind: 'read',    status: 'v1' },
  { name: 'serverConnections.list',  method: 'GET',    path: '/v2/server-connections',                      kind: 'read',    status: 'v1' },
  { name: 'serverConnections.create', method: 'POST',  path: '/v2/server-connections',                      kind: 'command', status: 'v1' },
  { name: 'serverConnections.get',   method: 'GET',    path: '/v2/server-connections/:name',                kind: 'read',    status: 'v1' },
  { name: 'serverConnections.delete', method: 'DELETE', path: '/v2/server-connections/:name',               kind: 'command', status: 'v1' },
  { name: 'spaces.list',             method: 'GET',    path: '/v2/spaces',                                  kind: 'read',    status: 'v1' },
  { name: 'spaces.create',           method: 'POST',   path: '/v2/spaces',                                  kind: 'command', status: 'v1' },
  { name: 'spaces.get',              method: 'GET',    path: '/v2/spaces/:spaceId',                         kind: 'read',    status: 'v1' },
  { name: 'spaces.update',           method: 'PATCH',  path: '/v2/spaces/:spaceId',                         kind: 'command', status: 'v1' },
  { name: 'spaces.navigation',       method: 'GET',    path: '/v2/spaces/:spaceId/navigation',              kind: 'read',    status: 'v1' },
  { name: 'spaces.home',             method: 'GET',    path: '/v2/spaces/:spaceId/home',                    kind: 'read',    status: 'v1' },
  { name: 'spaces.counts',           method: 'GET',    path: '/v2/spaces/:spaceId/counts',                  kind: 'read',    status: 'v1' },
  { name: 'spaces.settings',         method: 'GET',    path: '/v2/spaces/:spaceId/settings',                kind: 'read',    status: 'v1' },
  { name: 'spaces.configs',          method: 'GET',    path: '/v2/spaces/:spaceId/configs',                 kind: 'read',    status: 'v1' },
  { name: 'spaces.members.list',     method: 'GET',    path: '/v2/spaces/:spaceId/members',                 kind: 'read',    status: 'v1' },
  { name: 'spaces.members.updateRole', method: 'PATCH', path: '/v2/spaces/:spaceId/members/:memberId',       kind: 'command', status: 'v1', humanOnly: true },
  // G6 (migration 232): a membership ends by tombstone. Both human-only; the
  // member row and everything it authored stay. POST verbs, like invites.revoke.
  { name: 'spaces.members.remove', method: 'POST',  path: '/v2/spaces/:spaceId/members/:memberId/remove', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaces.leave',          method: 'POST',  path: '/v2/spaces/:spaceId/leave',                   kind: 'command', status: 'v1' },
  // W5 (migration 268 placeholder, K2 / decision 30): the space password. The
  // setting and the P5 admin ops; human space admins only.
  { name: 'spaces.spacePassword.setRequired',   method: 'PUT',  path: '/v2/spaces/:spaceId/space-password',                              kind: 'command', status: 'v1' },
  { name: 'spaces.members.spacePassword.reset', method: 'POST', path: '/v2/spaces/:spaceId/members/:memberId/space-password/reset', kind: 'command', status: 'v1' },
  { name: 'spaces.members.spacePassword.lock',  method: 'POST', path: '/v2/spaces/:spaceId/members/:memberId/space-password/lock',  kind: 'command', status: 'v1' },
  // Node admin turns an account off: every session refused, launched work contained (232).
  { name: 'accounts.disable',      method: 'POST',  path: '/v2/accounts/:accountId/disable',             kind: 'command', status: 'v1' },
  // Space links (W6, migrations 250/251). Every write is human-only in SQL;
  // list is open to every home member and carries no secret.
  { name: 'spaceLinks.list',     method: 'GET',    path: '/v2/spaces/:spaceId/space-links',   kind: 'read',    status: 'v1' },
  { name: 'spaceLinks.add',      method: 'POST',   path: '/v2/spaces/:spaceId/space-links',   kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.login',    method: 'POST',   path: '/v2/space-links/:linkId/login',     kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.relogin',  method: 'POST',   path: '/v2/space-links/:linkId/relogin',   kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.logout',   method: 'POST',   path: '/v2/space-links/:linkId/logout',    kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.remove',   method: 'POST',   path: '/v2/space-links/:linkId/remove',    kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.setSpawn', method: 'PATCH',  path: '/v2/space-links/:linkId/spawn',     kind: 'command', status: 'v1', humanOnly: true },
  // W7: one op in the target, as the calling agent's launching member, minus
  // the refused set (SPACE_LINK_REFUSED). `:link` is the caller's alias or the link id.
  { name: 'spaceLinks.invoke',   method: 'POST',   path: '/v2/spaces/:spaceId/space-links/:link/invoke', kind: 'command', status: 'v1' },
  // W7: the home-space audit of invokes — the member's own rows, all rows for a home admin.
  { name: 'spaceLinks.audit',    method: 'GET',    path: '/v2/space-links/:linkId/audit',     kind: 'read',    status: 'v1' },
  // 278 (D2): the TARGET side. An admin of :spaceId sees the links into it and
  // the calls made through them, and revokes or restores a link. Reads pass a
  // link; revoke/restore are human-only in SQL and refused through a link.
  { name: 'spaceLinks.inbound.list',    method: 'GET',  path: '/v2/spaces/:spaceId/space-links/inbound',                 kind: 'read',    status: 'v1' },
  { name: 'spaceLinks.inbound.audit',   method: 'GET',  path: '/v2/spaces/:spaceId/space-links/inbound/audit',           kind: 'read',    status: 'v1' },
  { name: 'spaceLinks.inbound.revoke',  method: 'POST', path: '/v2/spaces/:spaceId/space-links/inbound/:linkId/revoke',  kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaceLinks.inbound.restore', method: 'POST', path: '/v2/spaces/:spaceId/space-links/inbound/:linkId/restore', kind: 'command', status: 'v1', humanOnly: true },
  // W9c (301): a member of :spaceId lets a space on ANOTHER server act here as
  // them; returns a one-time pairing code for that server's spaceLinks.login.
  { name: 'spaceLinks.inbound.grant',   method: 'POST', path: '/v2/spaces/:spaceId/space-links/inbound/grant',           kind: 'command', status: 'v1', humanOnly: true },
  // L3 (279): an entity's references into linked spaces. Not edges (D3); add
  // needs the caller's own signed-in link (D7) and reads B through it first.
  { name: 'entities.refs.list',   method: 'GET',    path: '/v2/entities/:id/refs',             kind: 'read',    status: 'v1' },
  { name: 'entities.refs.add',    method: 'POST',   path: '/v2/entities/:id/refs',             kind: 'command', status: 'v1' },
  { name: 'entities.refs.remove', method: 'DELETE', path: '/v2/entities/:id/refs/:refId',      kind: 'command', status: 'v1' },
  // Remote servers (W8, 261): `server` entities over 044's read-only rows.
  // add/adopt/remove are human-only in SQL; no response carries a gate token.
  { name: 'servers.list',   method: 'GET',  path: '/v2/spaces/:spaceId/servers',  kind: 'read',    status: 'v1' },
  { name: 'servers.get',    method: 'GET',  path: '/v2/servers/:serverId',        kind: 'read',    status: 'v1' },
  { name: 'servers.add',    method: 'POST', path: '/v2/servers',                  kind: 'command', status: 'v1', humanOnly: true },
  { name: 'servers.adopt',  method: 'POST', path: '/v2/servers/adopt',            kind: 'command', status: 'v1', humanOnly: true },
  { name: 'servers.remove', method: 'POST', path: '/v2/servers/:serverId/remove', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'servers.probe',  method: 'POST', path: '/v2/servers/:serverId/probe',  kind: 'command', status: 'v1' },
  { name: 'spaces.invites.list',     method: 'GET',    path: '/v2/spaces/:spaceId/invites',                 kind: 'read',    status: 'v1' },
  { name: 'spaces.invites.create',   method: 'POST',   path: '/v2/spaces/:spaceId/invites',                 kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaces.invites.revoke',   method: 'POST',   path: '/v2/spaces/:spaceId/invites/:inviteId/revoke', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'spaces.invites.redeem',   method: 'POST',   path: '/v2/invites/redeem',                          kind: 'command', status: 'v1' },
  { name: 'spaces.taskAxes.list',    method: 'GET',    path: '/v2/spaces/:spaceId/task-axes',               kind: 'read',    status: 'v1' },
  { name: 'spaces.taskAxes.create',  method: 'POST',   path: '/v2/spaces/:spaceId/task-axes',               kind: 'command', status: 'v1' },
  { name: 'spaces.taskAxes.update',  method: 'PATCH',  path: '/v2/spaces/:spaceId/task-axes/:axisId',       kind: 'command', status: 'v1' },
  { name: 'spaces.taskAxes.delete',  method: 'DELETE', path: '/v2/spaces/:spaceId/task-axes/:axisId',       kind: 'command', status: 'v1' },
  // W4 (132): per-type status vocabularies. Upsert, not create+update — the
  // natural key is (space, type value) and the UI edits one row per value.
  { name: 'spaces.taskWorkflows.list',   method: 'GET',    path: '/v2/spaces/:spaceId/task-workflows',             kind: 'read',    status: 'v1' },
  { name: 'spaces.taskWorkflows.upsert', method: 'POST',   path: '/v2/spaces/:spaceId/task-workflows',             kind: 'command', status: 'v1' },
  { name: 'spaces.taskWorkflows.delete', method: 'DELETE', path: '/v2/spaces/:spaceId/task-workflows/:workflowId', kind: 'command', status: 'v1' },
  // Phase 2 (148): the real workflow tables — open, user-named states each
  // carrying one of the four closed categories. SUPERSEDES taskWorkflows above,
  // which stays read-only until phase 6 retires the `type` axis. Upsert is
  // WHOLE-DOCUMENT (states and transitions ride along) because every invariant
  // here is about a workflow as a whole; same reasoning that put `statuses` on
  // the taskWorkflows upsert rather than shipping an add-status op.
  { name: 'spaces.workflows.list',   method: 'GET',    path: '/v2/spaces/:spaceId/workflows',             kind: 'read',    status: 'v1' },
  { name: 'spaces.workflows.upsert', method: 'POST',   path: '/v2/spaces/:spaceId/workflows',             kind: 'command', status: 'v1' },
  { name: 'spaces.workflows.delete', method: 'DELETE', path: '/v2/spaces/:spaceId/workflows/:workflowId', kind: 'command', status: 'v1' },
  { name: 'spaces.leaderboard',      method: 'GET',    path: '/v2/spaces/:spaceId/leaderboard',             kind: 'read',    status: 'v1' },
  { name: 'spaces.awards',           method: 'GET',    path: '/v2/spaces/:spaceId/awards',                  kind: 'read',    status: 'v1' },

  // entities — uniform operations (02 §3.1)
  { name: 'entities.get',            method: 'GET',    path: '/v2/entities/:id',                            kind: 'read',    status: 'v1' },
  { name: 'entities.create',         method: 'POST',   path: '/v2/entities',                                kind: 'command', status: 'v1' },
  { name: 'entities.patch',          method: 'PATCH',  path: '/v2/entities/:id',                            kind: 'command', status: 'v1' },
  // The authored selection header (headers design 01a0d31e §9.2): its own
  // door, not a `content.header` patch member, because the header has its own
  // version and never moves `entities.version` (migration 216).
  { name: 'entities.header.set',     method: 'PUT',    path: '/v2/entities/:id/header',                     kind: 'command', status: 'v1' },
  { name: 'entities.header.clear',   method: 'DELETE', path: '/v2/entities/:id/header',                     kind: 'command', status: 'v1' },
  { name: 'attentionRequests.list',  method: 'GET',    path: '/v2/attention-requests',                      kind: 'read',    status: 'v1' },
  { name: 'attentionRequests.create',method: 'POST',   path: '/v2/entities/:entityId/attention-requests',   kind: 'command', status: 'v1' },
  { name: 'attentionRequests.update',method: 'PATCH',  path: '/v2/attention-requests/:requestId',           kind: 'command', status: 'v1' },
  { name: 'attentionRequests.resolveEntity', method: 'POST', path: '/v2/entities/:entityId/attention-requests/resolve', kind: 'command', status: 'v1' },
  // Attention v2 S6: tm8's own conflict signal, raised and cleared by the CLI's worktree rail.
  { name: 'attentionSignals.raise',  method: 'POST',   path: '/v2/entities/:entityId/attention-signals',    kind: 'command', status: 'v1' },
  { name: 'attentionSignals.clear',  method: 'POST',   path: '/v2/entities/:entityId/attention-signals/clear', kind: 'command', status: 'v1' },
  // Attention v2 (S4, spec chapter 3 + 5): per-person Seen over the roll-up root, Undo of one resolve batch, and the raising agent's withdraw.
  { name: 'attentionRequests.markSeen', method: 'POST', path: '/v2/entities/:entityId/attention-requests/seen', kind: 'command', status: 'v1' },
  { name: 'attentionRequests.unresolve', method: 'POST', path: '/v2/attention-requests/batches/:batchId/unresolve', kind: 'command', status: 'v1' },
  { name: 'attentionRequests.withdraw', method: 'POST', path: '/v2/attention-requests/:requestId/withdraw', kind: 'command', status: 'v1' },
  { name: 'entities.move',           method: 'POST',   path: '/v2/entities/:id/move',                       kind: 'command', status: 'v1' },
  { name: 'entities.delete',         method: 'DELETE', path: '/v2/entities/:id',                            kind: 'command', status: 'v1' },
  { name: 'entities.restore',        method: 'POST',   path: '/v2/entities/:id/restore',                    kind: 'command', status: 'v1' },
  { name: 'entities.children',       method: 'GET',    path: '/v2/entities/:id/children',                   kind: 'read',    status: 'v1' },
  { name: 'entities.hierarchy',      method: 'GET',    path: '/v2/entities/:id/hierarchy',                  kind: 'read',    status: 'v1' },
  { name: 'entities.connections',    method: 'GET',    path: '/v2/entities/:id/connections',                kind: 'read',    status: 'v1' },
  { name: 'entities.versions',       method: 'GET',    path: '/v2/entities/:id/versions',                   kind: 'read',    status: 'v1' },
  { name: 'entities.activity',       method: 'GET',    path: '/v2/entities/:id/activity',                   kind: 'read',    status: 'v1' },
  { name: 'entities.react',          method: 'PUT',    path: '/v2/entities/:id/reaction',                   kind: 'command', status: 'v1' },
  { name: 'entities.points.add',     method: 'POST',   path: '/v2/entities/:id/points',                     kind: 'command', status: 'v1' },

  // entities — closed kind-command namespace (02 §3.2)
  { name: 'entities.commands.complete',   method: 'POST', path: '/v2/entities/:id/commands/complete',       kind: 'command', status: 'v1' },
  { name: 'entities.commands.work',       method: 'POST', path: '/v2/entities/:id/commands/work',           kind: 'command', status: 'v1' },
  // 299 (Spec D1 R4): end the caller's claim on a task with a hand-off note.
  { name: 'entities.commands.release',    method: 'POST', path: '/v2/entities/:id/commands/release',        kind: 'command', status: 'v1' },
  { name: 'entities.commands.pull',       method: 'POST', path: '/v2/entities/:id/commands/pull',           kind: 'command', status: 'v1' },
  { name: 'entities.commands.linkPr',     method: 'POST', path: '/v2/entities/:id/commands/link-pr',        kind: 'command', status: 'v1' },
  { name: 'entities.commands.linkCommit', method: 'POST', path: '/v2/entities/:id/commands/link-commit',    kind: 'command', status: 'v1' },
  { name: 'entities.commands.gate',       method: 'POST', path: '/v2/entities/:id/commands/gate',           kind: 'command', status: 'v1' },
  // Tick (or untick) acceptance criteria BY ID — a merge the Server does, so a
  // caller never restates the whole `acceptanceCriteria` array to change one
  // `done`. The write `task complete`'s criteria gate asks for.
  { name: 'entities.commands.tick',       method: 'POST', path: '/v2/entities/:id/commands/tick',           kind: 'command', status: 'v1' },
  { name: 'tracking.refresh',        method: 'POST',   path: '/v2/tracking/refresh',                        kind: 'command', status: 'v1' },
  // The forge WRITE door — one verb, guarded server-side (open + mergeable per
  // observed facts, checks passed, head unchanged), acting-member credential only.
  // Only a person merges: an agent session is refused and its person is asked.
  { name: 'tracking.pr.merge',       method: 'POST',   path: '/v2/tracking/pr/:id/merge',                   kind: 'command', status: 'v1', humanOnly: true },
  // The pull requests of a Space by what they need, and one of them with its checks one by one (478; work-board.ts).
  { name: 'tracking.pr.list',        method: 'GET',    path: '/v2/spaces/:spaceId/tracking/pr',             kind: 'read',    status: 'v1' },
  { name: 'tracking.pr.get',         method: 'GET',    path: '/v2/tracking/pr/:id',                         kind: 'read',    status: 'v1' },
  // What GitHub has of it now, with the person's own login (pull-request-read.ts): the edits by file, and what was said.
  { name: 'tracking.pr.files',       method: 'GET',    path: '/v2/tracking/pr/:id/files',                   kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'tracking.pr.conversation', method: 'GET',   path: '/v2/tracking/pr/:id/conversation',            kind: 'read',    status: 'v1', humanOnly: true },

  // edges
  { name: 'edges.list',              method: 'GET',    path: '/v2/edges',                                   kind: 'read',    status: 'v1' },
  { name: 'edges.create',            method: 'POST',   path: '/v2/edges',                                   kind: 'command', status: 'v1' },
  { name: 'edges.patch',             method: 'PATCH',  path: '/v2/edges/:edgeId',                           kind: 'command', status: 'v1' },
  { name: 'edges.delete',            method: 'DELETE', path: '/v2/edges/:edgeId',                           kind: 'command', status: 'v1' },
  { name: 'edgeTypes.list',          method: 'GET',    path: '/v2/edge-types',                              kind: 'read',    status: 'v1' },

  // messages (anchor-first addressing, 02 §3.4)
  { name: 'messages.list',           method: 'GET',    path: '/v2/entities/:anchorId/messages',             kind: 'read',    status: 'v1' },
  { name: 'messages.post',           method: 'POST',   path: '/v2/messages',                                kind: 'command', status: 'v1' },
  { name: 'messages.edit',           method: 'PATCH',  path: '/v2/messages/:id',                            kind: 'command', status: 'v1' },
  { name: 'messages.delete',         method: 'DELETE', path: '/v2/messages/:id',                            kind: 'command', status: 'v1' },

  // chat — create the chat entity and post its opening turn, in one command.
  // Every later turn, from a human or from another agent, still travels through
  // messages.post anchored on the chat; there is no second write path.
  { name: 'chat.start',              method: 'POST',   path: '/v2/chats',                                   kind: 'command', status: 'v1' },
  // 276 — move a running chat onto another model. Sticky: it changes the chat,
  // and every turn claimed afterwards runs on the new model. A turn already
  // claimed keeps the model it was stamped with.
  { name: 'chat.setCredentials', method: 'POST', path: '/v2/chats/:id/credentials', kind: 'command', status: 'v1' },
  { name: 'chat.setModel',           method: 'POST',   path: '/v2/chats/:id/model',                         kind: 'command', status: 'v1' },
  // Stop the running turn (the composer's ■ / Esc). Before this the UI had a
  // Stop button and the server had no operation behind it.
  { name: 'chat.interrupt',          method: 'POST',   path: '/v2/chats/:id/interrupt',                     kind: 'command', status: 'v1' },
  // G4 — change a LIVE thread's connectors. Before this, a chat's selection was
  // written once at creation (`save_chat_mcp_selections`, `on conflict do
  // nothing`) and there was no way to change it afterwards.
  // No `humanOnly` flag: the chat family carries its own guard
  // (`refuseChatRuntimeBearer`, chat/handlers.ts) rather than
  // `requireHumanSession`, and the flag's invariant is "flagged iff wrapped in
  // requireHuman(Link)Session". `test/chat/handlers-human-only.test.ts` holds
  // every chat.* operation to the refusal instead, this one included.
  { name: 'chat.setMcpSelections',   method: 'POST',   path: '/v2/chats/:id/mcp-selections',                kind: 'command', status: 'v1' },
  // §10.4 — READ the stored selection back. The write above answers the stored
  // value, which is enough for the client that made it and no use at all to the
  // one that merely OPENED the thread: §10.4's sheet has to say "Using: Space
  // defaults" or "Using: Custom" before the user touches anything, and since
  // 354 that distinction IS the row's existence (S21: no row = defaults).
  //
  // `humanOnly`, UNLIKE its sibling above, and the asymmetry is not an
  // oversight. The write's human gate is layer 2 in SQL —
  // `update_chat_mcp_selections` calls `internal.require_human_auth_kind()` —
  // so the family's own `refuseChatRuntimeBearer` is all layer 1 needs there.
  // `read_mcp_launch_selections` (298) has NO such gate: it checks
  // `internal.entity_readable` and nothing else, so an agent session would
  // read it. This door therefore carries `requireHumanSession` for real, and
  // the flag says so.
  { name: 'chat.getMcpSelections',   method: 'GET',    path: '/v2/chats/:id/mcp-selections',                kind: 'read',    status: 'v1', humanOnly: true },

  // collections / graph / placements / undo
  { name: 'collections.query',       method: 'POST',   path: '/v2/collections/query',                       kind: 'read',    status: 'v1' },
  { name: 'collections.addItem',     method: 'POST',   path: '/v2/collections/:id/items',                   kind: 'command', status: 'v1' },
  { name: 'collections.removeItem',  method: 'DELETE', path: '/v2/collections/:id/items/:entityId',         kind: 'command', status: 'v1' },
  // Product crafts (472): a person's answer to one of a craft's three approvals. The rest of a
  // product rides doors that exist: `craftType` on entities.create, `role` on collections.addItem.
  { name: 'crafts.approvals.record', method: 'POST',   path: '/v2/crafts/:craftId/approvals',               kind: 'command', status: 'v1', humanOnly: true },
  { name: 'graph.query',             method: 'POST',   path: '/v2/graph/query',                             kind: 'read',    status: 'v1' },
  { name: 'placements.apply',        method: 'POST',   path: '/v2/placements',                              kind: 'command', status: 'v1' },
  { name: 'commands.undo',           method: 'POST',   path: '/v2/undo',                                    kind: 'command', status: 'v1' },

  // search — ranked full-text and semantic search across one Space (docs/features/search/DESIGN.md)
  { name: 'search.query',            method: 'GET',    path: '/v2/search',                                  kind: 'read',    status: 'v1' },

  // projects — linked resources, space↔project M2M (AM-2 §1, T-D17)
  { name: 'projects.list',           method: 'GET',    path: '/v2/projects',                                kind: 'read',    status: 'v1' },
  { name: 'projects.create',         method: 'POST',   path: '/v2/projects',                                kind: 'command', status: 'v1' },
  { name: 'projects.directories.list', method: 'GET',  path: '/v2/project-directories',                     kind: 'read',    status: 'v1' },
  { name: 'projects.get',            method: 'GET',    path: '/v2/projects/:projectId',                     kind: 'read',    status: 'v1' },
  { name: 'projects.contention',     method: 'GET',    path: '/v2/projects/:projectId/contention',          kind: 'read',    status: 'v1' },
  { name: 'projects.branches.list',  method: 'GET',    path: '/v2/projects/:projectId/branches',            kind: 'read',    status: 'v1' },
  // Tier 1 file reads: the path is a `?path=` QUERY pathspec (a file path
  // cannot ride a route segment); the directory git runs in always comes from
  // the project row. Authorization is exactly `projects.get`'s.
  { name: 'projects.file.history',   method: 'GET',    path: '/v2/projects/:projectId/file-history',        kind: 'read',    status: 'v1' },
  { name: 'projects.file.blame',     method: 'GET',    path: '/v2/projects/:projectId/blame',               kind: 'read',    status: 'v1' },
  { name: 'projects.update',         method: 'PATCH',  path: '/v2/projects/:projectId',                     kind: 'command', status: 'v1' },
  { name: 'projects.link',           method: 'POST',   path: '/v2/spaces/:spaceId/projects',                kind: 'command', status: 'v1' },
  // W11 (migration 234): a folder is the gate's and is granted to ONE space
  // (`gate.folders.*`); the space's project is its own entity, listed to
  // members without a path and named by a space admin on a folder granted to
  // that space. `projects.link` stays (decision 29): only a loopback-only
  // `single` node may link one folder into several spaces.
  { name: 'spaces.projects.list',    method: 'GET',    path: '/v2/spaces/:spaceId/projects',                kind: 'read',    status: 'v1' },
  { name: 'spaces.projects.create',  method: 'POST',   path: '/v2/spaces/:spaceId/projects/create',         kind: 'command', status: 'v1' },
  // A space admin's GitHub clone (task 01a13574): a JOB, because a clone can
  // outlast any HTTP deadline. `clone` answers 202 with the job; the get reads
  // its status until it lands on `succeeded` (with the space's project) or
  // `failed`. The token never reaches the request, the remote or a log.
  { name: 'spaces.projects.clone',         method: 'POST', path: '/v2/spaces/:spaceId/projects/clone',              kind: 'command', status: 'v1' },
  { name: 'spaces.projects.cloneJobs.get', method: 'GET',  path: '/v2/spaces/:spaceId/projects/clone-jobs/:jobId', kind: 'read',    status: 'v1' },
  { name: 'gate.folders.list',       method: 'GET',    path: '/v2/gate/folders',                            kind: 'read',    status: 'v1' },
  { name: 'gate.folders.create',     method: 'POST',   path: '/v2/gate/folders',                            kind: 'command', status: 'v1' },
  { name: 'projects.unlink',         method: 'DELETE', path: '/v2/spaces/:spaceId/projects/:projectId',     kind: 'command', status: 'v1' },
  { name: 'projects.files.list',     method: 'GET',    path: '/v2/projects/:projectId/files',               kind: 'read',    status: 'v1' },
  { name: 'projects.files.attach',   method: 'POST',   path: '/v2/projects/:projectId/files/attach',        kind: 'command', status: 'v1' },
  // Reading one file's CONTENT out of a connected project folder — the viewer
  // half of `projects.files.list`'s picker. Answers a DTO with a NAMED refusal,
  // never raw bytes and never an inline document, so nothing off a project's
  // disk gets a document context on the app origin (FILES-DESIGN §4.4).
  { name: 'projects.files.read',     method: 'GET',    path: '/v2/projects/:projectId/files/content',       kind: 'read',    status: 'v1' },
  // A whole subtree as one zip. This is the one project-disk read that answers
  // BYTES rather than a DTO, and it does not weaken §4.4: an archive is
  // `application/zip` with an unconditional `attachment` disposition, so there
  // is no browser context in which it becomes a document on the app origin.
  // The response is chunked — a STORED zip's length is not known until the
  // central directory is written, and a guessed content-length is worse than
  // none.
  { name: 'projects.files.archive',  method: 'GET',    path: '/v2/projects/:projectId/files/archive',       kind: 'read',    status: 'v1' },

  // Browser-originated project folder import. Unlike projects.files.*, these
  // operations never read a path on the browser's machine: init freezes a
  // relative-path manifest and returns raw-byte grants, complete reconstructs
  // it beneath a server-authorized destination, and abort removes staging.

  // Browser-originated project folder import. Unlike projects.files.*, these
  // operations never read a path on the browser's machine: init freezes a
  // relative-path manifest and returns raw-byte grants, complete reconstructs
  // it beneath a server-authorized destination, and abort removes staging.
  { name: 'projects.folderUploads.init',     method: 'POST', path: '/v2/spaces/:spaceId/project-folder-uploads',            kind: 'command', status: 'v1' },
  { name: 'projects.folderUploads.complete', method: 'POST', path: '/v2/project-folder-uploads/:folderUploadId/complete',  kind: 'command', status: 'v1' },
  { name: 'projects.folderUploads.abort',    method: 'POST', path: '/v2/project-folder-uploads/:folderUploadId/abort',     kind: 'command', status: 'v1' },

  // files.* blob lifecycle (AM-2 §2, 03 §6); download returns bytes, not the JSON envelope
  { name: 'files.uploadInit',        method: 'POST',   path: '/v2/files/uploads',                           kind: 'command', status: 'v1' },
  { name: 'files.uploadComplete',    method: 'POST',   path: '/v2/files/uploads/:uploadId/complete',        kind: 'command', status: 'v1' },
  { name: 'files.uploadAbort',       method: 'POST',   path: '/v2/files/uploads/:uploadId/abort',           kind: 'command', status: 'v1' },
  { name: 'files.download',          method: 'GET',    path: '/v2/files/:fileEntityId/download',            kind: 'read',    status: 'v1' },
  // cross-node blob fetch over the asymmetric bridge — Phase 2, honest 501 (DEV-13)
  { name: 'bridge.fetchBlob',        method: 'GET',    path: '/v2/bridge/blobs/:fileEntityId',              kind: 'read',    status: 'reserved' },

  // per-member read state
  { name: 'inbox.list',              method: 'GET',    path: '/v2/inbox',                                   kind: 'read',    status: 'v1' },
  { name: 'inbox.markRead',          method: 'PUT',    path: '/v2/inbox/:notificationId/read',              kind: 'command', status: 'v1' },
  { name: 'entities.markSeen', method: 'PUT', path: '/v2/entities/:id/seen', kind: 'command', status: 'v1', humanOnly: true },
  { name: 'readMarks.upsert',        method: 'PUT',    path: '/v2/read-marks/:anchorId',                    kind: 'command', status: 'v1' },

  // saved views
  { name: 'savedViews.list',         method: 'GET',    path: '/v2/spaces/:spaceId/saved-views',             kind: 'read',    status: 'v1' },
  { name: 'savedViews.create',       method: 'POST',   path: '/v2/saved-views',                             kind: 'command', status: 'v1' },
  { name: 'savedViews.update',       method: 'PATCH',  path: '/v2/saved-views/:viewId',                     kind: 'command', status: 'v1' },
  { name: 'savedViews.delete',       method: 'DELETE', path: '/v2/saved-views/:viewId',                     kind: 'command', status: 'v1' },

  // palette actions (capability discovery, UI contract §3)
  { name: 'actions.list',            method: 'GET',    path: '/v2/actions',                                 kind: 'read',    status: 'v1' },

  // events — one socket (T-L10/04 §2.3) + polling catch-up fallback
  { name: 'events.subscribe',        method: 'WS',     path: '/v2/ws',                                      kind: 'stream',  status: 'v1' },
  { name: 'events.poll',             method: 'GET',    path: '/v2/spaces/:spaceId/events',                  kind: 'read',    status: 'v1' },
  // The scoped change feed (spec doc 01a0cf35): "did anything I care about
  // change since seq N?" answered as a per-entity digest, not a replay.
  { name: 'events.changes',          method: 'GET',    path: '/v2/spaces/:spaceId/events/changes',          kind: 'read',    status: 'v1' },
  { name: 'presence.get',            method: 'GET',    path: '/v2/entities/:id/presence',                   kind: 'read',    status: 'v1' },

  // Workspace remote bridge (Spec C, doc 01a1111d-589e): agents and the CLI
  // drive the caller's OWN live Workspace windows. The window side rides
  // `events.subscribe` as `workspace.*` control frames; nothing is durable.
  { name: 'workspace.instances.list', method: 'GET',   path: '/v2/spaces/:spaceId/workspace/instances',     kind: 'read',    status: 'v1' },
  { name: 'workspace.inspect',       method: 'GET',    path: '/v2/spaces/:spaceId/workspace/inspect',       kind: 'read',    status: 'v1' },
  { name: 'workspace.command',       method: 'POST',   path: '/v2/spaces/:spaceId/workspace/commands',      kind: 'command', status: 'v1' },
  // Spec D (doc 01a11171-3aba): the caller's STORED workspace, readable and
  // writable with no window open.
  { name: 'workspace.get',           method: 'GET',    path: '/v2/spaces/:spaceId/workspace',               kind: 'read',    status: 'v1' },
  { name: 'workspace.drafts.patch',  method: 'POST',   path: '/v2/spaces/:spaceId/workspace/drafts/:draftId', kind: 'command', status: 'v1' },
  // Multiple workspaces (API doc 01a115c4 §5.6): the caller's workspaces in
  // the space. Plural path = the list; the singular one = a workspace's content.
  { name: 'workspace.list',          method: 'GET',    path: '/v2/spaces/:spaceId/workspaces',              kind: 'read',    status: 'v1' },
  // §5.7–§5.11: managing the list. Creating never switches; an agent's switch
  // or delete never applies (D6); reorder is the human's alone.
  { name: 'workspace.create',        method: 'POST',   path: '/v2/spaces/:spaceId/workspaces',              kind: 'command', status: 'v1' },
  { name: 'workspace.update',        method: 'PATCH',  path: '/v2/spaces/:spaceId/workspaces/:workspaceId', kind: 'command', status: 'v1' },
  { name: 'workspace.reorder',       method: 'POST',   path: '/v2/spaces/:spaceId/workspaces/:workspaceId/move', kind: 'command', status: 'v1' },
  { name: 'workspace.delete',        method: 'DELETE', path: '/v2/spaces/:spaceId/workspaces/:workspaceId', kind: 'command', status: 'v1' },
  { name: 'workspace.switch',        method: 'POST',   path: '/v2/spaces/:spaceId/workspaces/:workspaceId/activate', kind: 'command', status: 'v1' },
  // §5.12: the human's answer to an agent's Switch/Stay or Delete/Keep prompt
  // (D8: the prompts live in the node's memory). Humans only.
  { name: 'workspace.prompts.resolve', method: 'POST', path: '/v2/spaces/:spaceId/workspace/prompts/:promptId', kind: 'command', status: 'v1' },
  // Craft workspaces (Craft redesign doc 01a1255d §3, §4): the caller's tabs on
  // each craft, and their open-crafts list. Hidden from the Home list above.
  { name: 'workspace.crafts.list',   method: 'GET',    path: '/v2/spaces/:spaceId/craft-workspaces',        kind: 'read',    status: 'v1' },
  { name: 'workspace.crafts.get',    method: 'GET',    path: '/v2/spaces/:spaceId/craft-workspaces/:craftId', kind: 'read',  status: 'v1' },
  { name: 'workspace.crafts.command', method: 'POST',  path: '/v2/spaces/:spaceId/craft-workspaces/:craftId/commands', kind: 'command', status: 'v1' },

  // execution.* family (R16) — server-hosted PTY is the only spawn path (AM-1)
  { name: 'execution.spawn',          method: 'POST',  path: '/v2/execution/spawn',                         kind: 'command', status: 'v1' },
  // A VANILLA TERMINAL (101) — a shell session with no agent attached. Its own
  // door rather than a flag on `execution.spawn`, because spawn's body IS agent
  // setup (persona authorization, manifest, agent token, profile pin, trust
  // probes) and none of it applies. See `ExecutionTerminalStartInput`.
  { name: 'execution.terminal.start', method: 'POST',  path: '/v2/execution/terminal',                      kind: 'command', status: 'v1' },
  { name: 'execution.prompt',         method: 'POST',  path: '/v2/entities/:id/commands/prompt',            kind: 'command', status: 'v1' },
  { name: 'execution.terminate',      method: 'POST',  path: '/v2/entities/:id/commands/terminate',         kind: 'command', status: 'v1' },
  { name: 'execution.streams.attach', method: 'POST',  path: '/v2/entities/:id/commands/streams-attach',    kind: 'command', status: 'v1' },
  { name: 'execution.resume',         method: 'POST',  path: '/v2/entities/:id/commands/resume',            kind: 'command', status: 'v1' },
  // 299 (Spec D1 §4.1): settle the session's OUTCOME as completed — receipt +
  // claim check. A separate door from `entities.commands.complete` so it can
  // name a receipt and close the process; the row tick routes to the same SQL.
  { name: 'execution.complete',       method: 'POST',  path: '/v2/entities/:id/commands/complete-session',  kind: 'command', status: 'v1' },
  // 187 — the session's own sharing dials. A command on the session entity
  // rather than a field on `entities.patch`, because the guard is not "may you
  // edit this row" but "may you widen who sees its BYTES", and only the owner
  // or a space admin may answer that.
  { name: 'execution.sessions.share', method: 'POST',  path: '/v2/entities/:id/commands/sharing',           kind: 'command', status: 'v1' },
  // The session's CLI command journal. The bytes live on the node's disk at
  // `<dataDir>/journals/<sessionId>.jsonl`, written by the teammate's own `tm8`
  // invocations — NOT in the database. This op is the ONLY way they reach a
  // browser, and it is deliberately keyed by work_session id rather than by
  // path: the handler computes the filename itself from a validated UUID, so
  // no request can ever name a file. See TM8-CLI-SESSION-COMMAND-JOURNAL §11.
  { name: 'execution.journal',        method: 'GET',   path: '/v2/work-sessions/:workSessionId/journal',    kind: 'read',    status: 'v1' },
  // How the session was CONFIGURED, as opposed to what it then did. The stored
  // spawn manifest (persona, resolved launch posture, command-network policy,
  // workdir, project trust, interaction-profile pin, tasks), the environment
  // variable NAMES, and the two verbatim prompts the agent was launched with.
  // All of it is read back out of `public.session_manifests` under the caller's
  // claims; none of it is recomposed, because a recomposed prompt describes the
  // build doing the reading rather than the launch being inspected. Pairs with
  // `execution.journal` on one debug surface: told, then did.
  { name: 'execution.launch',         method: 'GET',   path: '/v2/work-sessions/:workSessionId/launch',     kind: 'read',    status: 'v1' },
  // A session's boot, and nothing else (404): status, boot phase, the ended
  // reason. One row read, for a caller that follows a launch it was answered
  // at admission for (`tm8 session spawn`'s wait) without paying for the full
  // entity detail on every poll.
  { name: 'execution.bootState',      method: 'GET',   path: '/v2/work-sessions/:workSessionId/boot',       kind: 'read',    status: 'v1' },
  // The session git rail (Git UI wave): the #76 verbs behind the facade so a
  // BROWSER can drive them — the CLI runs argv git on its own machine; a
  // browser has no machine. The worktree path is resolved server-side from
  // the graph (`in_worktree` edge → `public.worktrees` row); no request ever
  // names a filesystem path, `execution.journal`'s discipline. Reads cap
  // their output (digest+partial, the transcript precedent); a session with
  // no worktree answers `available:false` with a named reason, never a 500.
  { name: 'execution.gitStatus',      method: 'GET',   path: '/v2/work-sessions/:workSessionId/git/status',      kind: 'read',    status: 'v1' },
  { name: 'execution.gitDiff',        method: 'GET',   path: '/v2/work-sessions/:workSessionId/git/diff',        kind: 'read',    status: 'v1' },
  // What a session WITHOUT a worktree changed: the git checkouts in its own
  // working directory, read-only. Paths derive from the session row only.
  { name: 'execution.gitCheckouts',   method: 'GET',   path: '/v2/work-sessions/:workSessionId/git/checkouts',      kind: 'read',    status: 'v1' },
  { name: 'execution.gitCheckoutDiff', method: 'GET',  path: '/v2/work-sessions/:workSessionId/git/checkouts/diff', kind: 'read',    status: 'v1' },
  { name: 'execution.gitCheckpoint',  method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/checkpoint',  kind: 'command', status: 'v1' },
  { name: 'execution.gitRollback',    method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/rollback',    kind: 'command', status: 'v1' },
  { name: 'execution.gitCommit',      method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/commit',      kind: 'command', status: 'v1' },
  // Stage/UNSTAGE without committing — the review half of the commit verb.
  // Unstage is a path-scoped MIXED reset; no working-tree bytes move.
  { name: 'execution.gitStage',       method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/stage',       kind: 'command', status: 'v1' },
  { name: 'execution.gitMerge',       method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/merge',       kind: 'command', status: 'v1' },
  // Tier 2 completion (same laws as the six above): cherry-pick and stash
  // obey merge's abort-verify-surface contract — a conflict is DATA with the
  // worktree restored clean; branch delete/rename refuse checked-out and
  // protected branches, and the destructive gates (unmerged delete, stash
  // drop) require an explicit force. Stash LIST rides on execution.gitStatus.
  { name: 'execution.gitCherryPick',  method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/cherry-pick', kind: 'command', status: 'v1' },
  { name: 'execution.gitBranch',      method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/branch',      kind: 'command', status: 'v1' },
  { name: 'execution.gitStash',       method: 'POST',  path: '/v2/work-sessions/:workSessionId/git/stash',       kind: 'command', status: 'v1' },

  // custom entity kinds (T-L4, R7–R9)
  { name: 'entityKinds.list',        method: 'GET',    path: '/v2/spaces/:spaceId/entity-kinds',            kind: 'read',    status: 'v1' },
  { name: 'entityKinds.create',      method: 'POST',   path: '/v2/spaces/:spaceId/entity-kinds',            kind: 'command', status: 'v1' },
  { name: 'entityKinds.update',      method: 'PATCH',  path: '/v2/spaces/:spaceId/entity-kinds/:kind',      kind: 'command', status: 'v1' },

  // voice channels (Discord-style, self-hosted LiveKit SFU) — audio never
  // touches tm8-server; this op only mints the room-join grant (voice plan §2).
  // The LiveKit webhook is a server-to-server callback, not a client op, so it
  // is registered directly on the HTTP router rather than in this catalog.
  { name: 'voice.token.create',      method: 'POST',   path: '/v2/entities/:id/commands/voice-token',       kind: 'command', status: 'v1', humanOnly: true },

  // W0 dossier A01-A20 — adopted additive rows, exact frozen order
  { name: 'spaces.menu.get',                              method: 'GET',    path: '/v2/spaces/:spaceId/menu',                                           kind: 'read',    status: 'v1' },
  { name: 'spaces.menu.update',                           method: 'PUT',    path: '/v2/spaces/:spaceId/menu',                                           kind: 'command', status: 'v1' },
  { name: 'spaces.defaultChannel.set',                    method: 'PUT',    path: '/v2/spaces/:spaceId/default-channel',                                kind: 'command', status: 'v1' },
  { name: 'projects.associations.correct',                method: 'POST',   path: '/v2/entities/:artifactId/commands/correct-project-association',        kind: 'command', status: 'v1' },
  { name: 'handoffs.send',                                method: 'POST',   path: '/v2/work-sessions/:workSessionId/handoffs',                           kind: 'command', status: 'v1' },
  { name: 'handoffs.list',                                method: 'GET',    path: '/v2/work-sessions/:workSessionId/handoffs',                           kind: 'read',    status: 'v1' },
  { name: 'handoffs.withdraw',                            method: 'POST',   path: '/v2/handoffs/:handoffId/withdraw',                                   kind: 'command', status: 'v1' },
  { name: 'messages.attachments.add',                     method: 'POST',   path: '/v2/messages/:messageId/attachments',                                kind: 'command', status: 'v1' },
  { name: 'messages.attachments.remove',                  method: 'DELETE', path: '/v2/messages/:messageId/attachments',                                kind: 'command', status: 'v1' },
  { name: 'messages.delivery.get',                        method: 'GET',    path: '/v2/messages/:messageId/delivery',                                   kind: 'read',    status: 'v1' },
  { name: 'entities.feed',                                method: 'GET',    path: '/v2/entities/:id/feed',                                              kind: 'read',    status: 'v1' },
  { name: 'entities.context',                             method: 'GET',    path: '/v2/entities/:id/context',                                           kind: 'read',    status: 'v1' },
  { name: 'interactionProfiles.propose',                 method: 'POST',   path: '/v2/spaces/:spaceId/interaction-profiles',                           kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.updateDraft',             method: 'PATCH',  path: '/v2/interaction-profiles/:profileId/draft',                          kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.validate',                method: 'POST',   path: '/v2/interaction-profiles/:profileId/validate',                       kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.preview',                 method: 'POST',   path: '/v2/interaction-profiles/:profileId/preview',                        kind: 'read',    status: 'v1' },
  { name: 'interactionProfiles.activate',                method: 'POST',   path: '/v2/interaction-profiles/:profileId/activate',                       kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.retire',                  method: 'POST',   path: '/v2/interaction-profiles/:profileId/retire',                         kind: 'command', status: 'v1' },
  { name: 'teamMembers.interactionProfile.setDefault',   method: 'PUT',    path: '/v2/team-members/:teamMemberId/interaction-profile-default',         kind: 'command', status: 'v1' },
  { name: 'spaces.interactionProfile.setDefault',        method: 'PUT',    path: '/v2/spaces/:spaceId/interaction-profile-default',                    kind: 'command', status: 'v1' },
  // A21 (D2/C-1): point-in-time PTY liveness for one space's work_sessions.
  { name: 'execution.liveness',                          method: 'GET',    path: '/v2/spaces/:spaceId/execution/liveness',                             kind: 'read',    status: 'v1' },
  // The agents board (477; work-board.ts): sessions that run, ended lately, or have an open pull request.
  { name: 'execution.board.get',                         method: 'GET',    path: '/v2/spaces/:spaceId/execution/board',                                kind: 'read',    status: 'v1' },

  // artifacts — versioned, viewable static-web bundles (TM8-ARTIFACTS-DESIGN §8.1).
  { name: 'artifacts.create',                            method: 'POST',   path: '/v2/artifacts',                                                      kind: 'command', status: 'v1' },
  { name: 'artifacts.publish',                           method: 'POST',   path: '/v2/artifacts/:artifactId/revisions',                                kind: 'command', status: 'v1' },
  { name: 'artifacts.revisions.list',                    method: 'GET',    path: '/v2/artifacts/:artifactId/revisions',                                kind: 'read',    status: 'v1' },
  { name: 'artifacts.preview.start',                     method: 'POST',   path: '/v2/artifacts/:artifactId/preview-sessions',                         kind: 'command', status: 'v1' },
  { name: 'artifacts.export',                            method: 'GET',    path: '/v2/artifacts/:artifactId/revisions/:revisionNumber/export',         kind: 'read',    status: 'v1' },
  { name: 'artifacts.restore',                           method: 'POST',   path: '/v2/artifacts/:artifactId/commands/restore-revision',                kind: 'command', status: 'v1' },

  // forms — fifteen rows: §6's twelve plus responses.discard (coordinator
  // ruling on W1-R3), and W3's redeliver and pendingForSessions. An agent
  // asks, a human answers, the answer comes back to the requesting session
  // (FORMS-DESIGN §6; migrations 209 + 211). The form itself reads through
  // the universal entity reads (a `form` arm in entity_content); responses are
  // side rows, so they page here.
  { name: 'forms.create',                                method: 'POST',   path: '/v2/forms',                                                          kind: 'command', status: 'v1' },
  { name: 'forms.update',                                method: 'PATCH',  path: '/v2/forms/:formId',                                                  kind: 'command', status: 'v1' },
  { name: 'forms.questions.add',                         method: 'POST',   path: '/v2/forms/:formId/questions',                                        kind: 'command', status: 'v1' },
  { name: 'forms.questions.update',                      method: 'PATCH',  path: '/v2/forms/:formId/questions/:questionKey',                           kind: 'command', status: 'v1' },
  { name: 'forms.questions.remove',                      method: 'DELETE', path: '/v2/forms/:formId/questions/:questionKey',                           kind: 'command', status: 'v1' },
  { name: 'forms.questions.move',                        method: 'POST',   path: '/v2/forms/:formId/questions/:questionKey/move',                      kind: 'command', status: 'v1' },
  { name: 'forms.transition',                            method: 'POST',   path: '/v2/forms/:formId/transition',                                       kind: 'command', status: 'v1' },
  { name: 'forms.responses.save',                        method: 'PUT',    path: '/v2/forms/:formId/responses/mine',                                   kind: 'command', status: 'v1' },
  { name: 'forms.responses.discard',                     method: 'DELETE', path: '/v2/forms/:formId/responses/mine',                                   kind: 'command', status: 'v1' },
  { name: 'forms.responses.submit',                      method: 'POST',   path: '/v2/forms/:formId/responses/submit',                                 kind: 'command', status: 'v1' },
  { name: 'forms.responses.list',                        method: 'GET',    path: '/v2/forms/:formId/responses',                                        kind: 'read',    status: 'v1' },
  { name: 'forms.responses.get',                         method: 'GET',    path: '/v2/form-responses/:responseId',                                     kind: 'read',    status: 'v1' },
  { name: 'forms.responses.mine',                        method: 'GET',    path: '/v2/form-responses',                                                 kind: 'read',    status: 'v1' },
  // W3: the two delivery buttons (new session / resume now) and the batched
  // read behind the session tile chip and banner (FORMS-DESIGN §7.3, §10).
  { name: 'forms.responses.redeliver',                   method: 'POST',   path: '/v2/form-responses/:responseId/redeliver',                           kind: 'command', status: 'v1' },
  { name: 'forms.pendingForSessions',                    method: 'GET',    path: '/v2/forms-pending',                                                  kind: 'read',    status: 'v1' },

  // Identity v2 Stage 0 (doc 4 §6): the caller writes their OWN display
  // profile — display name, avatar, email, and the cross-server `globalId`
  // claim. Server-authorized, no space, no actor.
  { name: 'identity.profile.update',                     method: 'POST',   path: '/v2/identity/profile',                                               kind: 'command', status: 'v1' },

  // Styles (styles spec 01a0fc22 v8 §4.1, migration 284). PERSONAL styles are
  // the caller's own (owner-only table, no space); SPACE styles are read-only
  // `style` entities written only by `styles.push`. `styles.resolve` is a read:
  // it lints a document and stores nothing. The space default is human-admin
  // only (`require_human_space_admin`), so agents cannot set it.
  { name: 'styles.personal.list',                      method: 'GET',   path: '/v2/identity/styles',                                        kind: 'read',    status: 'v1' },
  { name: 'styles.personal.create',                    method: 'POST',  path: '/v2/identity/styles',                                        kind: 'command', status: 'v1' },
  { name: 'styles.personal.update',                    method: 'PATCH', path: '/v2/identity/styles/:id',                                    kind: 'command', status: 'v1' },
  { name: 'styles.personal.delete',                    method: 'DELETE', path: '/v2/identity/styles/:id',                                    kind: 'command', status: 'v1' },
  { name: 'styles.list',                               method: 'GET',   path: '/v2/spaces/:spaceId/styles',                                 kind: 'read',    status: 'v1' },
  { name: 'styles.get',                                method: 'GET',   path: '/v2/styles/:ref',                                            kind: 'read',    status: 'v1' },
  { name: 'styles.push',                               method: 'POST',  path: '/v2/styles/push',                                            kind: 'command', status: 'v1' },
  { name: 'styles.pull',                               method: 'POST',  path: '/v2/styles/:ref/pull',                                       kind: 'command', status: 'v1' },
  { name: 'styles.remove',                             method: 'POST',  path: '/v2/styles/:ref/remove',                                     kind: 'command', status: 'v1' },
  { name: 'styles.resolve',                            method: 'POST',  path: '/v2/styles/resolve',                                         kind: 'read',    status: 'v1' },
  { name: 'styles.export',                             method: 'GET',   path: '/v2/styles/:ref/export',                                     kind: 'read',    status: 'v1' },
  { name: 'identity.stylePrefs.get',                   method: 'GET',   path: '/v2/identity/style-prefs',                                   kind: 'read',    status: 'v1' },
  { name: 'identity.stylePrefs.set',                   method: 'PUT',   path: '/v2/identity/style-prefs',                                   kind: 'command', status: 'v1' },
  { name: 'spaces.styleDefault.get',                   method: 'GET',   path: '/v2/spaces/:spaceId/style-default',                          kind: 'read',    status: 'v1' },
  { name: 'spaces.styleDefault.set',                   method: 'PUT',   path: '/v2/spaces/:spaceId/style-default',                          kind: 'command', status: 'v1', humanOnly: true },

  // Identity v2 Stage 1 (doc 4 §6): local accounts. The four operations the UI
  // asked for as MISSING_AUTH_OPS — now wired by its gate as GATE_AUTH_OPS
  // (tm8-ui src/auth). `auth.signup` is node-admin gated — never open
  // self-registration. `auth.login` exchanges a local credential for a
  // `tm8s_…` bearer token; every other operation is unchanged.
  { name: 'auth.signup',                                 method: 'POST',   path: '/v2/auth/signup',                                                    kind: 'command', status: 'v1' },
  { name: 'auth.login',                                  method: 'POST',   path: '/v2/auth/login',                                                     kind: 'command', status: 'v1' },
  { name: 'auth.logout',                                 method: 'POST',   path: '/v2/auth/logout',                                                    kind: 'command', status: 'v1' },
  { name: 'auth.session.get',                            method: 'GET',    path: '/v2/auth/session',                                                   kind: 'read',    status: 'v1' },
  // W3 (plan 01a0d9eb): a gate session + membership mints a session pinned to
  // one space. Under TM8_SPACE_SESSIONS=enforce this is how a human gets past
  // the gate at all.
  { name: 'auth.space.enter',                            method: 'POST',   path: '/v2/auth/space/enter',                                               kind: 'command', status: 'v1' },
  // W4 (plan 01a0d9eb): your own sessions, or (space admin) the sessions
  // pinned to a space, and revoking one — the control K5's rejection left.
  { name: 'auth.sessions.list',                          method: 'GET',    path: '/v2/auth/sessions',                                                  kind: 'read',    status: 'v1' },
  { name: 'auth.sessions.revoke',                        method: 'POST',   path: '/v2/auth/sessions/:sessionId/revoke',                                kind: 'command', status: 'v1' },
  // `auth.password.change` — the day a human forgets their password, the only
  // recovery was `psql` (FIRST-RUN-CLAIM-DESIGN.md §10.3). This is CHANGE, not
  // reset: it demands the CURRENT password in the body and proves it with the
  // same scrypt work `auth.login` spends, so a walk-up attacker holding an open
  // session still cannot rotate the credential and lock the owner out. The write
  // is `set_account_credential` (007) under the caller's own claims — an account
  // sets its OWN credential without node admin — and it revokes every OTHER live
  // session for the account while sparing the one making the change. There is no
  // reset-without-the-old-password path here on purpose: that needs an
  // out-of-band capability, and an unauthenticated one would hand the node to
  // anyone who can reach it.
  { name: 'auth.password.change',                        method: 'POST',   path: '/v2/auth/password',                                                  kind: 'command', status: 'v1' },
  // POST-WITH-`kind: 'read'`, DELIBERATELY. It writes nothing — it answers what
  // a join code lets you join, before the holder is anybody on this node — but
  // the code must travel in the BODY. A bearer capability in a URL path lands
  // in access logs, browser history and `Referer`, and a join link is exactly
  // the kind of URL that gets pasted somewhere it will be logged. Precedent for
  // the shape: `collections.query` and `graph.query`, both POST reads for the
  // same reason (a payload that does not belong in a URL).
  { name: 'auth.invite.resolve',                         method: 'POST',   path: '/v2/auth/invite/resolve',                                            kind: 'read',    status: 'v1' },
  // `auth.invite.signup` — the second half of D5 (FIRST-RUN-CLAIM-DESIGN.md
  // §4.4, §5.3). CLAIM-FREE like `resolve`: an invited person has no account
  // until this call, and the INVITE CODE is the authorization. `signup_via_invite`
  // creates the account, the membership, and consumes the invite in ONE
  // transaction — a half-state would leave a person who can log in and see
  // nothing. It hard-codes `is_node_admin = false` / `is_owner = false` with no
  // input that can reach them (§7.3), so a forwarded link can never mint an
  // admin. Same POST-body reasoning as `resolve`: the code is a bearer
  // capability and must not land in a URL. Claiming an account SIGNS YOU IN, so
  // the result is `auth.login`'s shape plus the space you joined.
  { name: 'auth.invite.signup',                          method: 'POST',   path: '/v2/auth/invite/signup',                                             kind: 'command', status: 'v1' },

  // First-run node claim (docs/identity/FIRST-RUN-CLAIM-DESIGN.md, D1/D2).
  // Both are CLAIM-FREE, and both must stay that way: they are the only
  // operations reachable on a node where no credential exists yet.
  //
  // `auth.claim` closes the bootstrap dead end — the loopback owner bootstrap
  // mints account #1 with no password AND consumes `ensure_account`'s
  // zero-accounts window, so a node reached over a tailnet or a reverse proxy
  // showed a sign-in card for an account that could never exist. The one-time
  // `tm8c_…` token is the authorization, which is what lets the ceremony run
  // from a device that is not the server. It sets a credential on the EXISTING
  // owner row rather than creating an account, so `ensure_account` F1 is
  // untouched and `identity_id` — and every attribution keyed to it — survives.
  //
  // `auth.claim.status` is the bootstrap read the UI gate needs to pick a
  // frame. It shares a path with the command, which is established
  // (`artifacts.publish` / `artifacts.revisions.list` below).
  { name: 'auth.claim',                                  method: 'POST',   path: '/v2/auth/claim',                                                     kind: 'command', status: 'v1' },
  { name: 'auth.claim.status',                           method: 'GET',    path: '/v2/auth/claim',                                                     kind: 'read',    status: 'v1' },
  // `auth.claim.reissue` — recover from a lost claim token (§3.1, §4.3). A
  // restart REPRINTS the live token rather than rotating it, so rotation stays a
  // deliberate act; this is that act. ON-BOX BY CONSTRUCTION: the handler admits
  // only the loopback auto-owner arm, and the fresh `tm8c_…` is written to the
  // 0600 `<dataDir>/setup-token` — the file, not the network, is the boundary,
  // so triggering it confers nothing on a caller who cannot read the box. It is
  // inert on a claimed node, exactly like the token it mints.
  { name: 'auth.claim.reissue',                          method: 'POST',   path: '/v2/auth/claim/reissue',                                             kind: 'command', status: 'v1' },
  // `meta.get` — what this node speaks (TM8 Mobile s-lld §4, version signals):
  // contract version, catalog digest, event schema version, the operations it
  // mounts and the oldest clients it serves. The other bootstrap read beside
  // `auth.claim.status`, and anonymous for the same reason: a client reads it
  // before it signs in. See `MetaGetResult`.
  { name: 'meta.get',                                    method: 'GET',    path: '/v2/meta',                                                           kind: 'read',    status: 'v1' },

  // Tier B per-member credentials (sub-doc 11 §D). A member connects their OWN
  // vendor account in a login terminal tm8 opens for them, so an agent they
  // spawn runs as them instead of as the node.
  //
  // ALL FOUR ARE HUMAN-ONLY, `status` INCLUDED (architect ruling R2), and the
  // reason is measured rather than defensive: `TM8_AGENT_TOKEN` binds the
  // SPAWNING HUMAN'S account (sub-doc 14 C7 — `acting_as_team_member_id`
  // constrains `internal.resolve_actor` only, while `identity_id()`,
  // `can_act_as`, `is_space_member` and `entity_readable` all key off
  // identity). So an agent calling these reaches its OWNER'S credentials: it
  // could read their status, delete their token, and open a login terminal in
  // their name. The refusal is enforced at registration and again in every RPC
  // via `internal.require_human_auth_kind()`.
  //
  // `status` is a MERGED view over two tables that are split by credential
  // SHAPE (sub-doc 0 / R6): file-shaped anthropic + openai in
  // `account_agent_credentials` (083), string-shaped github in
  // `account_git_credentials` (079). The second is NOT on this line, so the
  // view degrades honestly rather than claiming a connection that is absent.
  //
  // `delete` is Disconnect, and R3 makes it TERMINATE: revoke first, then the
  // login terminal for that pair, then the account's live agent sessions
  // carrying that provider. Containment, not revocation — only rotating at the
  // vendor invalidates a secret a running process already read.
  { name: 'credentials.status',                          method: 'GET',    path: '/v2/identity/credentials',                                           kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.delete',                          method: 'DELETE', path: '/v2/identity/credentials/:provider',                                 kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.loginSessions.start',             method: 'POST',   path: '/v2/identity/credentials/login-sessions',                            kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.loginSessions.finish',            method: 'POST',   path: '/v2/identity/credentials/login-sessions/:id/finish',                 kind: 'command', status: 'v1', humanOnly: true },
  // Service keys — keys tm8 uses SERVER-SIDE for this member (today only
  // `typesafe`, Jev's key for ✦ Ask Jev). Encrypted at rest (203), never shown
  // back beyond the last four characters, and never injected into a spawned
  // session: they are not agent credentials, so they are not providers above.
  { name: 'credentials.serviceKeys.status',              method: 'GET',    path: '/v2/identity/credentials/service-keys',                              kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.serviceKeys.put',                 method: 'PUT',    path: '/v2/identity/credentials/service-keys/:provider',                    kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.serviceKeys.delete',              method: 'DELETE', path: '/v2/identity/credentials/service-keys/:provider',                    kind: 'command', status: 'v1', humanOnly: true },
  // Space credentials (206, design 01a0cfa8) — agent credentials a SPACE owns.
  // Any member adds one (D1) and every member launches with it (D3); only its
  // creator or a space admin changes it (D11). Every row is human-only (I2)
  // and answers metadata, never the secret (I5). The spawn reader is not a
  // catalog operation (A1). A login-shaped create/finish is SC-4's.
  { name: 'credentials.space.list',                      method: 'GET',    path: '/v2/spaces/:spaceId/credentials',                                    kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.space.create',                    method: 'POST',   path: '/v2/spaces/:spaceId/credentials',                                    kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.rekey',                     method: 'PUT',    path: '/v2/space-credentials/:credentialId/secret',                         kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.setDefault',                method: 'POST',   path: '/v2/space-credentials/:credentialId/default',                        kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.rename',                    method: 'PATCH',  path: '/v2/space-credentials/:credentialId',                                kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.delete',                    method: 'DELETE', path: '/v2/space-credentials/:credentialId',                                kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.setVisibility',             method: 'PUT',    path: '/v2/space-credentials/:credentialId/visibility',                     kind: 'command', status: 'v1', humanOnly: true },
  // 992 (task 01a10201): the owner shares a PRIVATE credential with one member;
  // the owner or a space admin withdraws it (killing the grantee's sessions).
  { name: 'credentials.space.share',                     method: 'POST',   path: '/v2/space-credentials/:credentialId/shares',                         kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.unshare',                   method: 'DELETE', path: '/v2/space-credentials/:credentialId/shares/:granteeAccountId',       kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.shares',                    method: 'GET',    path: '/v2/space-credentials/:credentialId/shares',                         kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.space.spaceDefaultConsent',       method: 'PUT',    path: '/v2/space-credentials/:credentialId/space-default-consent',          kind: 'command', status: 'v1', humanOnly: true },
  // W10d (doc 13 §7 step 2): add your own server-level GitHub token to this
  // space as a PRIVATE credential — read, probed and re-sealed in TS server-side;
  // the token never reaches the client. A login is a fresh sign-in, not this op.
  { name: 'credentials.space.addMine',                   method: 'POST',   path: '/v2/spaces/:spaceId/credentials/from-mine',                          kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.claim',                     method: 'POST',   path: '/v2/space-credentials/:credentialId/claim',                          kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.myDefault.set',             method: 'POST',   path: '/v2/space-credentials/:credentialId/my-default',                     kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.myDefault.clear',           method: 'DELETE', path: '/v2/spaces/:spaceId/credentials/my-default/:provider',               kind: 'command', status: 'v1', humanOnly: true },
  { name: 'credentials.space.usage',                     method: 'GET',    path: '/v2/space-credentials/:credentialId/usage',                          kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.space.policy.get',                method: 'GET',    path: '/v2/spaces/:spaceId/credential-policy',                              kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.space.readiness',                 method: 'GET',    path: '/v2/spaces/:spaceId/credential-readiness',                           kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'credentials.space.policy.set',                method: 'PUT',    path: '/v2/spaces/:spaceId/credential-policy/:provider',                    kind: 'command', status: 'v1', humanOnly: true },
  // The node's own fallback credentials (D5/D9): node admin, and human-only.
  { name: 'node.credentials.status',                     method: 'GET',    path: '/v2/node/credentials',                                               kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'node.credentials.policy.set',                 method: 'PUT',    path: '/v2/node/credential-policy/:provider',                               kind: 'command', status: 'v1', humanOnly: true },
  // Space-scoped projects L1 (migration 282, doc 01a0fb62 §4): a node admin
  // grants one account one filesystem root to browse and select under. Gate
  // admin on the server and in SQL; `identity.pathGrants.list` is the caller's
  // own live grants, what the Create Project page reads.
  { name: 'node.pathGrants.list',                        method: 'GET',    path: '/v2/node/path-grants',                                               kind: 'read',    status: 'v1' },
  { name: 'node.pathGrants.create',                      method: 'POST',   path: '/v2/node/path-grants',                                               kind: 'command', status: 'v1' },
  { name: 'node.pathGrants.revoke',                      method: 'POST',   path: '/v2/node/path-grants/:grantId/revoke',                               kind: 'command', status: 'v1' },
  { name: 'node.accounts.list',                          method: 'GET',    path: '/v2/node/accounts',                                                  kind: 'read',    status: 'v1' },
  { name: 'identity.pathGrants.list',                    method: 'GET',    path: '/v2/identity/path-grants',                                           kind: 'read',    status: 'v1' },
  // Host metrics for the desktop status strip: node admin, human sessions only.
  { name: 'node.metrics.get',                            method: 'GET',    path: '/v2/node/metrics',                                                   kind: 'read',    status: 'v1' },
  // Observe (467 to 469; telemetry.ts): one read for each screen. The machine's
  // numbers are for a server admin; the Space's are for its members, by the
  // `spaceId` query, and without one they are every Space together.
  { name: 'node.telemetry.get',                          method: 'GET',    path: '/v2/node/telemetry',                                                 kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'telemetry.overview.get',                      method: 'GET',    path: '/v2/telemetry/overview',                                             kind: 'read',    status: 'v1' },
  { name: 'telemetry.sessions.query',                    method: 'GET',    path: '/v2/telemetry/sessions',                                             kind: 'read',    status: 'v1' },
  { name: 'telemetry.sessions.get',                      method: 'GET',    path: '/v2/telemetry/sessions/:workSessionId',                              kind: 'read',    status: 'v1' },
  { name: 'telemetry.usage.get',                         method: 'GET',    path: '/v2/telemetry/usage',                                                kind: 'read',    status: 'v1' },
  { name: 'telemetry.delivery.get',                      method: 'GET',    path: '/v2/telemetry/delivery',                                             kind: 'read',    status: 'v1' },
  { name: 'telemetry.security.get',                      method: 'GET',    path: '/v2/telemetry/security',                                             kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'telemetry.alerts.list',                       method: 'GET',    path: '/v2/telemetry/alerts',                                               kind: 'read',    status: 'v1' },
  // Observe, Talk (489, 492; talk.ts): what agents write to each other. Whose words a reader gets is the question of
  // `execution.transcript`. The switch is for a person who is an admin of the Space.
  { name: 'talk.pairs',                                  method: 'GET',    path: '/v2/spaces/:spaceId/talk/pairs',                                             kind: 'read',    status: 'v1' },
  { name: 'talk.map',                                    method: 'GET',    path: '/v2/spaces/:spaceId/talk',                                                   kind: 'read',    status: 'v1' },
  { name: 'talk.list',                                   method: 'GET',    path: '/v2/spaces/:spaceId/talk/messages',                                          kind: 'read',    status: 'v1' },
  { name: 'talk.thread',                                 method: 'GET',    path: '/v2/spaces/:spaceId/talk/thread',                                            kind: 'read',    status: 'v1' },
  { name: 'talk.recording.set',                          method: 'PUT',    path: '/v2/spaces/:spaceId/talk/recording',                                         kind: 'command', status: 'v1', humanOnly: true },
  // Sessions a restart ended come back by themselves (480; come-back.ts): the switch and the record, for a server admin.
  { name: 'node.comeBack.get',                           method: 'GET',    path: '/v2/node/come-back',                                                 kind: 'read',    status: 'v1', humanOnly: true },
  { name: 'node.comeBack.set',                           method: 'PUT',    path: '/v2/node/come-back',                                                 kind: 'command', status: 'v1', humanOnly: true },

  // What the agent SAID — the third face of a session, after `execution.launch`
  // (told) and `execution.journal` (did). The bytes are the agent's OWN native
  // transcript under the config home selected at spawn (CLAUDE_CONFIG_DIR or
  // CODEX_HOME, with the node defaults used only when no credential is injected),
  // NOT the database and NOT the PTY ring: PTY bytes are ANSI repaints a
  // coordinator cannot read, and the journal records tm8 CLI calls and holds no
  // model output at all. Keyed by work_session id for the same reason
  // `execution.journal` is — every path component is derived from that row's own
  // columns, so no request can ever name a file.
  { name: 'execution.transcript',                        method: 'GET',    path: '/v2/work-sessions/:workSessionId/transcript',                        kind: 'read',    status: 'v1' },

  // Dispatcher (dreamer-dispatcher DESIGN §4.3, D2/D4). "Route this entity to
  // whoever should do it" — the caller names a subject and nothing else. The
  // resident-dispatcher resolution (liveness probe, spawn-if-absent, task
  // derivation, trusted delivery to the session id) is entirely server-side,
  // which is the point: a client that had to find the dispatcher itself would
  // have to reimplement the liveness rule, and `work_sessions.status` lies.
  // This is the ONLY new catalog row the dispatcher needs — the dispatcher's
  // own actions are existing ops (`entities.patch`, `edges.create`,
  // `execution.spawn`, `messages.post`).
  { name: 'execution.dispatch',                          method: 'POST',   path: '/v2/execution/dispatch',                                             kind: 'command', status: 'v1' },
  // Launch v3 gap 5: the space's dispatcher sessions for the launch card's
  // dispatch-target drop-up — newest first, stopped ones included with
  // `live: false`. Liveness is probed exactly as `execution.dispatch` probes it.
  { name: 'execution.dispatchers',                       method: 'GET',    path: '/v2/spaces/:spaceId/execution/dispatchers',                          kind: 'read',    status: 'v1' },

  // containers — machines agents run in or drive (TM8-CONTAINERS-DESIGN §4.1).
  //
  // TWENTY-FIVE ROWS. The Design's PROSE says 27 and is wrong; §4.1's list is
  // the contract and the coordinator ruled on it (2026-09-03).
  //
  // Reads go through the UNIVERSAL entity reads — `entities.get`,
  // `entities.children`, `entities.connections`, `collections.query` — because
  // a container is an entity. THERE IS DELIBERATELY NO `containers.get`.
  // `providers.list` and `logs` are the only family-specific reads, because
  // their truth is on the node and not in the graph.
  //
  // EVERY ROW IS REGISTERED IN P0, INCLUDING THE ONES NOT YET BUILT. A `v1`
  // row with no handler answers 404, which breaks the reserved-op honesty rule
  // (DEV-13) exactly as a `reserved` row 404ing would. The not-yet-built ones
  // answer `501 not_implemented` with a named reason — the same mechanism the
  // `TM8_CONTAINERS=off` gate uses, so it is one path and not two.
  { name: 'containers.create',           method: 'POST',   path: '/v2/containers',                                        kind: 'command', status: 'v1' },
  { name: 'containers.start',            method: 'POST',   path: '/v2/containers/:containerId/commands/start',            kind: 'command', status: 'v1' },
  { name: 'containers.stop',             method: 'POST',   path: '/v2/containers/:containerId/commands/stop',             kind: 'command', status: 'v1' },
  { name: 'containers.pause',            method: 'POST',   path: '/v2/containers/:containerId/commands/pause',            kind: 'command', status: 'v1' },
  { name: 'containers.resume',           method: 'POST',   path: '/v2/containers/:containerId/commands/resume',           kind: 'command', status: 'v1' },
  { name: 'containers.destroy',          method: 'POST',   path: '/v2/containers/:containerId/commands/destroy',          kind: 'command', status: 'v1' },
  { name: 'containers.update',           method: 'PATCH',  path: '/v2/containers/:containerId',                           kind: 'command', status: 'v1' },
  { name: 'containers.policy.set',       method: 'POST',   path: '/v2/containers/:containerId/commands/policy',           kind: 'command', status: 'v1' },
  { name: 'containers.run',              method: 'POST',   path: '/v2/containers/:containerId/commands/run',              kind: 'command', status: 'v1' },
  { name: 'containers.terminal.start',   method: 'POST',   path: '/v2/containers/:containerId/terminals',                 kind: 'command', status: 'v1' },
  { name: 'containers.attach',           method: 'POST',   path: '/v2/containers/:containerId/attach',                    kind: 'command', status: 'v1' },
  // The EXISTING `/v2/ws` binding re-declared for discoverability — NOT a
  // second socket. The PTY, graph events and every container surface share
  // one socket and dispatch on the grant.
  { name: 'containers.stream',           method: 'WS',     path: '/v2/ws',                                                kind: 'stream',  status: 'v1', aliasOf: 'events.subscribe' },
  { name: 'containers.computer',         method: 'POST',   path: '/v2/containers/:containerId/commands/computer',         kind: 'command', status: 'v1' },
  { name: 'containers.browser.endpoint', method: 'POST',   path: '/v2/containers/:containerId/commands/browser-endpoint', kind: 'command', status: 'v1' },
  { name: 'containers.files.put',        method: 'PUT',    path: '/v2/containers/:containerId/files',                     kind: 'command', status: 'v1' },
  { name: 'containers.files.get',        method: 'GET',    path: '/v2/containers/:containerId/files',                     kind: 'read',    status: 'v1' },
  { name: 'containers.logs',             method: 'GET',    path: '/v2/containers/:containerId/logs',                      kind: 'read',    status: 'v1' },
  { name: 'containers.expose',           method: 'POST',   path: '/v2/containers/:containerId/commands/expose',           kind: 'command', status: 'v1' },
  { name: 'containers.unexpose',         method: 'POST',   path: '/v2/containers/:containerId/commands/unexpose',         kind: 'command', status: 'v1' },
  { name: 'containers.proxy',            method: 'GET',    path: '/v2/containers/:containerId/ports/:port/*',             kind: 'read',    status: 'v1' },
  { name: 'containers.snapshot',         method: 'POST',   path: '/v2/containers/:containerId/commands/snapshot',         kind: 'command', status: 'v1' },
  { name: 'containers.fork',             method: 'POST',   path: '/v2/containers/:containerId/commands/fork',             kind: 'command', status: 'v1' },
  { name: 'containers.providers.list',   method: 'GET',    path: '/v2/containers/providers',                              kind: 'read',    status: 'v1' },
  { name: 'containers.pools.set',        method: 'POST',   path: '/v2/containers/:containerId/commands/pool',             kind: 'command', status: 'v1' },
] as const satisfies readonly OperationBinding[];

export type OperationName = (typeof OPERATIONS)[number]['name'];

const BY_NAME = new Map<string, OperationBinding>(OPERATIONS.map((op) => [op.name, op]));

export function getOperation(name: OperationName): OperationBinding {
  const op = BY_NAME.get(name);
  if (!op) throw new Error(`unknown operation: ${name}`);
  return op;
}

export function isOperationName(name: string): name is OperationName {
  return BY_NAME.has(name);
}

/** Operations every v1 deployment must implement (everything not reserved). */
export const V1_OPERATIONS = OPERATIONS.filter((op) => op.status === 'v1');

/**
 * The rows that OWN a `method path` binding — every row except the aliases.
 *
 * This is the list anything that MOUNTS should read: the HTTP router, the WS
 * upgrade handler, and any inventory that asserts one route per binding.
 * Discovery, help and the CLI catalog read `OPERATIONS` instead, because an
 * alias exists precisely to be listed. See `OperationBinding.aliasOf`.
 */
export const MOUNTED_OPERATIONS: readonly OperationBinding[] =
  OPERATIONS.filter((op) => !('aliasOf' in op));

/** Reserved operations — must answer `501 not_implemented`, never 404. */
export const RESERVED_OPERATIONS = OPERATIONS.filter((op) => op.status === 'reserved');

/**
 * Substitute `:params` in an operation path. Throws on missing params, and on
 * a `.` or `..` value: `encodeURIComponent` leaves dots alone, so a bound
 * `messages.list` with `anchorId: '..'` resolved to `/v2/messages` — another
 * route than the one named, reached by every client that does `new URL(path)`.
 * Percent-encoding cannot save it: URL parsing reads `%2e%2e` as `..` too.
 */
export function bindPath(name: OperationName, params: Record<string, string> = {}): string {
  const op = getOperation(name);
  return op.path.replace(/:([A-Za-z]+)/g, (_, p: string) => {
    const v = params[p];
    if (v === undefined) throw new Error(`bindPath(${name}): missing param :${p}`);
    if (v === '.' || v === '..') throw new Error(`bindPath(${name}): param :${p} may not be a dot segment`);
    return encodeURIComponent(v);
  });
}
