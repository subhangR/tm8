// A program that tm8 starts and that lives on holds its own terminal, or its own pipes, and no
// terminal of another one. Real terminals and real programs; the answers come from the kernel, in /proc.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as nodePty from 'node-pty';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ToolDefinitionSchema } from '@tm8/contract';
import { ANTIGRAVITY_TOKEN_FILE, antigravityHomeEnv } from '../src/credentials/antigravity.js';
import { execClean, spawnClean } from '../src/pty/exec-clean.js';
import { PtyHostService } from '../src/pty/PtyHostService.js';
import { DeepSeekClient } from '../src/runtime/deepseek-acp.js';
import { AntigravityHarnessAdapter, ClaudeHeadlessAdapter, CodexAppServerAdapter, type LaunchMaterial } from '../src/runtime/index.js';
import { McpStdioClient } from '../src/runtime/mcp-stdio-client.js';
import { ToolSessionLauncher } from '../src/tool/index.js';
import { input } from './harness-test-support.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const dir = mkdtempSync(join(tmpdir(), 'tm8-exec-clean-'));
/** Says its process id, then lives until its input ends. Antigravity asks it first whether its login is good. */
const program = join(dir, 'program');
const pidFile = join(dir, 'pid');
const PATH = process.env.PATH ?? '/usr/bin:/bin';
const env = { PATH, HOME: dir, SHELL: '/bin/sh', PID_FILE: pidFile };
const host = new PtyHostService({ agentIsolation: null });
const running = new Set<number>();

/** The process id that the program itself writes down. */
async function started(): Promise<number> {
  const pid = await vi.waitFor(() => Number(/^(\d+)\n$/.exec(readFileSync(pidFile, 'utf8'))![1]), { timeout: 20_000, interval: 20 });
  running.add(pid);
  rmSync(pidFile);
  return pid;
}

/** Every terminal a process holds: its own side of one (`/dev/pts/7`), or the side tm8 types and reads on (`ptmx`). */
function terminals(pid: number): string[] {
  return readdirSync(`/proc/${String(pid)}/fd`)
    .map((fd) => readlinkSync(`/proc/${String(pid)}/fd/${fd}`))
    .filter((file) => file.startsWith('/dev/pt'));
}

/** What a program can know of its own start. */
function start(pid: number) {
  const read = (name: string) => readFileSync(`/proc/${String(pid)}/${name}`, 'utf8');
  const [, , group, session] = read('stat').slice(read('stat').lastIndexOf(')') + 2).split(' ');
  return {
    arguments: read('cmdline').split('\0'),
    environment: read('environ').split('\0').sort(),
    folder: readlinkSync(`/proc/${String(pid)}/cwd`),
    state: read('status').split('\n').filter((line) => /^(Umask|Uid|Gid|Groups|Sig(Blk|Ign|Cgt)|Cap|NoNewPrivs|Seccomp:)/.test(line)),
    limits: read('limits'),
    leads: { group: Number(group) === pid, session: Number(session) === pid },
  };
}

function end(): void {
  for (const pid of running) try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ }
  running.clear();
}

function material(harness: 'codex' | 'antigravity'): LaunchMaterial {
  return {
    harness, command: program, argvPrefix: [], cwd: dir, modelConfigDir: dir, env: { ...antigravityHomeEnv(dir), PID_FILE: pidFile },
    instructionText: '', providerConfig: {}, mcpConfigPath: join(dir, 'mcp.json'), mcpServers: [], nativeTools: [], allowedTools: [],
  };
}

