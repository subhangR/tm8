/**
 * The seven help surfaces — the UNION of grammar §4.16 and harness §7.2-§7.4 —
 * their byte caps, and the honesty rules that are gate items.
 *
 * Conformance coverage asserted here: D2 (exact lookup works for every catalog
 * operation and returns one digest), D3 (every public/composite operation is
 * reachable from a noun shard and every operation has intent tags), D4 (root
 * help stays under 8 KiB and carries no operation-row array or full schemas),
 * D5 (intent search returns at most five matches and never invents an
 * operation), D7 (reserved/internal help explains exposure and owner without an
 * executable public syntax).
 */
import { describe, expect, it } from 'vitest';
import { OPERATIONS, type OperationName } from '@tm8/contract';
import {
  CAPS,
  byteLength,
  commandHelp,
  nounHelp,
  operationHelp,
  rootHelp,
  searchHelp,
} from '../src/discovery/help.js';
import { CATALOG_DIGEST, PUBLIC_NOUNS, commands, discoveryFor } from '../src/discovery/operations.js';
import { completionScript } from '../src/discovery/completion.js';
import { createOutput } from '../src/output.js';
import { help } from '../src/commands/help.js';
import { parseInvocation } from '../src/args.js';

const json = (dto: unknown): string => JSON.stringify(dto);

describe('root help — tm8.help.v1, 8 KiB HARD (conformance D4)', () => {
  const root = rootHelp();

  it('is the right schema and carries the computed catalog digest', () => {
    expect(root.schemaVersion).toBe('tm8.help.v1');
    expect(root.grammarVersion).toBe('2');
    expect(root.catalogDigest).toBe(CATALOG_DIGEST);
  });

  it('stays inside 8192 BYTES — measured in bytes, never tokens', () => {
    expect(CAPS.root).toBe(8192);
    expect(byteLength(root)).toBeLessThanOrEqual(CAPS.root);
  });

  it('names EVERY public noun with a one-line summary, inside the cap', () => {
    expect(root.nouns.map((n) => n.name).sort()).toEqual([...PUBLIC_NOUNS].sort());
    for (const n of root.nouns) {
      expect(n.summary.length, n.name).toBeGreaterThan(5);
      // The per-row helpRef is derivable and stated once (`helpRefs`).
      expect(n, n.name).not.toHaveProperty('helpRef');
    }
    expect(root.helpRefs).toContain('tm8://help/<noun>');
    expect(root.truncated).toBeUndefined();
  });

  it('contains NO operation-row array and NO schemas — it points, it does not inline', () => {
    expect(root).not.toHaveProperty('operations');
    const text = json(root);
    expect(text).not.toContain('inputSchemaRef');
    expect(text).not.toContain('"properties"');
    // Anti-bloat rule 3: no examples in root help.
    expect(root).not.toHaveProperty('examples');
    // A whole operation name in root help would be an operation row leaking in.
    expect(text).not.toContain('entities.patch');
  });

  it('teaches the four discovery methods plus completion', () => {
    expect(root.discovery.noun).toContain('tm8 help <noun>');
    expect(root.discovery.command).toContain('tm8 help <noun> <verb>');
    expect(root.discovery.intent).toContain('--query');
    expect(root.discovery.operation).toContain('--operation');
    expect(root.discovery.completion).toContain('tm8 completion');
  });

  it('names the UNIT on every dimensioned global option', () => {
    const timeout = root.globalOptions.find((o) => o.option.startsWith('--timeout'));
    expect(timeout?.option).toBe('--timeout <seconds>');
    // An unlabelled duration is how 30 seconds silently becomes 30 milliseconds.
    expect(json(root)).not.toMatch(/--timeout <n>/);
  });
});

