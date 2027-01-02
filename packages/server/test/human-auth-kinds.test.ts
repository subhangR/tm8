/**
 * One allow-list for "is this session human" (task 01a0e24d, doc 01a0e257 v2
 * correction A). `HUMAN_AUTH_KINDS` in @tm8/contract mirrors 083's
 * `internal.require_human_auth_kind()`; every server guard imports it. Three
 * pins keep it that way:
 *   1. the export equals the SQL literal in 083;
 *   2. no server source holds a private copy (an array/set literal of the two
 *      kinds, or an `authKind === 'browser' || … 'cli'` chain);
 *   3. a catalog binding is `humanOnly` iff its registration is wrapped in
 *      `requireHumanSession` / `requireHumanLinkSession`, per file.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUMAN_AUTH_KINDS, OPERATIONS, isHumanAuthKind } from '@tm8/contract';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SERVER_SRC = join(ROOT, 'packages/server/src');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('HUMAN_AUTH_KINDS', () => {
  it('equals the allow-list in 083 internal.require_human_auth_kind()', () => {
    const sql = readFileSync(join(ROOT, 'db/migrations/083_credential_sessions.sql'), 'utf8');
    const body = sql.slice(sql.indexOf('function internal.require_human_auth_kind'));
    const literal = /not in \(([^)]*)\)/.exec(body)?.[1];
    expect(literal).toBeDefined();
    const kinds = literal!.split(',').map((part) => part.trim().replace(/^'|'$/g, ''));
    expect([...HUMAN_AUTH_KINDS].sort()).toEqual(kinds.sort());
  });

  it('fails closed and does not admit a link session', () => {
    for (const kind of ['link', 'agent', 'agent_runtime', '', null, undefined, 'Browser']) {
      expect(isHumanAuthKind(kind)).toBe(false);
    }
    expect(isHumanAuthKind('browser')).toBe(true);
    expect(isHumanAuthKind('cli')).toBe(true);
  });

  it('has no private copy anywhere in server src', () => {
    const copies: string[] = [];
    for (const file of sources(SERVER_SRC)) {
      const text = readFileSync(file, 'utf8');
      if (/['"](browser|cli)['"]\s*,\s*['"](browser|cli)['"]/.test(text)
        || /authKind\s*===\s*['"](browser|cli)['"]/.test(text)) {
        copies.push(file.slice(ROOT.length));
      }
    }
    expect(copies).toEqual([]);
  });
});

describe('catalog humanOnly ⇔ registered through a human guard', () => {
  const FILES = [
    'packages/server/src/facade/handlers/w2/credentials.ts',
    'packages/server/src/facade/handlers/w2/inbox-read-marks.ts',
    'packages/server/src/facade/handlers/w2/space-links.ts',
    'packages/server/src/facade/handlers/w2/servers.ts',
    // 284: only `spaces.styleDefault.set` is human-only; the style reads and
    // personal writes stay open to agents (spec §7).
    'packages/server/src/facade/handlers/w2/styles.ts',
    // 345: `mcp.servers.request` is the one human-only operation registered
    // from the DEFINITIONS file rather than the runtime one — it needs no MCP
    // runtime bridge, only a member and a Space.
    'packages/server/src/mcp/definitions.ts',
    'packages/server/src/mcp/handlers.ts',
    // The add-project repository picker (`github.repos.list`).
    'packages/server/src/github/repos.ts',
    // §5.5 (357): all three `mcp.tokens.*` are human-only. A token that acts as
    // a member is minted and revoked by that member at a keyboard — never by
    // their agent carrying their identity, and never by another MCP token.
    'packages/server/src/mcp/tokens.ts',
    'packages/server/src/mcp/registry.ts',
    // Observe (469): the server's numbers, and logins, connector calls and approvals.
    'packages/server/src/telemetry/handlers.ts',
    // The launch dialog's list of a person's own Claude connectors.
    'packages/server/src/facade/execution-handlers.ts',
    // 480: whether sessions come back after a restart is for a server admin, a person.
    'packages/server/src/come-back/handlers.ts',
    // 489: whether tm8 writes down what agents say is switched by a person, an admin of the Space.
    'packages/server/src/talk/handlers.ts',
    // §5.6 (346): the audit read is a human oversight surface (lead ruling on #1321).
    'packages/server/src/mcp/audit.ts',
    'packages/server/src/tools/handlers.ts',
    // §10.4: `chat.getMcpSelections` is the one chat operation registered
    // through `requireHumanSession`. Its siblings rely on the family's own
    // `refuseChatRuntimeBearer` plus a human gate inside their RPC, and
    // `read_mcp_launch_selections` has no such gate — so this door carries the
    // wrapper for real and the catalog flags it.
    'packages/server/src/chat/handlers.ts',
    // 395: bridges.create/retarget/remove (design §3.4: human-only).
    'packages/server/src/bridges/handlers.ts',
    // Who is in a space: invites, roles and removal (464's PR).
    'packages/server/src/facade/handlers/w2/identity-spaces.ts',
    'packages/server/src/membership/handlers.ts',
    // Merging a pull request (474): the one human-only door that also asks its person.
    'packages/server/src/facade/handlers/w2/entities-commands-tracking.ts',
    // The edits and the conversation of a pull request, read with the person's own GitHub login.
    'packages/server/src/work-board/pull-request-read.ts',
    // 516: a pass for a voice room names a member, so an agent with one would be heard as that person.
    'packages/server/src/facade/handlers/voice.ts',
    // 472: only a person approves a product craft's pages.
    'packages/server/src/crafts/handlers.ts',
  ];

  it('matches op by op, not by prefix', () => {
    const wrapped = new Set<string>();
    for (const file of FILES) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      for (const match of text.matchAll(/'([A-Za-z.]+)':\s*requireHuman(?:Link)?Session\(/g)) {
        wrapped.add(match[1]!);
      }
    }
    const flagged = new Set(OPERATIONS.filter((op) => op.humanOnly === true).map((op) => op.name));
    expect([...flagged].sort()).toEqual([...wrapped].sort());
    // The reads beside them stay open to agents.
    for (const op of ['spaceLinks.list', 'spaceLinks.audit', 'spaceLinks.invoke', 'servers.get', 'servers.list', 'servers.probe',
      'spaces.styleDefault.get', 'styles.push']) {
      expect(flagged.has(op)).toBe(false);
    }
  });
});