describe.runIf(process.platform === 'linux')('a program that tm8 starts', () => {
  const older: string[] = [];

  beforeAll(async () => {
    writeFileSync(program, `#!/bin/sh
[ "$1" = login ] && exit 0
echo $$ > "$PID_FILE"
while read -r line; do :; done
`);
    chmodSync(program, 0o755);
    writeFileSync(join(dir, 'mcp.json'), '{}');
    mkdirSync(dirname(join(dir, ...ANTIGRAVITY_TOKEN_FILE)), { recursive: true });
    writeFileSync(join(dir, ...ANTIGRAVITY_TOKEN_FILE), 'token');
    for (const sessionId of ['older 1', 'older 2', 'older 3']) {
      host.spawn({ sessionId, command: `exec ${program}`, cwd: dir, env });
      const pid = await started();
      running.delete(pid);
      older.push(terminals(pid)[0]!);
    }
  });
  afterEach(end);
  afterAll(() => {
    host.shutdownAll();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each<[string, () => unknown]>([
    ['an agent', () => host.spawn({ sessionId: 'agent', command: `exec ${program}`, cwd: dir, env })],
    ['a tool run', () => new ToolSessionLauncher({ pty: host, dataDir: dir, baseUrl: 'http://127.0.0.1:1' }).launch({
      sessionId: 'tool', toolId: 'tool', toolVersion: 1, cwd: dir, keepOpen: false,
      definition: ToolDefinitionSchema.parse({ name: 'tool', description: '', help: '', source: `exec ${program}`,
        runtime: 'bash', inputs: [], tm8Access: 'none', timeoutSeconds: 60 }),
      inputs: { values: {}, env: { PID_FILE: pidFile }, secretEnvKeys: [], secretValues: [], credentialIds: [] },
      recordExit: async () => {}, revokeToken: async () => {},
    })],
  ])('%s holds its own terminal only', async (_name, open) => {
    await open();
    const [own, ...rest] = terminals(await started());
    expect(rest).toEqual([own, own]);
    expect(own).toMatch(/^\/dev\/pts\/\d+$/);
    expect(older).not.toContain(own);
  });

  it.each<[string, () => unknown]>([
    ['a Claude chat', () => new ClaudeHeadlessAdapter({ command: program, env }).startThread({
      threadId: 'thread', nativeSessionId: '018f47f2-c091-7b2e-8f8a-101010101010', model: 'claude-sonnet-4-5', cwd: dir,
      systemPrompt: 'x', mcpConfigPath: join(dir, 'mcp.json'), availableTools: [], allowedTools: ['Read'], env: { PID_FILE: pidFile },
    })],
    ['a Codex chat', () => new CodexAppServerAdapter({ nodeId: 'node1' }).open(input(material('codex')))],
    ['an Antigravity chat', () => {
      const launch = input(material('antigravity'));
      const target = { ...launch.config.target, model: 'gemini-4-hydrogen-medium' };
      return new AntigravityHarnessAdapter({ nodeId: 'node1' }).open({ ...launch, config: { ...launch.config, target } });
    }],
    ['a DeepSeek chat', () => new DeepSeekClient({
      command: program, argv: [], env, cwd: dir, model: 'x', effort: null, servers: [], onUpdate: () => {},
    }).open()],
    ['a connector', () => new McpStdioClient({ name: 'connector', command: program, args: [], env, cwd: dir }, {}).initialize()],
  ])('%s holds no terminal', async (_name, open) => {
    // The program never answers, so what the caller waits for fails once it is ended.
    void Promise.resolve(open()).catch(() => {});
    expect(terminals(await started())).toEqual([]);
  });

  it('is seen by this test when it does hold the others', async () => {
    spawn(program, { env, stdio: 'pipe' });
    expect(terminals(await started()).filter((file) => file.endsWith('ptmx')).length).toBeGreaterThanOrEqual(older.length);
  });

  describe('starts as it would without anything in between', () => {
    // What would change how Node itself starts, and values that are easily broken on the way.
    const odd = { ...env, NODE_OPTIONS: '--require /nowhere.js', UV_THREADPOOL_SIZE: '1', LD_PRELOAD: '', EMPTY: '', LINES: 'a\nb=c',
      'with.dot': 'ü', '+PLUS': '1', TERM: 'dumb', PWD: '/elsewhere' };

    it('in a terminal', async () => {
      const size = join(dir, 'size');
      const command = `stty size > ${size}; exec ${program} a "b  c" "" --version -- -e`;
      const seen = async () => {
        const pid = await started();
        return { ...start(pid), size: readFileSync(size, 'utf8') };
      };
      const direct = nodePty.spawn('/bin/sh', ['-c', command], { name: 'xterm-256color', cols: 101, rows: 33, cwd: dir, env: odd });
      const without = await seen();
      expect(running).toContain(direct.pid);
      host.spawn({ sessionId: 'same', command, cwd: dir, env: odd, cols: 101, rows: 33 });
      expect(await seen()).toEqual(without);
      expect(without.size).toBe('33 101\n');
      expect(without.environment).toContain('NODE_OPTIONS=--require /nowhere.js');
    });

    it('with pipes, found on its own PATH', async () => {
      const args = ['a', 'b  c', '', '--version', '--', '-e'];
      const options = { cwd: dir, env: { ...odd, PATH: `/nowhere:${dir}:${PATH}` }, stdio: 'pipe' as const, detached: true };
      const seen = async (child: ChildProcess) => {
        const pid = await started();
        expect(pid).toBe(child.pid);
        return start(pid);
      };
      const without = await seen(spawn('program', args, options));
      expect(await seen(spawnClean('program', args, options))).toEqual(without);
    });

    it.each([['exit 0', 0, null], ['exit 7', 7, null], ['kill -TERM $$', 0, 15]])('and ends as it would: %s', async (command, exitCode, signal) => {
      host.spawn({ sessionId: 'ends', command, cwd: dir, env });
      expect(await host.waitForBootSettlement('ends', 20_000)).toEqual({ exitCode, signal });
    });

    const outcome = (child: ChildProcess) => new Promise((resolve) => {
      let out = '';
      child.stdout?.on('data', (chunk: Buffer) => { out += chunk.toString(); });
      child.once('error', (error: NodeJS.ErrnoException) => resolve(error.code));
      child.once('close', (code) => resolve(`${out}${String(code)}`));
    });
    it.each([
      ['a program that is not there', 'nowhere', undefined, 'ENOENT'],
      ['a file that may not be run', 'closed', undefined, 'EACCES'],
      ['a script whose interpreter is gone', 'orphan', '#!/nowhere/python\n', 'ENOENT'],
      ['a script without a first line', 'plain', 'echo "$0 $1"\n', `${dir}/plain x\n0`],
    ])('and fails or runs as it would: %s', async (_name, file, content, expected) => {
      if (content !== undefined || file === 'closed') writeFileSync(join(dir, file), content ?? '');
      if (content !== undefined) chmodSync(join(dir, file), 0o755);
      const options = { cwd: dir, env: { ...env, PATH: `${dir}:${PATH}` }, stdio: 'pipe' as const };
      expect(await outcome(spawn(file, ['x'], options))).toBe(expected);
      expect(await outcome(spawnClean(file, ['x'], options))).toBe(expected);
    });
  });

  describe('when the start itself cannot run', () => {
    const { execPath } = process;
    afterEach(() => { process.execPath = execPath; });

    it('says so at once, for an agent and for a chat', async () => {
      process.execPath = '/bin/false';
      host.spawn({ sessionId: 'broken', command: `exec ${program}`, cwd: dir, env });
      expect(await host.waitForBootSettlement('broken', 1)).toEqual({ exitCode: 1, signal: null });
      await expect(new ClaudeHeadlessAdapter({ command: program, env, bootSettlementMs: 1 }).startThread({
        threadId: 'thread', nativeSessionId: '018f47f2-c091-7b2e-8f8a-101010101010', model: 'claude-sonnet-4-5', cwd: dir,
        systemPrompt: 'x', mcpConfigPath: join(dir, 'mcp.json'), availableTools: [], allowedTools: ['Read'],
      })).rejects.toThrow('exited during boot');
    });

    it('answers in words, and with the code of a shell that cannot run a program', () => {
      const { file, args } = execClean({ file: 'sh', args: [], env });
      const withoutProgram = args.slice(0, args.indexOf('--') + 1);
      const { status, stderr } = spawnSync(file, withoutProgram, { env: {}, encoding: 'utf8' });
      expect(stderr).toMatch(/^tm8 could not start /);
      expect(status).toBe(127);
    });

    it('names the Node it needs, and starts nothing', () => {
      const execve = Object.getOwnPropertyDescriptor(process, 'execve')!;
      delete (process as { execve?: unknown }).execve;
      try {
        expect(() => host.spawn({ sessionId: 'old', command: 'true', cwd: dir, env })).toThrow(/needs Node 22\.15 or newer/);
        expect(host.hasSession('old')).toBe(false);
      } finally { Object.defineProperty(process, 'execve', execve); }
    });

    it('counts an early death from when the program runs, however slow the start is', async () => {
      const slow = join(dir, 'slow-node');
      writeFileSync(slow, `#!/bin/sh\nsleep 0.5\nexec ${execPath} "$@"\n`);
      chmodSync(slow, 0o755);
      process.execPath = slow;
      host.spawn({ sessionId: 'slow', command: 'exit 3', cwd: dir, env });
      expect(await host.waitForBootSettlement('slow', 150)).toEqual({ exitCode: 3, signal: null });
    });
  });
});
