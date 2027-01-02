/**
 * W1.A acceptance tests for the Vega-adopted W0 amendment dossier.
 *
 * These assertions intentionally pin the exact additive catalog delta rather
 * than merely checking the final count: an accidental companion-only row must
 * fail the same proof as a missing adopted row.
 */
import { describe, expect, it } from 'vitest';
import {
  CoreEntityKindSchema,
  ExecutionSpawnInputSchema,
  OPERATIONS,
  PostMessageInputSchema,
  RESERVED_OPERATIONS,
  V1_OPERATIONS,
} from '../src/index.js';

const ADDITIVE_OPERATIONS = [
  { name: 'spaces.menu.get', method: 'GET', path: '/v2/spaces/:spaceId/menu', kind: 'read', status: 'v1' },
  { name: 'spaces.menu.update', method: 'PUT', path: '/v2/spaces/:spaceId/menu', kind: 'command', status: 'v1' },
  { name: 'spaces.defaultChannel.set', method: 'PUT', path: '/v2/spaces/:spaceId/default-channel', kind: 'command', status: 'v1' },
  { name: 'projects.associations.correct', method: 'POST', path: '/v2/entities/:artifactId/commands/correct-project-association', kind: 'command', status: 'v1' },
  { name: 'handoffs.send', method: 'POST', path: '/v2/work-sessions/:workSessionId/handoffs', kind: 'command', status: 'v1' },
  { name: 'handoffs.list', method: 'GET', path: '/v2/work-sessions/:workSessionId/handoffs', kind: 'read', status: 'v1' },
  { name: 'handoffs.withdraw', method: 'POST', path: '/v2/handoffs/:handoffId/withdraw', kind: 'command', status: 'v1' },
  { name: 'messages.attachments.add', method: 'POST', path: '/v2/messages/:messageId/attachments', kind: 'command', status: 'v1' },
  { name: 'messages.attachments.remove', method: 'DELETE', path: '/v2/messages/:messageId/attachments', kind: 'command', status: 'v1' },
  { name: 'messages.delivery.get', method: 'GET', path: '/v2/messages/:messageId/delivery', kind: 'read', status: 'v1' },
  { name: 'entities.feed', method: 'GET', path: '/v2/entities/:id/feed', kind: 'read', status: 'v1' },
  { name: 'entities.context', method: 'GET', path: '/v2/entities/:id/context', kind: 'read', status: 'v1' },
  { name: 'interactionProfiles.propose', method: 'POST', path: '/v2/spaces/:spaceId/interaction-profiles', kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.updateDraft', method: 'PATCH', path: '/v2/interaction-profiles/:profileId/draft', kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.validate', method: 'POST', path: '/v2/interaction-profiles/:profileId/validate', kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.preview', method: 'POST', path: '/v2/interaction-profiles/:profileId/preview', kind: 'read', status: 'v1' },
  { name: 'interactionProfiles.activate', method: 'POST', path: '/v2/interaction-profiles/:profileId/activate', kind: 'command', status: 'v1' },
  { name: 'interactionProfiles.retire', method: 'POST', path: '/v2/interaction-profiles/:profileId/retire', kind: 'command', status: 'v1' },
  { name: 'teamMembers.interactionProfile.setDefault', method: 'PUT', path: '/v2/team-members/:teamMemberId/interaction-profile-default', kind: 'command', status: 'v1' },
  { name: 'spaces.interactionProfile.setDefault', method: 'PUT', path: '/v2/spaces/:spaceId/interaction-profile-default', kind: 'command', status: 'v1' },
  // A21 (D2/C-1): point-in-time PTY liveness for one space's work_sessions.
  { name: 'execution.liveness', method: 'GET', path: '/v2/spaces/:spaceId/execution/liveness', kind: 'read', status: 'v1' },
] as const;

describe('W1 adopted catalog target', () => {
  it('adds exactly A01-A21 in dossier order with exact bindings and kinds', () => {
    // The A01-A21 dossier block is no longer the literal tail (the artifacts
    // amendment appends six rows after it); locate the block by its first row.
    const start = OPERATIONS.findIndex((op) => op.name === ADDITIVE_OPERATIONS[0].name);
    expect(OPERATIONS.slice(start, start + ADDITIVE_OPERATIONS.length)).toEqual(ADDITIVE_OPERATIONS);
  });

  it('reconciles the additive 156-row target without changing reserved honesty', () => {
    // 119 -> 120 (2026-08-01): `execution.journal` joined the catalog without
    // this pin moving — the tree carried a red literal until the next
    // amendment (identity.profile.update, also 2026-08-01) reconciled both.
    // 121 -> 125 (2026-08-02): auth.signup/login/logout (POST commands) +
    // auth.session.get (GET read) — Identity v2 Stage 1 local accounts.
    // 125 -> 126 (2026-08-02): execution.launch (GET read) — what a session was
    // TOLD at spawn: its manifest, its env var NAMES and its two prompts.
    // 126 -> 127 (2026-08-02): projects.directories.list (GET read) — the
    // root-confined node-local folder browser for Space project onboarding.
    // 127 -> 128 (2026-08-07): execution.transcript (GET read) — what a session
    // SAID, read back out of the agent's own native transcript file.
    // 128 -> 129 (2026-08-09): projects.branches.list (GET read) — branch
    // topology for a project working directory, argv-only git, no writes.
    // 129 -> 131 (2026-08-09): projects.contention + entities.commands.gate (Tier 4 git x graph).
    // 131 -> 135: credentials.status (GET/read), delete (DELETE/command),
    // and two login-session POST commands. All four are v1 and human-only.
    // 135 -> 137: projects.files.list/attach.
    // 137 -> 138 (2026-08-09, merge): execution.dispatch (POST command) — the
    // dispatcher's one new catalog row, joining from feat/dispatcher-loops.
    // 142 -> 144 (2026-08-12): collections.addItem (POST command) +
    // collections.removeItem (DELETE command) — membership sugar over the
    // `contains` edge; the collection family's first write verbs.
    // 144 -> 150 (2026-08-12, Git UI landing): execution.gitStatus + gitDiff
    // (GET reads) and gitCheckpoint/gitRollback/gitCommit/gitMerge (POST
    // commands) — the session git rail behind the facade. MEASURED per PIN
    // RULE v3, never carried.
    // 150 -> 152 (2026-08-12, Git UI landing): projects.file.history + projects.file.blame (GET reads) — FileInspector's two survey reads.
    // 152 -> 155 (2026-08-12, Git UI landing): execution.gitCherryPick/gitBranch/gitStash (POST commands) — Tier 2 completion on the session rail.
    // 155 -> 156 (2026-08-13, merge): execution.terminal.start joins from main (#161).
    // 157 -> 158 (2026-08-13, forge write): tracking.pr.merge — the one
    // guarded write door to the forge.
    // 158 -> 159 (2026-08-13, merge union): chat.threads.start — MEASURED on
    // the merged tree; both sides moved this pin independently.
    // 159 -> 163: (unledgered upstream bumps — measured 163 on origin/main
    // 9b938647; the literal had moved without its notes).
    // 163 -> 166 (2026-08-16, W4/132): spaces.taskWorkflows.list (GET read) +
    // .upsert (POST command) + .delete (DELETE command) — per-type status
    // vocabularies. MEASURED per PIN RULE v3, never carried.
    // 166 -> 169 (141): auth.password.change + auth.invite.signup +
    // auth.claim.reissue — the account-lifecycle ops. MEASURED.
    // 169 -> 172 (148, phase 2): spaces.workflows.list (GET read) + .upsert
    // (POST command) + .delete (DELETE command) — the real workflow tables.
    // MEASURED per PIN RULE v3, never carried.
    // 172 -> 197 (2026-09-03, TM8-CONTAINERS-DESIGN §4.1): the 25 `containers.*`
    // rows, all v1, so 170 -> 195. MEASURED on this tree per PIN RULE v3,
    // never carried: `OPERATIONS.length` = 197, `V1_OPERATIONS.length` = 195.
    // The Design's PROSE says 27 rows and is wrong; §4.1's list is 25 and the
    // coordinator ruled on it.
    // 197 -> 198 (187, terminal sharing): execution.sessions.share, v1, so
    // 195 -> 196 too. MEASURED on this tree per PIN RULE v3, never carried.
    // 197 -> 198 (2026-09-19, Changes surface phase 1): execution.gitStage,
    // the index verb (stage|unstage) the review screen commits through. v1,
    // so 195 -> 196. MEASURED on this tree per PIN RULE v3, never carried.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): main's execution.sessions.share and this
    // branch's execution.gitStage BOTH land, so this moves twice. Git merged
    // the number line silently — only the comment beside it conflicted. MEASURED on the merged tree from this assertion's own failing run.
    // 199 -> 203 (2026-09-23, filesystem skills INTEGRATED WITH main): skills.scan,
    // skills.list, skills.show and skills.preview, all v1, so 197 -> 201. The
    // stack pinned against its own older base and never saw main's 199.
    // MEASURED on the merged tree from this assertion's own failing run.
    // 203 -> 208 (2026-09-23): skills.roots/create/edit/equip/unequip (F4, #648), all v1. MEASURED on the merged tree.
    // 208 -> 209 (2026-09-23, Jev lane F): launch.suggest, a v1 POST command. MEASURED from this assertion's own failing run.
    expect(OPERATIONS).toHaveLength(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list (repo picker). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +2 bridges.conversations.create, bridges.groups.fork (426/432). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.list|create|update|archive (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 chat.setCredentials (314). */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.{setVisibility,spaceDefaultConsent,claim,myDefault.set,myDefault.clear,usage} (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* +2 forms.responses.redeliver, forms.pendingForSessions (Forms W3), on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 credentials.space.* and node.credentials.* (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect(V1_OPERATIONS).toHaveLength(466 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list (repo picker). MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +2 bridges.conversations.create, bridges.groups.fork (426/432). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 chat.setCredentials (314). */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 path grants (282). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 chat.setModel (276, chat model switch; status v1 so it counts here too). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b), all v1. MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* +2 forms.responses.redeliver, forms.pendingForSessions (Forms W3), on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // // launch.suggest is v1: 206 -> 207. MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    // search.query left this list when it was built; bridge.fetchBlob is the
    // one reserved row left.
    expect(RESERVED_OPERATIONS.map((operation) => operation.name)).toEqual([
      'bridge.fetchBlob',
    ]);

    const count = (field: 'method' | 'kind', value: string) =>
      OPERATIONS.filter((operation) => operation[field] === value).length;

    expect({
      GET: count('method', 'GET'),
      POST: count('method', 'POST'),
      PATCH: count('method', 'PATCH'),
      DELETE: count('method', 'DELETE'),
      PUT: count('method', 'PUT'),
      WS: count('method', 'WS'),
    // MEASURED on the #204+#209 union: auth.claim.status (GET read) and
    // auth.claim (POST command) join auth.invite.resolve (POST-with-kind-read,
    // so an invite code never reaches a URL) and spaces.members.updateRole
    // (PATCH). GET 58->59, POST 73->75, PATCH 10->11.
    // W4/132 (2026-08-16): GET 59->60 (taskWorkflows.list), POST 75->76
    // (.upsert), DELETE 10->11 (.delete). MEASURED from the failing run.
    // 141: POST 76->79 — auth.password.change + auth.invite.signup +
    // auth.claim.reissue, all POST commands. MEASURED.
    // 148: GET 60->61 (workflows.list), POST 79->80 (.upsert), DELETE 11->12
    // (.delete). MEASURED from the failing run.
    // Containers (§4.1): GET 61->65 (files.get, logs, proxy, providers.list),
    // POST 80->98 (18 command rows), PATCH 11->12 (update), PUT 7->8
    // (files.put), WS 1->2 (containers.stream). MEASURED on this tree.
    //
    // WS IS 2 AND MOUNTS ARE STILL 1. `containers.stream` re-declares
    // `events.subscribe`'s `WS /v2/ws` so the family's socket is discoverable
    // under its own name; it carries `aliasOf` and is excluded from
    // MOUNTED_OPERATIONS, so nothing mounts a second socket. Counting rows and
    // counting mounts are different questions and this pin asks the first.
    // 187: POST 98->99 — execution.sessions.share, a POST command on the
    // entity-command shape. Nothing else moves. MEASURED from the failing run.
    // 2026-09-19 (Changes surface phase 1): POST 98->99 — execution.gitStage,
    // a command row on the session's git path. MEASURED on this tree.
    // POST 99 -> 100 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): both new rows are POST commands. MEASURED on the merged tree from this assertion's own failing run.
    // 2026-09-23 (filesystem skills INTEGRATED WITH main): GET 65->68 (skills.list,
    // skills.show, skills.preview), POST 100->101 (skills.scan). MEASURED on the merged tree.
    // 2026-09-23 F4: GET 68->69 (roots), POST 101->104 (create/equip/unequip), PATCH 12->13 (edit). MEASURED.
    // 2026-09-23 Jev lane F: POST 104->105 (launch.suggest). MEASURED.
    // W10b: GET +1, POST +2, DELETE +1, PUT +2 (the six credentials.space.* rows). MEASURED from this assertion's failing run.
    }).toEqual({ GET: 169 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +2 bridges.postApprovals.get|policy.get (494). MEASURED. */ /* +4 talk.pairs|map|list|thread (492). MEASURED. */ /* +1 node.comeBack.get (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* GET +1, POST +2 bridges.asks.get|open|consume (L4, 448). MEASURED. */ /* GET +1, POST +1 bridges.conversations.list|connections.remove (B1b-7, 423). MEASURED. */ /* GET +1, POST +3 bridges.connections.* (B1b-5, 421). MEASURED. */ /* GET +1, PATCH +1 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* GET +1, POST +2, PATCH +1 labels.* (417). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */ /* GET +4, POST +7, PATCH +1 bridges.* (Bridges B0a, 395). MEASURED. */ /* GET +4, POST +8, PATCH +1 loops.* (loops PR1). MEASURED. */ /* +2 GET chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +1 GET mcp.tokens.list, +2 POST mcp.tokens.create|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +1 GET mcp.catalog.list (MCP connectors P0, 345). MEASURED. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 spaces.projects.cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* GET +2, POST +1 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +1 workspace.get (Spec D). MEASURED. */ /* +2 workspace.instances.list|inspect (Spec C bridge). MEASURED. */ /* +1 credentials.space.shares (992) */ /* styles (284): read out of the regenerated manifest. */ /* +1 entities.refs.* (L3, 279). MEASURED. */ /* +3 path-grant reads (282). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* W5: POST +2, PUT +1, command +3. MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261): GET +2, POST +4. MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260): GET +1, POST +1. MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251): GET +1, POST +5, PATCH +1. MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: GET +2 (spaces.projects.list, gate.folders.list), POST +2 creates (projects.link stays, decision 29). MEASURED. */ /* +1/+1 auth.sessions.list/revoke (W4). MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +1 spaces.chatDefaults.get. MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* GET +1 pendingForSessions, POST +1 responses.redeliver (Forms W3). MEASURED. */ POST: 224 /* +3 bridges.postApprovals.open|consume|policy.set (494). MEASURED. */ /* +4 POST bridges.handover.* (Q7/Q8, 424). MEASURED from OPERATIONS. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 POST mcp.servers.request|chat.setMcpSelections (MCP connectors P0, 345). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +1 spaces.projects.clone (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 chat.setCredentials (314). */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +3 workspace.create|reorder|switch (MW W2.1). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch (Spec D). */ /* +1 workspace.command (Spec C). */ /* +1 spaceLinks.inbound.grant (W9c, 301) */ /* +1 credentials.space.share (992) */ /* +1 entities.refs.add (L3, 279). MEASURED. */ /* +2 node.pathGrants.create|revoke (282). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 chat.setModel (276): POST /v2/chats/:id/model. MEASURED. */ /* +3 G6 leave/remove/disable. MEASURED. */, PATCH: 25 /* +1 workspace.update (MW W2.1). MEASURED. */, DELETE: 23 /* +1 workspace.delete (MW W2.1). MEASURED. */ /* +1 credentials.space.unshare (992) */ /* +1 entities.refs.remove (L3, 279). MEASURED. */, PUT: 24 /* +1 talk.recording.set (489). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */ /* +1 spaces.chatDefaults.set. MEASURED. */, WS: 2 }); /* +1 PUT entities.header.set, +1 DELETE entities.header.clear (headers I4). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3. MEASURED. /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect({
      read: count('kind', 'read'),
      command: count('kind', 'command'),
      stream: count('kind', 'stream'),
    // W4/132: read +1, command +2. MEASURED.
    // 141: command 101->104 (three new commands). MEASURED.
    // 148: read 64->65, command 104->106. MEASURED.
    // Containers: read 65->69, command 106->126, stream 1->2. MEASURED.
    // 187: command 126->127. MEASURED.
    // Changes surface phase 1: command 126->127 (execution.gitStage). MEASURED.
    // command 127 -> 128 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main):
    // execution.sessions.share and execution.gitStage are both kind: command.
    // MEASURED from this assertion's own failing run (Received: command 128).
    // 2026-09-23 (filesystem skills INTEGRATED WITH main): read 69->72, command 128->129.
    // MEASURED on the merged tree.
    // 2026-09-23 F4: read 72->73, command 129->133. MEASURED.
    // 2026-09-23 Jev lane F: command 133->134 (launch.suggest). MEASURED.
    // W10b: read +1 (usage), command +5 (the other credentials.space.* rows). MEASURED from this assertion's failing run.
    }).toEqual({ read: 176 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +2 bridges.postApprovals.get|policy.get (494). MEASURED. */ /* +4 talk.pairs|map|list|thread (492). MEASURED. */ /* +1 node.comeBack.get (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +1 read, +2 command bridges.asks.* (L4, 448). MEASURED. */ /* +1 read, +1 command bridges.conversations.list|connections.remove (B1b-7, 423). MEASURED. */ /* +1 read, +3 command bridges.connections.* (B1b-5, 421). MEASURED. */ /* +1 read, +1 command bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +1 read, +3 command labels.* (417). MEASURED. */ /* +1 execution.bootState (GET read, 420). MEASURED. */ /* +4 bridges.* reads, +8 commands (Bridges B0a, 395). MEASURED. */ /* read +5, command +8 loops.* (loops PR1). MEASURED. */ /* +2 read chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED on this rebased head. */ /* +1 read mcp.tokens.list, +2 command mcp.tokens.create|revoke (external MCP tokens, §5.5/D9, 357). MEASURED. */ /* +1 read mcp.catalog.list (MCP connectors P0, 345). MEASURED. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* read +2, command +1 workspace.crafts.* (Craft L3). MEASURED. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +1 workspace.get (Spec D). MEASURED. */ /* +2 workspace.instances.list|inspect (Spec C bridge). MEASURED. */ /* +1 credentials.space.shares (992) */ /* styles (284): read out of the regenerated manifest. */ /* +1 entities.refs.* (L3, 279). MEASURED. */ /* +3 path-grant reads (282). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */, /* W5: POST +2, PUT +1, command +3. MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261): read +2, command +4. MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260): read +1, command +1. MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251): read +1, command +6. MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: read +2, command +2 (projects.link stays, decision 29). MEASURED. */ /* +1/+1 auth.sessions.list/revoke (W4). MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +1 spaces.chatDefaults.get, command +1 spaces.chatDefaults.set. MEASURED. */ /* +1 launch.defaults (I9b). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* read +1, command +1 (Forms W3). MEASURED. */ command: 289 /* +3 bridges.postApprovals.open|consume|policy.set (494). MEASURED. */ /* +1 talk.recording.set (489). MEASURED. */ /* +1 node.comeBack.set (480). MEASURED. */ /*+4 command bridges.handover.* (Q7/Q8, 424). MEASURED from OPERATIONS. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 command mcp.servers.request|chat.setMcpSelections (MCP connectors P0, 345). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +1 clone (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +1 chat.setCredentials (314). */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +1 workspace.drafts.patch (Spec D). */ /* +1 workspace.command (Spec C). */ /* +1 spaceLinks.inbound.grant (W9c, 301) */ /* +2 credentials.space.share|unshare (992) */ /* +2 entities.refs.add|remove (L3, 279). MEASURED. */ /* +2 node.pathGrants.create|revoke (282). MEASURED. */ /* +2 spaceLinks.inbound.* (278, D2). MEASURED. */  /* +1 chat.setModel (276). MEASURED. */ /* +3 G6. MEASURED. */, stream: 2 }); /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // SC-3. MEASURED. /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  });
});

describe('Session-resume amendment (2026-07-31) — one row inside the execution family', () => {
  it('adds exactly execution.resume, bound to the entity-command shape, beside its family', () => {
    const attach = OPERATIONS.findIndex((op) => op.name === 'execution.streams.attach');
    expect(OPERATIONS[attach + 1]).toEqual({
      name: 'execution.resume', method: 'POST', path: '/v2/entities/:id/commands/resume',
      kind: 'command', status: 'v1',
    });
  });
});

describe('Voice channels amendment (2026-07-31 plan) — additive, does not touch the W1 tail', () => {
  it('adds exactly voice.token.create ahead of the frozen A01-A21 tail', () => {
    const firstAdditive = OPERATIONS.findIndex((op) => op.name === ADDITIVE_OPERATIONS[0].name);
    expect(OPERATIONS[firstAdditive - 1]).toEqual({
      name: 'voice.token.create', method: 'POST', path: '/v2/entities/:id/commands/voice-token',
      kind: 'command', status: 'v1', humanOnly: true,
    });
  });
});

describe('Artifacts amendment (TM8-ARTIFACTS-DESIGN §8.1) — six contiguous rows', () => {
  it('appends exactly the six artifact operations after the A01-A21 tail', () => {
    // No longer the literal tail (identity.profile.update appends after it);
    // locate the block by its first row, the same way the A01-A21 pin does.
    const start = OPERATIONS.findIndex((op) => op.name === 'artifacts.create');
    expect(OPERATIONS.slice(start, start + 6)).toEqual([
      { name: 'artifacts.create', method: 'POST', path: '/v2/artifacts', kind: 'command', status: 'v1' },
      { name: 'artifacts.publish', method: 'POST', path: '/v2/artifacts/:artifactId/revisions', kind: 'command', status: 'v1' },
      { name: 'artifacts.revisions.list', method: 'GET', path: '/v2/artifacts/:artifactId/revisions', kind: 'read', status: 'v1' },
      { name: 'artifacts.preview.start', method: 'POST', path: '/v2/artifacts/:artifactId/preview-sessions', kind: 'command', status: 'v1' },
      { name: 'artifacts.export', method: 'GET', path: '/v2/artifacts/:artifactId/revisions/:revisionNumber/export', kind: 'read', status: 'v1' },
      { name: 'artifacts.restore', method: 'POST', path: '/v2/artifacts/:artifactId/commands/restore-revision', kind: 'command', status: 'v1' },
    ]);
  });
});

describe('W1 frozen-row schema amendments', () => {
  it('adds project, interaction_profile, and (voice plan) voice_channel to the core-kind registry', () => {
    expect(CoreEntityKindSchema.options).toEqual([
      'channel', 'task', 'message', 'member', 'team_member',
      'doc', 'file', 'spell', 'skill', 'pull_request', 'commit',
      'work_session', 'collection', 'project', 'interaction_profile',
      'voice_channel', 'memory', 'worktree', 'artifact',
      // 2026-08-09: `loop` — the scheduled-work kind (dreamer-dispatcher §4.4).
      'loop',
      // 2026-08-16: `graph` — the blueprint/diagram kind (Craft P1, R1-R3).
      'graph',
      // 2026-09-03: `chat` — a conversation with a teammate, as an entity
      // (migration 176). Excluded from `CreatableEntityKind`: `chat.start` is
      // its only door, the way `execution.spawn` is `work_session`'s.
      'chat',
      // 2026-09-03: `container` — the machine kind (177, CONTAINERS §3.1).
      'container',
      // 2026-09-17: `drawing` — an Excalidraw canvas as an entity (194).
      // Creatable through the ordinary envelope, unlike `chat`/`container`:
      // nothing runtime stands behind a drawing, only its detail row.
      'drawing',
      // 2026-09-24: `form` — a question set with revisioned responses (209).
      // Not creatable through entities.create: `forms.create` is its door.
      'form',
      // 2026-09-26: `credential` — a space credential's card (W10a). Not
      // creatable: only the credential writers make one, and SQL refuses any
      // other insert. Its secret, hint and login never reach the entity.
      'credential',
      // 2026-09-26: `space_link` + `server` — space links (250, W6). Neither is
      // creatable through entities.create: `spaceLinks.add` is the link's door;
      // `server` has none in W6.
      'space_link',
      'server',
      // 2026-10-02: `story` — one line of work: its roots by `contains`, and
      // everything that follows from them (283). Creatable through the
      // ordinary envelope, like `drawing`.
      'story',
      'mcp_server', 'tool',
      // 2026-10-02: `style` — a read-only space style (284, styles spec v8).
      // Not creatable through entities.create: `styles.push` is its only door.
      'style',
      // 2026-10-06: `design` (304), renamed `craft` by 322 on 2026-10-10 — an
      // ordered set of pages held as `contains` edges. Creatable.
      'craft',
      // 395: a provider conversation bound to a target. Not creatable through
      // entities.create: `bridges.create` is its only door.
      'bridge',
      // 2026-10-29: `label` (410, Bridges B0b) — a flat, space-level label.
      // Not creatable through entities.create: `labels.create` is its door.
      'label',
    ]);
    expect(CoreEntityKindSchema.safeParse('ui_template').success).toBe(false);
  });

  it('accepts canonical message batches and normalizes deprecated anchorId', () => {
    const canonical = {
      clientMutationId: 'mutation-message-1',
      anchorIds: ['entity-1', 'entity-2'],
      body: 'hello',
      mentionIds: ['member-1'],
      attachmentIds: ['file-1'],
    };
    expect(PostMessageInputSchema.parse(canonical)).toEqual(canonical);
    expect(PostMessageInputSchema.parse({
      clientMutationId: 'mutation-message-2',
      anchorId: 'entity-1',
      body: 'legacy',
    })).toEqual({
      clientMutationId: 'mutation-message-2',
      anchorIds: ['entity-1'],
      body: 'legacy',
    });
    expect(PostMessageInputSchema.safeParse({ ...canonical, surprise: true }).success).toBe(false);
  });

  it('accepts a server-routed session reply and refuses caller-supplied reply routing', () => {
    expect(PostMessageInputSchema.parse({
      clientMutationId: 'mutation-reply-1',
      replyToMessageId: 'message-context-1',
      body: 'reply through the recorded origin',
    })).toEqual({
      clientMutationId: 'mutation-reply-1',
      replyToMessageId: 'message-context-1',
      anchorIds: [],
      body: 'reply through the recorded origin',
    });
    expect(PostMessageInputSchema.safeParse({
      clientMutationId: 'mutation-reply-2',
      replyToMessageId: 'message-context-1',
      anchorIds: ['caller-guessed-anchor'],
      body: 'ambiguous',
    }).success).toBe(false);
  });

  it('requires a declared conversation origin to belong to the message batch', () => {
    expect(PostMessageInputSchema.safeParse({
      clientMutationId: 'mutation-message-origin-1',
      anchorIds: ['channel-1', 'session-1'],
      conversationAnchorId: 'channel-1',
      body: 'tagged',
    }).success).toBe(true);
    expect(PostMessageInputSchema.safeParse({
      clientMutationId: 'mutation-message-origin-2',
      anchorIds: ['channel-1', 'session-1'],
      conversationAnchorId: 'somewhere-else',
      body: 'tagged',
    }).success).toBe(false);
  });

  it('accepts the scratch/profile spawn delta and rejects drift', () => {
    const input = {
      clientMutationId: 'mutation-spawn-1',
      spaceId: '11111111-1111-4111-8111-111111111111',
      teamMemberId: '22222222-2222-4222-8222-222222222222',
      workdir: { mode: 'scratch' },
      confirmUntrusted: true,
      interactionProfileId: '33333333-3333-4333-8333-333333333333',
    };
    expect(ExecutionSpawnInputSchema.safeParse(input).success).toBe(true);
    expect(ExecutionSpawnInputSchema.safeParse({ ...input, permissionMode: 'bypass' }).success).toBe(false);
  });
});
