// TM8_VAULT_AGENT_RUN_AS is read by TWO halves of one feature: the relay refuses to boot unless the
// host matches it (packages/server/src/vault/boundary.ts, checks R1-R6), and the spawner puts agents
// where it says (packages/execution/src/spawn/agent-isolation.ts). If the two ever disagreed about
// what a value MEANS, the dangerous direction is silent: the relay would check a range that is not
// the range agents actually run in, and every check would pass while the boundary was not there.
//
// The spawner keeps its own copy of the parser rather than importing the server's — @tm8/execution
// must not depend on @tm8/server, and the relay package is the server's. So this test pins the copy
// against the original BY SOURCE: the regex, the limit and the function body must be byte-identical.
// It reads the other two files as text on purpose; importing them would drag @tm8/vault into this
// package's test graph.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseAgentRunAs } from '../src/spawn/agent-isolation.js';

const SPAWNER = fileURLToPath(new URL('../src/spawn/agent-isolation.ts', import.meta.url));
const RELAY = fileURLToPath(new URL('../../server/src/vault/boundary.ts', import.meta.url));
const HOST_IDENTITY = fileURLToPath(new URL('../../vault/src/relay/host-identity.ts', import.meta.url));

function read(path: string): string {
  const text = readFileSync(path, 'utf8');
  expect(text.length, `${path} must exist for this parity test to mean anything`).toBeGreaterThan(0);
  return text;
}

/** The `const RUN_AS = /.../;` line, verbatim. */
function runAsRegexLine(source: string, path: string): string {
  const line = /^const RUN_AS = .*$/m.exec(source);
  expect(line, `no \`const RUN_AS = ...\` line in ${path}`).not.toBeNull();
  return line?.[0] ?? '';
}

/** The body of `parseAgentRunAs`, from its signature to the closing brace in column 1. */
function parserBody(source: string, path: string): string {
  const start = source.indexOf('export function parseAgentRunAs(');
  expect(start, `no parseAgentRunAs in ${path}`).toBeGreaterThanOrEqual(0);
  const end = source.indexOf('\n}', start);
  expect(end, `parseAgentRunAs in ${path} has no closing brace`).toBeGreaterThan(start);
  return source.slice(start, end + 2);
}

describe('TM8_VAULT_AGENT_RUN_AS means the same thing to the relay and to the spawner', () => {
  const spawner = read(SPAWNER);
  const relay = read(RELAY);

  it('parses the three forms with the identical regex', () => {
    expect(runAsRegexLine(spawner, SPAWNER)).toBe(runAsRegexLine(relay, RELAY));
  });

  it('has a byte-identical parseAgentRunAs', () => {
    // If this fails: the relay's copy is the original. Copy it over, do not "fix" it here, and check
    // whether the change needs a new reason in agentIsolationFact.
    expect(parserBody(spawner, SPAWNER)).toBe(parserBody(relay, RELAY));
  });

  it('uses the same uid ceiling as the relay package', () => {
    const ceiling = /^export const MAX_HOST_ID = (.+);$/m.exec(read(HOST_IDENTITY))?.[1];
    expect(ceiling).toBeDefined();
    expect(/^const MAX_HOST_ID = (.+);$/m.exec(spawner)?.[1]).toBe(ceiling);
  });

  it('agrees on a corpus of values, including the ones that must be refused', () => {
    const corpus = [
      undefined, '', '   ', 'uid:1', 'uid:60000', 'uid:4294967294', 'uid:4294967295', 'uid:0', 'uid:00',
      'uid:007', 'uid:-1', 'uid: 60000', 'uids:60000-60007', 'uids:60007-60000', 'uids:60000-60000',
      'gvisor:60000-60007', 'gvisor:1-4294967294', 'uids:1', 'gvisor:60000', 'uid:60000,uid:60001',
      'uid:60000 ', 'UID:60000', 'uid:60000\n', 'uid:1e3', 'uids:60000-60007-60008', 'bubblewrap:60000',
      'uid:99999999999', 'uids:0-10',
    ];
    // Encoded rather than described: a reviewer should be able to read the agreed meaning off this
    // list, and a change to either parser that moves any line of it fails above.
    const seen = corpus.map((value) => [value ?? '(unset)', JSON.stringify(parseAgentRunAs(value)) ?? 'undefined'] as const);
    expect(Object.fromEntries(seen)).toEqual({
      '(unset)': 'undefined',
      '': 'undefined',
      '   ': 'undefined',
      'uid:1': '{"variant":"uid","first":1,"last":1}',
      'uid:60000': '{"variant":"uid","first":60000,"last":60000}',
      'uid:4294967294': '{"variant":"uid","first":4294967294,"last":4294967294}',
      'uid:4294967295': 'null',
      'uid:0': 'null',
      'uid:00': 'null',
      'uid:007': 'null',
      'uid:-1': 'null',
      'uid: 60000': 'null',
      'uids:60000-60007': '{"variant":"uids","first":60000,"last":60007}',
      'uids:60007-60000': 'null',
      'uids:60000-60000': '{"variant":"uids","first":60000,"last":60000}',
      'gvisor:60000-60007': '{"variant":"gvisor","first":60000,"last":60007}',
      'gvisor:1-4294967294': '{"variant":"gvisor","first":1,"last":4294967294}',
      'uids:1': 'null',
      'gvisor:60000': 'null',
      'uid:60000,uid:60001': 'null',
      // Trailing whitespace and a trailing newline are trimmed: a knob set from a file is still valid.
      'uid:60000 ': '{"variant":"uid","first":60000,"last":60000}',
      'uid:60000\n': '{"variant":"uid","first":60000,"last":60000}',
      'UID:60000': 'null',
      'uid:1e3': 'null',
      'uids:60000-60007-60008': 'null',
      'bubblewrap:60000': 'null',
      'uid:99999999999': 'null',
      'uids:0-10': 'null',
    });
  });

  it('freezes what it returns, so no caller can widen a range after it was checked', () => {
    const parsed = parseAgentRunAs('uids:60000-60007');
    expect(Object.isFrozen(parsed)).toBe(true);
  });
});
