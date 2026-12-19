// @tm8/execution — Antigravity (agy) transcript support.
//
// WHERE IT IS. agy writes one conversation per run to
//   <HOME>/.gemini/antigravity-cli/brain/<conversationId>/.system_generated/logs/transcript.jsonl
// and a tm8 session runs agy with HOME set to its OWN isolated home
// (`isolateAntigravityMcpHome`, `<dataDir>/manifests/mcp-homes/<sessionId>/antigravity`).
// So ownership is proven by LOCATION: every conversation under that home was
// written by this session's child. Never look in the member's or node's real
// `~/.gemini` — that holds every other agy conversation on the machine.
// Measured on agy 1.6.1 / 1.5.30 (2026-12-20, this Mac and utho).
//
// WHAT IT LOOKS LIKE. One JSON object per step:
//   {step_index, source, type, status, created_at, content?, model?,
//    input_tokens?, cache_read_tokens?, output_tokens?, thinking?, tool_calls?,
//    truncated_fields?}
// with `type` USER_INPUT (a prompt), PLANNER_RESPONSE (one model request:
// prose in `content`, `tool_calls: [{name, args}]`, the request's usage) or
// GENERIC (a tool's output). `input_tokens` EXCLUDES `cache_read_tokens`:
// measured on a live session, step 1 sent 17659 uncached, step 4 sent
// 8800 + 12288 cached — the prefix grew, it did not shrink to 8800.
//
// HOW IT IS READ. Each record is rewritten 1:1 into the Claude line shape, so
// the page reader's extraction, stats, context and stuck heuristic apply as
// they are, with no third dialect threaded through them. 1:1 matters: the
// reader's byte cursor indexes records, so a record may not split or vanish.

import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

type Line = Record<string, unknown>;

/** `<home>/` + this = the directory holding one sub-directory per conversation. */
export const ANTIGRAVITY_BRAIN_DIR = join('.gemini', 'antigravity-cli', 'brain');
/** Inside a conversation directory: the (field-truncated) step log. */
export const ANTIGRAVITY_TRANSCRIPT_FILE = join('.system_generated', 'logs', 'transcript.jsonl');

const asRecord = (v: unknown): Line | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Line) : null;

/** An agy step record. Claude and Codex records never carry `step_index`. */
export function isAntigravityLine(line: unknown): boolean {
  const rec = asRecord(line);
  return rec !== null
    && typeof rec.step_index === 'number'
    && typeof rec.type === 'string'
    && rec.message === undefined
    && rec.payload === undefined;
}

/**
 * The human's words out of an agy USER_INPUT. agy wraps the prompt in
 * `<USER_REQUEST>` and appends its own `<ADDITIONAL_METADATA>` (local time)
 * and `<USER_SETTINGS_CHANGE>` (model picks) blocks, which nobody typed.
 */
function userRequestText(content: string): string {
  const inner = content.match(/<USER_REQUEST>\n?([\s\S]*?)\n?(?:<\/USER_REQUEST>|$)/)?.[1] ?? content;
  return inner
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?(?:<\/ADDITIONAL_METADATA>|$)/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?(?:<\/USER_SETTINGS_CHANGE>|$)/g, '')
    .trim();
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/**
 * Rewrite one agy step as the Claude record it is equivalent to. Anything that
 * is not an agy step passes through untouched, so callers may apply this to
 * every parsed line of any transcript.
 */
export function normalizeAntigravityLine(line: unknown): unknown {
  if (!isAntigravityLine(line)) return line;
  const rec = line as Line;
  const timestamp = typeof rec.created_at === 'string' ? rec.created_at : undefined;
  const content = typeof rec.content === 'string' ? rec.content : '';

  if (rec.type === 'USER_INPUT') {
    return { type: 'user', timestamp, message: { role: 'user', content: userRequestText(content) } };
  }

  if (rec.type === 'PLANNER_RESPONSE') {
    const blocks: Line[] = [];
    // agy's `thinking` is the one-line narration its own TUI shows for each
    // step ("Parent task description provides critical context. Retrieving…"),
    // not hidden reasoning. A Carbon run speaks prose in ~1 of 60 steps, so
    // without it the page shows nothing of what the agent is doing. It stands
    // in only when the step has no prose of its own.
    const thinking = typeof rec.thinking === 'string' ? rec.thinking.trim() : '';
    const said = content.trim() !== '' ? content : thinking;
    if (said !== '') blocks.push({ type: 'text', text: said });
    for (const call of Array.isArray(rec.tool_calls) ? rec.tool_calls : []) {
      const c = asRecord(call);
      if (!c) continue;
      blocks.push({ type: 'tool_use', name: typeof c.name === 'string' ? c.name : null, input: c.args ?? null });
    }
    const input = num(rec.input_tokens);
    const output = num(rec.output_tokens);
    const usage = input === undefined && output === undefined
      ? undefined
      : {
          input_tokens: input,
          output_tokens: output,
          // Absent from the record means none was served from cache.
          cache_read_input_tokens: num(rec.cache_read_tokens) ?? 0,
          // agy reports no cache writes; Gemini's implicit cache has none to bill.
          cache_creation_input_tokens: 0,
        };
    return {
      type: 'assistant',
      timestamp,
      message: {
        // One step is one model request; the id keeps usage summed once per step.
        id: `antigravity-step-${String(rec.step_index)}`,
        role: 'assistant',
        model: typeof rec.model === 'string' ? rec.model : undefined,
        content: blocks,
        usage,
      },
    };
  }

  // GENERIC and anything newer: machine output fed back to the model. Shaped
  // as a tool result, which every reader already treats as not-speech.
  return { type: 'user', timestamp, message: { role: 'user', content: [{ type: 'tool_result' }] } };
}

/**
 * The transcript a session's agy home holds: the most recently written
 * conversation, or null when agy never saved one. A resumed agy run can start
 * a new conversation in the same home, and the newest is the live one.
 */
export async function resolveAntigravityTranscript(home: string): Promise<string | null> {
  const brain = join(home, ANTIGRAVITY_BRAIN_DIR);
  let conversations: import('node:fs').Dirent[];
  try {
    conversations = await readdir(brain, { withFileTypes: true });
  } catch {
    return null;
  }
  let newest: { path: string; mtimeMs: number } | null = null;
  for (const entry of conversations) {
    if (!entry.isDirectory()) continue;
    const path = join(brain, entry.name, ANTIGRAVITY_TRANSCRIPT_FILE);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) continue;
    if (newest === null || info.mtimeMs > newest.mtimeMs) newest = { path, mtimeMs: info.mtimeMs };
  }
  return newest?.path ?? null;
}
