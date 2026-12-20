import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinTools, keyVarFor, PromptReader, secretMask, toolEnv } from '../src/runtime/api-session.js';
import { buildAgentCommand, directApiSessionProvider, supportsPositionalPrompt, withAgentPrompt, type ResolvedLaunchConfig } from '../src/spawn/manifest.js';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tm8-api-session-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const signal = new AbortController().signal;

describe('PromptReader', () => {
  it('ends a prompt at Enter, and keeps a bracketed paste whole, newlines included', () => {
    const prompts: string[] = [];
    const reader = new PromptReader(text => prompts.push(text));
    reader.feed('first\r');
    reader.feed('\x1b[200~line one\nline ');
    reader.feed('two\x1b[201~\r');
    reader.feed('\r\r');
    expect(prompts).toEqual(['first', 'line one\nline two']);
  });
});

describe('built-in session tools', () => {
  it('gives safe and plan sessions read-only tools only', () => {
    for (const access of ['safe', 'plan'] as const) {
      expect(builtinTools(dir, access, {}).tools.map(t => t.name)).toEqual(['read_file', 'list_dir', 'search']);
      expect(builtinTools(dir, access, {}).run('shell', { command: 'true' }, signal)).toBeNull();
    }
    expect(builtinTools(dir, 'auto', {}).tools.map(t => t.name)).toEqual(['read_file', 'list_dir', 'search', 'write_file', 'edit_file', 'shell']);
  });

  it('writes, edits and reads inside the working directory, and refuses a write outside it', async () => {
    const { run } = builtinTools(dir, 'acceptEdits', {});
    expect((await run('write_file', { path: 'a/b.txt', content: 'one\ntwo\n' }, signal))!.isError).toBe(false);
    expect((await run('edit_file', { path: 'a/b.txt', old_string: 'two', new_string: 'three' }, signal))!.isError).toBe(false);
    expect(await readFile(join(dir, 'a/b.txt'), 'utf8')).toBe('one\nthree\n');
    expect((await run('read_file', { path: 'a/b.txt' }, signal))!.text).toBe('1\tone\n2\tthree\n3\t');
    const outside = await run('write_file', { path: '../escape.txt', content: 'x' }, signal);
    expect(outside).toMatchObject({ isError: true });
    expect(outside!.text).toMatch(/outside the working directory/);
  });

  it('refuses an ambiguous edit unless replace_all is set', async () => {
    await writeFile(join(dir, 'f.txt'), 'x x');
    const { run } = builtinTools(dir, 'auto', {});
    expect(await run('edit_file', { path: 'f.txt', old_string: 'x', new_string: 'y' }, signal)).toMatchObject({ isError: true });
    expect((await run('edit_file', { path: 'f.txt', old_string: 'x', new_string: 'y', replace_all: true }, signal))!.isError).toBe(false);
    expect(await readFile(join(dir, 'f.txt'), 'utf8')).toBe('y y');
  });

  it('runs a shell command in the working directory with the exit code, and searches files', async () => {
    await writeFile(join(dir, 'g.txt'), 'needle here\n');
    const { run } = builtinTools(dir, 'auto', { PATH: process.env.PATH });
    expect((await run('shell', { command: 'pwd; exit 3' }, signal))!.text).toMatch(/\[exit 3\]$/);
    expect((await run('search', { pattern: 'need+le' }, signal))!.text).toContain('g.txt:1:needle here');
  });
});

describe('sign-in files', () => {
  it('are refused outside the checkout, also through a link, while other folders and the checkout read as before', async () => {
    const home = await mkdtemp(join(tmpdir(), 'tm8-home-')); const work = join(dir, 'work');
    for (const folder of [work, join(home, '.config/gh'), join(home, 'skills'), join(home, 'data/credentials'), join(home, 'data/manifests'), join(home, 'repo/src/credentials')]) await mkdir(folder, { recursive: true });
    const env = { PATH: process.env.PATH, HOME: home, TM8_MANIFEST_PATH: join(home, 'data/manifests/s.json') };
    const closed = [join(home, '.config/gh/hosts.yml'), join(home, '.env.local'), join(home, 'data/credentials/key')];
    const open = [join(home, 'skills/SKILL.md'), join(home, 'repo/src/credentials/index.ts'), join(home, '.env.example'), join(work, '.env')];
    for (const file of [...closed, ...open]) await writeFile(file, 'needle');
    await symlink(closed[0]!, join(work, 'link'));
    const { run } = builtinTools(work, 'plan', env);
    for (const path of [...closed, 'link', '/proc/self/environ']) expect(await run('read_file', { path }, signal), path).toMatchObject({ isError: true });
    for (const path of [...open, '.env']) expect((await run('read_file', { path }, signal))!.text, path).toContain('needle');
    const found = (await run('search', { pattern: 'needle', path: home }, signal))!.text;
    expect(found).toContain('SKILL.md'); expect(found).not.toContain('hosts.yml'); expect(found).not.toContain('.env.local');
    await rm(home, { recursive: true, force: true });
  });
});

