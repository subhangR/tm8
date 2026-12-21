// Antigravity (agy) transcripts — located in the session's OWN isolated home and
// read as Claude records. Fixture records copy the shape measured on a live
// agy 1.6.1 session on utho (2026-12-20), including its token split.

import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { antigravitySessionHome } from '../src/spawn/mcp-home.js';
import { knownAgentConfigDirs } from '../src/transcript/agent-config-dirs.js';
import { normalizeAntigravityLine } from '../src/transcript/antigravity-transcript.js';
import { readSessionTranscript } from '../src/transcript/read-transcript.js';
import { readSessionUsage } from '../src/transcript/session-usage.js';

const SESSION = '01a28fc2-381e-75db-b4fd-7412b8328e08';
const OTHER = '01a28fc2-36b3-78e4-adcb-24debbe9c85c';
const temps: string[] = [];

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function dataDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tm8-agy-transcript-'));
  temps.push(dir);
  return dir;
}

async function writeConversation(home: string, conversation: string, lines: unknown[], mtime?: Date): Promise<string> {
  const logs = join(home, '.gemini', 'antigravity-cli', 'brain', conversation, '.system_generated', 'logs');
  await mkdir(logs, { recursive: true });
  const path = join(logs, 'transcript.jsonl');
  await writeFile(path, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  if (mtime) await utimes(path, mtime, mtime);
  return path;
}

const STEPS = [
  {
    step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', status: 'DONE', created_at: '2026-12-19T19:23:40Z',
    content: '<USER_REQUEST>\nAtomise the Straight Lines chapter.\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-20T00:53:40+05:30.\n</ADDITIONAL_METADATA>',
  },
  {
    step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-19T19:23:52Z',
    model: 'gemini-4-carbon-medium', input_tokens: 17659, cache_read_tokens: 0, output_tokens: 1553,
    thinking: 'Plan the cut.', tool_calls: [{ name: 'update_steps', args: {} }, { name: 'run_command', args: { CommandLine: 'ls' } }],
  },
  {
    step_index: 2, source: 'MODEL', type: 'GENERIC', status: 'DONE', created_at: '2026-12-19T19:23:53Z',
    content: 'Created At: 2026-12-19T19:23:52Z\nCompleted At: 2026-12-19T19:23:53Z\nOK',
  },
  {
    step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', created_at: '2026-12-19T19:24:10Z',
    model: 'gemini-4-carbon-medium', input_tokens: 8800, cache_read_tokens: 12288, output_tokens: 489,
    content: 'Split the chapter into 14 atoms; posting them to the task now.',
  },
];

describe('Antigravity transcripts', () => {
  it('looks ONLY in the session\'s own agy home, never a member or node ~/.gemini', async () => {
    const data = await dataDir();
    await mkdir(join(data, 'credentials', 'id_alice'), { recursive: true });
    await expect(knownAgentConfigDirs({ agentTool: 'antigravity', dataDir: data, home: '/node-home', sessionId: SESSION }))
      .resolves.toEqual([antigravitySessionHome(data, SESSION)]);
    await expect(knownAgentConfigDirs({ agentTool: 'antigravity', dataDir: data, home: '/node-home', sessionId: '../x' }))
      .resolves.toEqual([]);
    await expect(knownAgentConfigDirs({ agentTool: 'antigravity', home: '/node-home' })).resolves.toEqual([]);
  });

  it('reads the prompt, the prose, the tool calls and the usage of an agy session', async () => {
    const data = await dataDir();
    const home = antigravitySessionHome(data, SESSION)!;
    // A neighbour's conversation must never be picked up.
    await writeConversation(antigravitySessionHome(data, OTHER)!, 'c-other', [{ ...STEPS[3], content: 'not mine' }]);
    await writeConversation(home, 'b0976a11', STEPS);

    const page = await readSessionTranscript({
      sessionId: SESSION, agentTool: 'antigravity', nativeSessionId: null, cwd: '/scratch', home: '/node-home',
      agentConfigDir: null,
      fallbackAgentConfigDirs: await knownAgentConfigDirs({ agentTool: 'antigravity', dataDir: data, sessionId: SESSION }),
      includeFileChanges: true,
      now: Date.parse('2026-12-19T19:30:00Z'),
    });

    expect(page.available).toBe(true);
    expect(page.agentTool).toBe('antigravity');
    expect(page.entries.map((e) => [e.source, e.text])).toEqual([
      ['user', 'Atomise the Straight Lines chapter.'],
      // A step with no prose shows agy's narration of it.
      ['assistant', 'Plan the cut.'],
      ['assistant', 'Split the chapter into 14 atoms; posting them to the task now.'],
    ]);
    expect(page.stats).toMatchObject({
      userMessages: 1, assistantMessages: 2, toolCalls: 2,
      inputTokens: 17659 + 8800, outputTokens: 1553 + 489, cacheReadTokens: 12288,
      models: ['gemini-4-carbon-medium'],
      tools: [{ name: 'run_command', count: 1 }, { name: 'update_steps', count: 1 }],
    });
    // input EXCLUDES the cached prefix, so the context is their sum.
    expect(page.context).toMatchObject({ usedTokens: 8800 + 12288, cacheReadTokens: 12288, model: 'gemini-4-carbon-medium' });
    expect(page.lastActivityAt).toBe('2026-12-19T19:24:10.000Z');
    // No Edit/Write records exist in this dialect: hollow, never "changed nothing".
    expect(page.fileChanges).toBeNull();
  });

  it('reads the newest conversation when one home holds several', async () => {
    const data = await dataDir();
    const home = antigravitySessionHome(data, SESSION)!;
    await writeConversation(home, 'older', [{ ...STEPS[3], content: 'first run' }], new Date('2026-12-19T10:00:00Z'));
    await writeConversation(home, 'newer', [{ ...STEPS[3], content: 'resumed run' }], new Date('2026-12-19T12:00:00Z'));
    const page = await readSessionTranscript({
      sessionId: SESSION, agentTool: 'antigravity', nativeSessionId: null, cwd: null, home: '/node-home',
      fallbackAgentConfigDirs: [home],
    });
    expect(page.entries.map((e) => e.text)).toEqual(['resumed run']);
  });

  it('is an explained empty before agy saves its first step', async () => {
    const data = await dataDir();
    const home = antigravitySessionHome(data, SESSION)!;
    const page = await readSessionTranscript({
      sessionId: SESSION, agentTool: 'antigravity', nativeSessionId: null, cwd: null, home: '/node-home',
      fallbackAgentConfigDirs: [home],
    });
    expect(page).toMatchObject({ available: false, unavailableReason: 'no_transcript_file', agentTool: 'antigravity' });
    expect(page.searchedPaths).toEqual([join(home, '.gemini', 'antigravity-cli', 'brain')]);
  });

  it('leaves exit-time usage unrecorded: usage_source has no agy dialect', async () => {
    const data = await dataDir();
    const home = antigravitySessionHome(data, SESSION)!;
    await writeConversation(home, 'b0976a11', STEPS);
    await expect(readSessionUsage({
      sessionId: SESSION, agentTool: 'antigravity', nativeSessionId: null, cwd: null, home: '/node-home',
      fallbackAgentConfigDirs: [home],
    })).resolves.toMatchObject({ available: false, reason: 'unsupported_agent_tool' });
  });

  it('passes Claude and Codex records through untouched', () => {
    const claude = { type: 'assistant', message: { content: [] } };
    const codex = { type: 'response_item', payload: { type: 'message' } };
    expect(normalizeAntigravityLine(claude)).toBe(claude);
    expect(normalizeAntigravityLine(codex)).toBe(codex);
  });
});

describe('the end-of-session scrub of an agy home', () => {
  it('removes the login copy and config but keeps the conversation the reader serves', async () => {
    const { scrubCodexMcpHome } = await import('../src/spawn/mcp-home.js');
    const data = await dataDir();
    const home = antigravitySessionHome(data, SESSION)!;
    const transcript = await writeConversation(home, 'b0976a11', STEPS);
    const cli = join(home, '.gemini', 'antigravity-cli');
    await writeFile(join(cli, 'antigravity-oauth-token-unified'), 'secret');
    await writeFile(join(cli, 'antigravity-oauth-token-unified-session'), '');
    await writeFile(join(cli, 'settings.json'), '{}');
    await mkdir(join(home, '.gemini', 'config'), { recursive: true });
    await writeFile(join(home, '.gemini', 'config', 'mcp_config.json'), '{"mcpServers":{}}');
    await writeFile(join(home, '.bash_history'), 'x');

    expect(await scrubCodexMcpHome(data, SESSION)).toBe(true);

    const { readdir: ls, readFile } = await import('node:fs/promises');
    expect(await ls(home)).toEqual(['.gemini']);
    expect(await ls(join(home, '.gemini'))).toEqual(['antigravity-cli']);
    expect(await ls(cli)).toEqual(['brain']);
    expect(await readFile(transcript, 'utf8')).toContain('Straight Lines');
    // Idempotent: nothing left to remove.
    expect(await scrubCodexMcpHome(data, SESSION)).toBe(false);

    const page = await readSessionTranscript({
      sessionId: SESSION, agentTool: 'antigravity', nativeSessionId: null, cwd: null, home: '/node-home',
      fallbackAgentConfigDirs: [home],
    });
    expect(page.available).toBe(true);
  });
});
