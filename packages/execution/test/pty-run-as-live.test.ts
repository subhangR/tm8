// A REAL PTY through the run-as door: node-pty is NOT mocked here. node-pty execs the sudo argv,
// sudo execs the installed launcher script, the launcher execs the shell, and this test reads the
// bytes that came back out of the pty — the only evidence that a session actually started.
//
// The one thing it cannot show is the uid change: this node has no root, no `tm8` entry in
// /etc/subuid, no newuidmap, and /proc/self/uid_map writes are refused, so `sudo` here is a
// stand-in that parses the production argv and execs without setuid. The uid, the cleared groups
// and the pty ownership are measured by `verifyAgentIsolation` and the negative-reach loop in
// deploy/vault/agent-launcher/README.md, on a host that has root.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { PtyHostService } from '../src/pty/PtyHostService.js';
import type { AgentIsolation } from '../src/spawn/agent-isolation.js';

const LAUNCHER = fileURLToPath(new URL('../../../deploy/vault/agent-launcher/tm8-agent-exec', import.meta.url));

function standInDoor(): AgentIsolation {
  const dir = mkdtempSync(join(tmpdir(), 'tm8-pty-live-'));
  const sudo = join(dir, 'sudo');
  // sudo's behaviour minus the setuid: parse the argv, keep only the named variables, and replace
  // PATH the way `secure_path` does — so the launcher's `--set PATH=` is what has to put it back.
  writeFileSync(sudo, `#!/bin/sh
set -eu
preserve=""
while [ $# -gt 0 ]; do
  case $1 in
    -n) shift ;;
    -u) shift 2 ;;
    --preserve-env=*) preserve=\${1#--preserve-env=}; shift ;;
    --) shift; break ;;
    *) echo "sudo stand-in: unexpected $1" >&2; exit 1 ;;
  esac
done
keep=""
for name in $(echo "$preserve" | tr ',' ' '); do
  eval "value=\\\${$name-}"
  if [ -n "\${value}" ]; then keep="$keep $name=$value"; fi
done
exec env -i PATH=/secure/path $keep "$@"
`);
  chmodSync(sudo, 0o755);
  return Object.freeze({ runAs: { variant: 'uid', first: 60_000, last: 60_000 }, sudo, launcher: LAUNCHER });
}

/**
 * Spawn and collect the child's bytes AS THEY ARRIVE. The replay ring is not an option: when the
 * process exits, PtyHostService drops the session entry and `getReplay` returns null, so a test
 * that read afterwards would see nothing and be unable to tell a dead launcher from a quick one.
 */
async function runAndCollect(
  host: PtyHostService,
  sessionId: string,
  params: { command: string; cwd: string; env: Record<string, string> },
): Promise<{ output: string; exit: { exitCode: number | null; signal: number | null } | null }> {
  host.spawn({ sessionId, ...params });
  const chunks: Buffer[] = [];
  const stop = host.onFrames(sessionId, (frame) => { chunks.push(frame); });
  expect(stop).not.toBeNull();
  const exit = await host.waitForBootSettlement(sessionId, 10_000);
  stop?.();
  return { output: Buffer.concat(chunks).toString('utf8'), exit };
}

describe('a real PTY spawned through the agent launcher', () => {
  it('runs the agent command and streams its bytes back, with the curated env intact', async () => {
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: standInDoor() });
    const sessionId = 'live-session-1';
    const home = mkdtempSync(join(tmpdir(), 'tm8-pty-live-home-'));
    try {
      const { output, exit } = await runAndCollect(host, sessionId, {
        command: 'printf "PATH=%s HOME=%s KEY=%s SUDO=%s DONE\\n" "$PATH" "$HOME" "$ANTHROPIC_API_KEY" "${SUDO_USER-unset}"',
        cwd: home,
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, SHELL: '/bin/sh', ANTHROPIC_API_KEY: 'sk-ant-live' },
      });
      // A session that died in the launcher would exit non-zero with no output at all.
      expect(exit?.exitCode).toBe(0);
      // PATH restored over secure_path, HOME kept, the agent's own credential delivered, and sudo's
      // own breadcrumbs unset.
      expect(output).toContain(`HOME=${home}`);
      expect(output).toContain('KEY=sk-ant-live');
      expect(output).toContain('SUDO=unset');
      expect(output).not.toContain('/secure/path');
    } finally { host.shutdownAll(); }
  }, 20_000);

  it('reports the uid the child actually ran as — the claim no API 200 can make', async () => {
    const host = new PtyHostService({ defaultShell: '/bin/sh', agentIsolation: standInDoor() });
    const sessionId = 'live-session-2';
    try {
      const { output, exit } = await runAndCollect(host, sessionId, {
        command: 'echo "ranas=$(id -u) END"',
        cwd: tmpdir(),
        env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmpdir(), SHELL: '/bin/sh' },
      });
      expect(exit?.exitCode).toBe(0);
      // Through the stand-in there is no setuid, so this is THIS process's uid. On a host with the
      // real sudoers rule it is the agent uid, and that is what the README's step 4 reads back.
      expect(output).toContain(`ranas=${String(process.getuid?.() ?? -1)}`);
    } finally { host.shutdownAll(); }
  }, 20_000);
});