describe('noun shards — 12 KiB HARD (conformance D3)', () => {
  it('every public noun has a shard, and every shard fits', () => {
    expect(CAPS.noun).toBe(12288);
    let checked = 0;
    for (const noun of PUBLIC_NOUNS) {
      const shard = nounHelp(noun);
      expect(shard, noun).toBeDefined();
      expect(shard?.schemaVersion, noun).toBe('tm8.help.noun.v1');
      expect(shard?.catalogDigest, noun).toBe(CATALOG_DIGEST);
      expect(byteLength(shard), noun).toBeLessThanOrEqual(CAPS.noun);
      checked++;
    }
    expect(checked).toBe(PUBLIC_NOUNS.length);
    expect(checked).toBeGreaterThanOrEqual(26);
  });

  it('D3: every public and composite operation is reachable from some noun shard', () => {
    const reachable = new Set<string>();
    for (const noun of PUBLIC_NOUNS) {
      const shard = nounHelp(noun);
      for (const c of shard?.commands ?? []) for (const op of c.operations) reachable.add(op);
      for (const o of shard?.operationsWithoutCommand ?? []) reachable.add(o.operation);
    }
    const wanted = OPERATIONS.filter((o) => {
      const e = discoveryFor(o.name).exposure;
      return e === 'public' || e === 'composite';
    }).map((o) => o.name);
    // 121 -> 126 (2026-08-02): auth.* Identity v2 Stage 1 (4 ops, all public, all with commands).
    // 127 -> 128 (2026-08-07): execution.transcript (public).
    // 126 -> 127 (2026-08-02): execution.launch (public, with a command).
    // 128 -> 129 (2026-08-09): projects.branches.list (public, with a command).
    // 129 -> 131 (2026-08-09): projects.contention + entities.commands.gate.
    // credentials.* are reachable-by-name though not CLI-invocable.
    // 134 -> 135: execution.dispatch is public and reachable under session.
    // 139 -> 141 (2026-08-12): collection add/remove (public, with commands).
    // 141 -> 147 (2026-08-12, Git UI landing): the six execution.git* rows
    // (public, commandless — reachable via their noun shard).
    // 194 -> 195 (187): execution.sessions.share is public, and it reaches the
    // `session` noun shard through its own `session share` command. MEASURED.
    // 194 -> 195 (2026-09-19): execution.gitStage — public and commandless,
    // reachable through the `session` noun shard like its six git siblings.
    // 195 -> 196 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): execution.gitStage is reachable through the `session`
    // noun shard like its git siblings. MEASURED from this assertion's own failing run.
    expect(wanted).toHaveLength(465 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from this assertion's own failing run on the rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 credentials.space.* + node.credentials.* (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // // +1 launch.suggest (Jev lane F). MEASURED. // 169 -> 194 (2026-9-3): +25 containers. MEASURED. +9 skills (2026-9-23). /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    for (const op of wanted) expect(reachable.has(op), `${op} is unreachable from any noun shard`).toBe(true);
  });

  it('D3: every one of the 138 operations has intent tags', () => {
    let swept = 0;
    for (const op of OPERATIONS) {
      expect(discoveryFor(op.name).intentTags.length, op.name).toBeGreaterThan(0);
      swept++;
    }
    // 197 -> 198 (187): execution.sessions.share. MEASURED.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): execution.gitStage. MEASURED.
    expect(swept).toBe(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from this assertion's own failing run on the rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 credentials.space.* + node.credentials.* (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // // +1 launch.suggest (Jev lane F). MEASURED. // +9 skills.* rows (2026-9-23, #647 + #649). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
  });

  it('a family noun whose command lives elsewhere still resolves', () => {
    expect(nounHelp('collection')?.commands.map((c) => c.command)).toContain('entity query');
    expect(nounHelp('read-mark')?.commands.map((c) => c.command)).toContain('message mark-read');
  });

  it('the `bridge` shard lists the bridges.* commands and still names its command-less operation', () => {
    // 395 gave the noun to bridges (D11); the reserved row keeps its slot until it is retired.
    const shard = nounHelp('bridge');
    expect(shard?.commands.length).toBeGreaterThan(0);
    expect(shard?.operationsWithoutCommand.map((o) => o.operation)).toEqual(['bridge.fetchBlob']);
  });

  it('an unknown noun is undefined, not an invented shard', () => {
    expect(nounHelp('nonsense')).toBeUndefined();
  });
});

describe('command shards — tm8.help.command.v1, 16 KiB HARD', () => {
  it('every registered command has a shard that fits, with at most two examples', () => {
    expect(CAPS.command).toBe(16384);
    let checked = 0;
    for (const c of commands()) {
      const shard = commandHelp(c.path);
      expect(shard, c.command).toBeDefined();
      expect(shard?.schemaVersion, c.command).toBe('tm8.help.command.v1');
      expect(byteLength(shard), c.command).toBeLessThanOrEqual(CAPS.command);
      expect(shard?.examples.length, c.command).toBeLessThanOrEqual(2);
      expect(shard?.syntax, c.command).toContain('tm8 ');
      checked++;
    }
    expect(checked).toBe(commands().length);
    expect(checked).toBeGreaterThan(90);
  });

  it('examples use placeholders, never anything that looks like real workspace data', () => {
    for (const c of commands()) {
      for (const ex of commandHelp(c.path)?.examples ?? []) {
        expect(ex, ex).toMatch(/<[a-z-]+>/);
        // No concrete ids: a placeholder is `<entity-id>`, never `ent_7f3a`.
        expect(ex, ex).not.toMatch(/\b(ent|tsk|msg|ws|spc)_[a-z0-9]{3,}/i);
      }
    }
  });

  it('`message send` renders the §7.3 contract fields', () => {
    const shard = commandHelp(['message', 'send']);
    expect(shard?.command).toBe('message send');
    expect(shard?.operations).toEqual(['messages.post']);
    expect(shard?.exposure).toBe('composite');
    expect(shard?.sideEffect).toBe('durable');
    expect(shard?.idempotency).toBe('required');
    expect(shard?.inputSchemaRef).toBe('tm8://schema/messages.post/input');
    expect(shard?.outputSchemaRef).toBe('tm8://schema/messages.post/output');
    expect(shard?.trustNotes.join(' ')).toMatch(/untrusted/i);
    expect(shard?.errorRefs.length).toBeGreaterThan(0);
  });

  it('a mutation id is NEVER described as secret, private, or a capability', () => {
    // It is a published correlation id (messageBatchId, handoffId) by contract.
    // Text implying secrecy would teach a security property tm8 does not have.
    for (const c of commands()) {
      const shard = commandHelp(c.path);
      // A command may manage secrets. Only prose ABOUT the correlation id
      // must never describe that id as confidential.
      const prose = [shard?.summary ?? '', ...(shard?.notes ?? []), ...(shard?.trustNotes ?? [])];
      for (const sentence of prose.flatMap(text => text.split(/[.;\n]/))) {
        if (!/mutation[- ]id|clientMutationId|messageBatchId/i.test(sentence)) continue;
        expect(sentence, c.command).not.toMatch(/secret|confidential|do not share|keep .{0,12}private/i);
      }
    }
  });

  it('an unknown command path is undefined, never a fabricated shard', () => {
    expect(commandHelp(['entity', 'yeet'])).toBeUndefined();
    expect(commandHelp(['session', 'prompt'])).toBeUndefined();
  });
});

describe('exact operation lookup — TOTAL over all 138 (conformance D2)', () => {
  it('succeeds for every catalog operation and returns ONE digest', () => {
    const digests = new Set<string>();
    const seen = new Set<string>();
    for (const op of OPERATIONS) {
      const shard = operationHelp(op.name);
      expect(shard, op.name).toBeDefined();
      expect(shard?.operations, op.name).toEqual([op.name]);
      expect(byteLength(shard), op.name).toBeLessThanOrEqual(CAPS.command);
      digests.add(shard?.catalogDigest as string);
      seen.add(op.name);
    }
    // 197 -> 198 (187): execution.sessions.share. MEASURED.
    // 198 -> 199 (2026-09-19, Changes screen Phase 1 INTEGRATED WITH main): execution.gitStage. MEASURED.
    expect(seen.size).toBe(467 /* +2 tracking.pr.files|conversation. MEASURED. */ /* +1 launch.claudeConnectors. MEASURED. */ /* +5 bridges.postApprovals.* (494). MEASURED. */ /* +5 talk.* (489, 492). MEASURED. */ /* +2 node.comeBack.get|set (480). MEASURED. */ /* +8 telemetry reads (Observe, 469). MEASURED. */ /* +2 mcp.registry.search|resolve (MCP Registry import). MEASURED. */ /* +1 github.repos.list. MEASURED. */ /* +3 bridges.asks.open|get|consume (L4, 448). MEASURED. */ /* +1 bridges.groups.fork (D83, 432). MEASURED. */ /* +1 bridges.conversations.create (new WhatsApp group). MEASURED. */ /* +4 bridges.handover.offer|accept|decline|withdraw (Q7/Q8, 424). MEASURED. */  /* +2 bridges.connections.remove, bridges.conversations.list (B1b-7, 423). MEASURED. */ /* +4 bridges.connections.* (B1b-5, 421). MEASURED. */ /* +2 bridges.participants.list|update (Bridges P, 420). MEASURED. */ /* +3 bridges.links.* (B3, 417). MEASURED. */ /* +2 bridges.memories.proposals.* (Bridges R, 416). MEASURED. */ /* +1 bridges.work.start (B1b-6). MEASURED. */ /* +4 labels.* (417, Bridges B0b). MEASURED. */ /* +1 execution.bootState (420). MEASURED. */  /* +12 bridges.* (Bridges B0a, 395). MEASURED. */ /* +13 loops.* (loops PR1, 01a182d5). MEASURED. */ /* +1 mcp.credentials.revokeAll (377). MEASURED on the merge with main e2b3af249. */ /* +2 chat.getMcpSelections, mcp.sessions.provenance (§10.4/§10.6, S6). MEASURED from this assertion's own failing run on the rebased head. */ /* +3 mcp.tokens.create|list|revoke (external MCP tokens, §5.5/D9, 357). MEASURED from this assertion's own failing run. */ /* +3 mcp.catalog.list, mcp.servers.request, chat.setMcpSelections (MCP connectors P0, 345). MEASURED from this assertion's own failing run. */ /* +1 mcp.audit.list (§5.6, 346). MEASURED. */ /* +1 chat.interrupt (chat turn management). MEASURED. */ /* +2 spaces.projects.clone|cloneJobs.get (Projects add, 01a13574). MEASURED. */ /* request noun removed (325). MEASURED. */ /* +3 workspace.crafts.list|get|command (Craft L3). MEASURED. */ /* +1 entities.markSeen. */ /* +2 execution.gitCheckouts|gitCheckoutDiff (Changes for every session). MEASURED. */ /* +1 workspace.prompts.resolve (MW W3.1). MEASURED. */ /* +5 workspace.create|update|reorder|delete|switch (MW W2.1). MEASURED. */ /* +1 workspace.list (MW W1.2). MEASURED. */ /* +2 execution.complete, entities.commands.release (Spec D1, 302). MEASURED. */ /* +2 workspace.get|drafts.patch (Spec D). MEASURED. */ /* +3 workspace.instances.list|inspect|command (Spec C bridge). MEASURED. */ /* +1 spaceLinks.inbound.grant (W9c, 301). MEASURED. */ /* +3 credentials.space.share|unshare|shares (992). MEASURED. */ /* +15 styles.* + identity.stylePrefs.get|set + spaces.styleDefault.get|set (284). MEASURED. */ /* +3 entities.refs.list|add|remove (L3 cross-space refs, 279). MEASURED. */ /* +5 node.pathGrants.list|create|revoke, node.accounts.list, identity.pathGrants.list (282, path grants). MEASURED. */ /* +4 spaceLinks.inbound.* (278, D2). MEASURED. */ /* +1 chat.setModel (276, chat model switch). MEASURED. */ /* +1 credentials.space.readiness (credentials r1 S7; base-relative). MEASURED. */ /* +1 execution.dispatchers (launch v3 C). MEASURED. */); /* +3 spaces.spacePassword.setRequired, spaces.members.spacePassword.reset|lock (W5). MEASURED. */ /* +2 attentionSignals.raise|clear (Attention v2 S6; stacked on tm8/attention-v2-integration). MEASURED. */ /* +6 servers.* (W8, 261). MEASURED. */ /* +2 spaceLinks.invoke/audit (W7, 260). MEASURED. */ /* +1 credentials.space.addMine (W10d). MEASURED. */ /* +7 spaceLinks.* (W6, 250/251). MEASURED. */ /* +1 node.metrics.get (status strip). MEASURED. */ /* W11: +4 (projects.link stays, decision 29) spaces.projects.list|create and gate.folders.list|create. MEASURED. */ /* +1 auth.space.enter (W3-server). MEASURED. */ /* +6 credentials.space.* (W10b). MEASURED. */ /* +3 spaces.leave, spaces.members.remove, accounts.disable (G6, 232). MEASURED. */ /* +2 spaces.chatDefaults.get/set (entity chat G). MEASURED. */ /* +1 launch.defaults (I9b), on the merged tree. MEASURED. */ /* Forms W3 + headers I4, on the merged tree. MEASURED. */ /* +2 entities.header.set/clear (headers I4). MEASURED. */ /* +13 forms.* (Forms W1). MEASURED. */ /* +1 spaces.configs (task 01a0d350). MEASURED. */ /* +1 entities.commands.tick (bug 01a0d2f1). MEASURED. */ /* +1 events.changes (change feed step 3). MEASURED. */ // +10 credentials.space.* + node.credentials.* (SC-3). MEASURED. // +3 credentials.serviceKeys.* (Jev lane K). MEASURED. // // +1 launch.suggest (Jev lane F). MEASURED. // +9 skills.* rows (2026-9-23, #647 + #649). MEASURED. /* +2 auth.sessions.list/revoke (W4). MEASURED. */ /* -1 containers.attention (Attention v2 S7a). MEASURED. */ /* +3 attentionRequests.markSeen|unresolve|withdraw (Attention v2 S4; stacked on tm8/attention-v2-integration). MEASURED. */ /* TM8 Mobile server batch 1, fourth build: S2 meta.get (GET /v2/meta) on main a991cf6ca, whose catalog already carries Bridges B0a and the #1404/#1389 execution rows: S2 delta +1 applied to main's value. MEASURED on the batch head (merge of S2 47d56d78c into 9e6352403, server batch 1 fourth build). */
    expect([...digests]).toEqual([CATALOG_DIGEST]);
  });

  it('D7: execution.prompt reports internal/use_message_send and NO invocation syntax', () => {
    const shard = operationHelp('execution.prompt');
    expect(shard?.exposure).toBe('internal');
    expect(shard?.reason).toBe('use_message_send');
    expect(shard?.publicComposite).toBe('messages.post');
    expect(shard?.command).toBeNull();
    expect(shard?.syntax).toBeNull();
    expect(shard?.examples).toEqual([]);
    const text = json(shard);
    expect(text).not.toContain('session prompt');
    expect(text).not.toMatch(/tm8 session/);
    // No bearer-selectable principal may be rendered.
    expect(text).not.toMatch(/--as |bearer|token/i);
  });

  it('D7: bridge.fetchBlob is discoverable, explains itself, and offers no syntax', () => {
    const shard = operationHelp('bridge.fetchBlob');
    expect(shard?.exposure).toBe('reserved');
    expect(shard?.command).toBeNull();
    expect(shard?.syntax).toBeNull();
    expect(shard?.availability).toBe('unavailable');
    expect(shard?.availabilityReason).toBe('reserved');
    expect(json(shard)).toMatch(/file download/);
  });

  it('search.query renders its syntax as a public row, with nothing of the reserved state left', () => {
    const shard = operationHelp('search.query');
    expect(shard?.command).toBe('search query');
    expect(shard?.syntax).toContain('tm8 search query');
    expect(shard?.exposure).toBe('public');
    expect(shard?.reason).toBeNull();
    expect(shard?.availabilityReason).not.toBe('reserved');
    expect(shard?.examples.length).toBeGreaterThan(0);
  });

  it('an unknown operation name is undefined, never a guessed row', () => {
    expect(operationHelp('entities.yeet' as OperationName)).toBeUndefined();
  });
});

describe('intent search — tm8.help.search.v1, 16 KiB AND at most 5 (conformance D5)', () => {
  it('returns at most five matches and never invents an operation', () => {
    const catalog = new Set(OPERATIONS.map((o) => o.name));
    let queries = 0;
    for (const q of [
      'reply to the coordinator',
      'how do I tell someone something',
      'mark a task done',
      'what am I allowed to do',
      'find my tasks',
      'upload a file',
      'start an agent',
      'zzzz nothing matches this at all',
    ]) {
      const res = searchHelp(q);
      expect(res.schemaVersion).toBe('tm8.help.search.v1');
      expect(res.query).toBe(q);
      expect(res.catalogDigest).toBe(CATALOG_DIGEST);
      expect(res.matches.length, q).toBeLessThanOrEqual(5);
      expect(byteLength(res), q).toBeLessThanOrEqual(CAPS.search);
      for (const m of res.matches) expect(catalog.has(m.operation), `${q} -> ${m.operation}`).toBe(true);
      queries++;
    }
    expect(queries).toBe(8);
  });

  it('is deterministic: the same query twice is the same ranking', () => {
    expect(searchHelp('reply to the coordinator')).toEqual(searchHelp('reply to the coordinator'));
  });

  it('routes communication intents to `message send`, not to a retired verb', () => {
    for (const q of ['reply to the coordinator', 'report progress', 'prompt the session']) {
      const top = searchHelp(q).matches[0];
      expect(top?.operation, q).toBe('messages.post');
      expect(top?.command, q).toBe('message send');
      expect(json(searchHelp(q)), q).not.toMatch(/tm8 (session prompt|report|progress|whoami)/);
    }
  });

  it('notes are indexed: the body-cap fact is findable by intent', () => {
    // The one discovery miss the corpus measured: the 10k body cap lives in a
    // note, and note words were invisible to --query until NOTE_WORD.
    const res = searchHelp('message body length limit');
    const ops = res.matches.map((m) => m.operation);
    // messages.edit ranks first by an honest SUMMARY_WORD ("body" is in its
    // summary, 8 > 4); the note tier's job is to surface messages.post at all,
    // and to lift it above the rows that match only on the "message" prefix.
    expect(ops).toContain('messages.post');
    expect(ops.indexOf('messages.post')).toBeLessThan(ops.indexOf('messages.list'));
    const post = res.matches.find((m) => m.operation === 'messages.post');
    expect(post?.command).toBe('message send');
    expect(post?.reason).toContain('body');
    // The :280 honesty rule must survive note indexing: messages.post notes
    // contain the words "prompt, report, or progress", but the rendered reason
    // quotes the summary only — never a retired verb as a command.
    expect(json(res)).not.toMatch(/tm8 (session prompt|report|progress|whoami)/);
  });

  it('every match carries a reason and a helpRef so the answer is followable', () => {
    for (const m of searchHelp('find my tasks').matches) {
      expect(m.reason.length).toBeGreaterThan(5);
      expect(m.helpRef).toMatch(/^tm8:\/\/help\//);
    }
  });

  it('a query that matches nothing returns zero matches, not a hopeful guess', () => {
    expect(searchHelp('qqqxyzzy plugh').matches).toEqual([]);
  });
});

describe('every dimensioned value names its dimension, on EVERY surface', () => {
  /**
   * An unlabelled duration flag is how a 30-SECOND timeout silently becomes a
   * 30-millisecond one in somebody's script: the author reads "30" and believes
   * seconds, the CLI reads "30" and could mean anything. Help text is the only
   * place that ambiguity can be closed, so this sweeps every rendered surface
   * rather than trusting one spot-check.
   */
  const surfaces: { name: string; text: string }[] = [
    { name: 'root', text: json(rootHelp()) },
    ...PUBLIC_NOUNS.map((n) => ({ name: `noun:${n}`, text: json(nounHelp(n)) })),
    ...commands().map((c) => ({ name: `cmd:${c.command}`, text: json(commandHelp(c.path)) })),
    ...OPERATIONS.map((o) => ({ name: `op:${o.name}`, text: json(operationHelp(o.name)) })),
    ...(['bash', 'zsh', 'fish'] as const).map((s) => ({
      name: `completion:${s}`,
      text: completionScript(s),
    })),
  ];

  it('sweeps every surface: no surface names the timeout flag without naming SECONDS', () => {
    expect(surfaces.length).toBeGreaterThan(130);
    // fish spells long options `-l timeout`, so matching only `--timeout` would
    // silently skip the fish surface — the exact way a sweep passes while
    // proving less than it claims.
    const NAMES_TIMEOUT = /(?:--|-l )timeout/;
    let mentioning = 0;
    for (const s of surfaces) {
      expect(s.text, s.name).not.toMatch(/--timeout <n>/);
      // `--timeout-ms` (containers, §14) is EXEMPT because it already satisfies
      // the rule this sweep enforces: it names its dimension IN THE FLAG. It is
      // also a different flag from the global `--timeout <seconds>` — it had to
      // be renamed precisely because a per-command `--timeout` is unreachable
      // (parseInvocation strips the global wherever it appears). Stripping it
      // before the test keeps the sweep's teeth for the real `--timeout`: the
      // `mentioning` pin below is unchanged at 6, which is what proves this
      // strip hid none of the surfaces the sweep exists to catch.
      const text = s.text.replaceAll(/(?:--|-l )timeout-ms/g, '<timeout-ms flag>');
      if (!NAMES_TIMEOUT.test(text)) continue;
      mentioning++;
      // bash's `compgen -W` cannot carry per-option descriptions, so the
      // requirement is per-SURFACE rather than per-occurrence: a surface that
      // names the flag must also name its dimension somewhere a reader sees.
      expect(text, `${s.name} names the timeout flag but never its unit`).toMatch(
        /<seconds>|SECONDS/,
      );
    }
    // root help + all three completion scripts, plus the two renderings of the
    // events.subscribe row (cmd:event watch, op:events.subscribe) whose F7 note
    // names `--timeout <seconds>` for `--until-match`.
    // 6 -> 7 (Forms W1 CLI): the `form` noun shard's guide points at
    // `tm8 form wait <form-id> [--timeout <seconds>]` (W2). MEASURED.
    // 7 -> 8 (Forms W2): the `form wait` command shard documents
    // `--timeout <seconds>` (default 600, cap 3600). MEASURED.
    expect(mentioning).toBe(8);
  });

  it('`--limit` is rendered as a count, never a bare <n>', () => {
    for (const c of commands()) {
      const syntax = commandHelp(c.path)?.syntax ?? '';
      if (!syntax.includes('--limit')) continue;
      expect(syntax, c.command).toContain('--limit <count>');
    }
  });
});

describe('byte caps are enforced by truncating LOUDLY, never silently', () => {
  it('truncation names the section, the count omitted, and how to fetch the rest', () => {
    // Drive the cap down so the enforcement path is exercised for real rather
    // than only on a shard that happens to fit today.
    const shard = nounHelp('entity', { cap: 900 });
    expect(byteLength(shard)).toBeLessThanOrEqual(900);
    expect(shard?.truncated).toBeDefined();
    expect(shard?.truncated?.section).toBe('commands');
    expect(shard?.truncated?.omitted).toBeGreaterThan(0);
    expect(shard?.truncated?.fetch).toContain('tm8 help');
    expect(shard?.truncated?.cursor).toMatch(/\S/);
  });

  it('a truncated search result says so too', () => {
    const res = searchHelp('message', { cap: 400 });
    expect(byteLength(res)).toBeLessThanOrEqual(400);
    if (res.matches.length < 5) expect(res.truncated).toBeDefined();
  });
});

describe('help router — quoted paths resolve like unquoted ones', () => {
  /** Capture one help() run: the emitted stdout bytes and the exit path. */
  const invoke = (args: string[]): { stdout: string; code: number } => {
    let stdout = '';
    const out = createOutput({
      format: 'json',
      streams: {
        stdout: (chunk: string | Uint8Array) => { stdout += String(chunk); },
        stderr: () => {},
      },
    });
    const code = help(args, parseInvocation(['help', ...args]).options, out);
    return { stdout, code };
  };

  it('`tm8 help "entity get"` (ONE argv element) is byte-identical to the unquoted form', () => {
    const quoted = invoke(['entity get']);
    const unquoted = invoke(['entity', 'get']);
    expect(quoted.code).toBe(0);
    expect(quoted.stdout).toBe(unquoted.stdout);
    expect(quoted.stdout).toContain('tm8.help.command.v1');
  });

  it('a quoted three-token path resolves too, and stray whitespace is harmless', () => {
    const quoted = invoke(['  space   task-axis create ']);
    const unquoted = invoke(['space', 'task-axis', 'create']);
    expect(quoted.stdout).toBe(unquoted.stdout);
  });

  it('a genuinely unknown command still fails with the ORIGINAL args in the message', () => {
    expect(() => invoke(['utterly bogus'])).toThrowError(/utterly bogus/);
  });
});

describe('help router — an unknown verb on a known noun is a usage error, not the noun shard', () => {
  const invoke = (args: string[]): { stdout: string; code: number } => {
    let stdout = '';
    const out = createOutput({
      format: 'json',
      streams: {
        stdout: (chunk: string | Uint8Array) => { stdout += String(chunk); },
        stderr: () => {},
      },
    });
    const code = help(args, parseInvocation(['help', ...args]).options, out);
    return { stdout, code };
  };

  it('`tm8 help entity bogus` names the missing verb instead of exiting 0', () => {
    expect(() => invoke(['entity', 'bogus'])).toThrowError(/no verb `bogus` on noun `entity`/);
  });

  it('the error hints with the noun REAL verbs, taken from the shard itself', () => {
    try {
      invoke(['entity', 'bogus']);
      expect.unreachable('an unknown verb must throw');
    } catch (e) {
      expect((e as { hint?: string }).hint).toMatch(/\bget\b/);
      expect((e as { hint?: string }).hint).toContain('entity');
    }
  });

  it('hint verbs whose command path starts with ANOTHER noun render whole, not sliced', () => {
    // `entities.commands.complete` / `linkPr` are family `entity` but command
    // paths `task complete` / `task link-pr`. The hint used to slice the noun
    // prefix off unconditionally, rendering `mplete` and `nk-pr`.
    try {
      invoke(['entity', 'bogus']);
      expect.unreachable('an unknown verb must throw');
    } catch (e) {
      const hint = (e as { hint?: string }).hint ?? '';
      expect(hint).toContain('task complete');
      expect(hint).toContain('task link-pr');
      expect(hint).not.toMatch(/\bmplete\b/);
      expect(hint).not.toMatch(/\bnk-pr\b/);
    }
  });

  it('the quoted form fails identically after retokenization', () => {
    expect(() => invoke(['entity bogus'])).toThrowError(/no verb `bogus` on noun `entity`/);
  });

  it('bare `tm8 help entity` still renders the noun shard, exit 0', () => {
    const bare = invoke(['entity']);
    expect(bare.code).toBe(0);
    expect(bare.stdout).toContain('tm8.help.noun.v1');
  });
});

/**
 * Bug 01a0d2f1: live agents told to "tick your acceptance criteria" found no
 * route in help, then paid a 29.5 KB `entity get` to learn the write key.
 * These pin the route from every door they tried.
 */
describe('acceptance criteria: help routes to `task tick` (bug 01a0d2f1)', () => {
  it('--query ranks entities.commands.tick FIRST for the phrasings agents used', () => {
    for (const q of ['tick acceptance criterion', 'mark acceptance criteria done', 'check off criteria']) {
      const top = searchHelp(q).matches[0];
      expect(top?.operation, q).toBe('entities.commands.tick');
      expect(top?.command, q).toBe('task tick');
    }
  });

  it('`tm8 help task complete` names the tick verb and where the ids live', () => {
    const notes = commandHelp(['task', 'complete'])?.notes.join('\n') ?? '';
    expect(notes).toContain('tm8 task tick <task-id> <criterion-id>... --expect-version <n>');
    expect(notes).toContain('tm8 entity context <task-id>');
  });

  it('`tm8 help task tick` is a command shard with the merge-by-id syntax', () => {
    const shard = commandHelp(['task', 'tick']);
    expect(shard?.syntax).toContain('tm8 task tick <task-id> <criterion-id>... --expect-version <n> [--untick]');
    expect(shard?.operations).toEqual(['entities.commands.tick']);
  });
});