describe('the session environment', () => {
  it('reads Grok from XAI_API_KEY and Kimi from the token spawn sets, and gives tools none of them', () => {
    expect(keyVarFor('grok')).toBe('XAI_API_KEY');
    expect(keyVarFor('moonshot')).toBe('ANTHROPIC_AUTH_TOKEN');
    const env = toolEnv({ PATH: '/bin', XAI_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 'k', ANTHROPIC_BASE_URL: 'u', OPENAI_API_KEY: 'k', TM8_AGENT_TOKEN: 't' });
    expect(Object.keys(env).sort()).toEqual(['PATH', 'TM8_AGENT_TOKEN']);
  });
});

describe('credentials in tool output', () => {
  it('masks the session keys and dotenv secrets in files, searches and commands, and leaves code alone', async () => {
    const key = 'provider-key-1234567890', token = 'agent.token/with+odd=chars';
    const { run } = builtinTools(dir, 'auto', { PATH: process.env.PATH, TM8_AGENT_TOKEN: token }, secretMask({ XAI_API_KEY: key, TM8_AGENT_TOKEN: token }));
    const code = 'const KEY=process.env.XAI_API_KEY; // TOKEN=short';
    await writeFile(join(dir, 'environ'), `HOME=/x\0XAI_API_KEY=${key}\0TM8_AGENT_TOKEN=${token}\0`);
    await writeFile(join(dir, '.env'), `OTHER_API_KEY=abcdefghij0123456789\nMODE=fast\n${code}\n`);
    const outputs = [await run('read_file', { path: 'environ' }, signal), await run('read_file', { path: '.env' }, signal),
      await run('search', { pattern: 'OTHER' }, signal), await run('shell', { command: 'echo $TM8_AGENT_TOKEN; cat .env' }, signal)].map(result => result!.text);
    for (const secret of [key, token, 'abcdefghij0123456789']) expect(outputs.join('\n')).not.toContain(secret);
    expect(outputs[0]).toContain('XAI_API_KEY=[credential-redacted]');
    expect(outputs[1]).toContain('MODE=fast');
    expect(outputs[1]).toContain(code);
  });
});

describe('session command', () => {
  const launch = (agentTool: string, model: string) => ({
    agentTool, model, reasoningEffort: 'high', permissionMode: 'acceptEdits', accessMode: 'acceptEdits',
    mcpSelections: [], generalBrowser: null, mcpServers: [], harnessSurface: 'inherit',
  }) as unknown as ResolvedLaunchConfig;

  it('runs Grok and Kimi models on the provider runner, and leaves other models on their CLI', () => {
    const env = { PATH: '/bin' };
    expect(directApiSessionProvider(launch('codex', 'grok-4.7'), env)).toBe('grok');
    expect(directApiSessionProvider(launch('claude-code', 'kimi-k3.1-pro'), env)).toBe('moonshot');
    expect(directApiSessionProvider(launch('claude-code', 'claude-opus-5'), env)).toBeNull();
    expect(directApiSessionProvider(launch('codex', 'grok-4.7'), { TM8_AGENT_CMD: 'wrapper' })).toBeNull();

    const grok = buildAgentCommand(launch('codex', 'grok-4.7'), env);
    expect(grok).toContain('api-session.js');
    expect(grok).not.toMatch(/\bcodex\b/);
    expect(grok).toContain('"provider":"grok","model":"grok-4.7","effort":"high"');
    const kimi = buildAgentCommand(launch('claude-code', 'kimi-k3'), env);
    expect(kimi).toContain('"provider":"moonshot","model":"kimi-k3"');
    expect(kimi.startsWith('claude')).toBe(false);

    expect(supportsPositionalPrompt(launch('codex', 'grok-4.7'), env)).toBe(true);
    expect(withAgentPrompt('run', { system: 'sys', task: 'do it' }, launch('codex', 'grok-4.7'), env)).toBe("run 'sys' 'do it'");
  });
});

describe('the session transcript', () => {
  it('is found for a Grok row filed under codex and reads back through the session reader', async () => {
    const { ApiSessionTranscript } = await import('../src/runtime/api-session-transcript.js');
    const { encodeClaudeProjectDir, readSessionTranscript } = await import('../src/transcript/read-transcript.js');
    const cwd = join(dir, 'work');
    const nativeSessionId = '11111111-2222-4333-8444-555555555555';
    const path = join(dir, 'api-sessions', 'projects', encodeClaudeProjectDir(cwd), `${nativeSessionId}.jsonl`);
    const t = new ApiSessionTranscript(path);
    t.user('Create hello.txt please');
    t.assistantText('Writing it now.');
    t.flush({ id: 'c1', name: 'write_file', input: { path: 'hello.txt' } });
    t.toolResult('c1', 'Wrote hello.txt.', false);
    t.assistantText('Done: hello.txt holds the greeting.');
    t.flush();
    const page = await readSessionTranscript({
      sessionId: 's1', agentTool: 'codex', nativeSessionId, cwd, home: dir, agentConfigDir: join(dir, 'api-sessions'),
    } as Parameters<typeof readSessionTranscript>[0]);
    expect(page.available).toBe(true);
    expect(page.entries.map(e => [e.source, e.text])).toEqual([
      ['user', 'Create hello.txt please'],
      ['assistant', 'Writing it now.'],
      ['assistant', 'Done: hello.txt holds the greeting.'],
    ]);
  });
});
