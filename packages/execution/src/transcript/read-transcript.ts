// @tm8/execution — agent transcript reader.
//
// TRANSPLANTED from maestro's
// `maestro-server/src/application/services/LogDigestService.ts` (the text
// extractors, the codex/claude dialect sniffing, the noise filtering and the
// stuck heuristic), with its maestro couplings cut:
//   - no class, no path cache, no session store. tm8 already knows which file
//     to read: `work_sessions.native_session_id` + `workdir_path` (claude), or
//     `resolveCodexRollout`'s ownership-proving scan (codex).
//   - maestro's `sess_*` ids and `<maestro_*>` envelopes become tm8's uuids and
//     `<tm8_*>` / `<trusted_control>` / `<untrusted_data>` envelopes.
//   - the DTO is `@tm8/contract`'s `SessionTranscriptPage`, so `available` /
//     `unavailableReason` carry the same honesty contract as the journal.
//
// WHY THIS EXISTS AT ALL, given the PTY ring is right there: `OutputBuffer`
// holds ANSI frames, is capped at 1 MiB, and dies with the process. It answers
// "what is on the screen". A coordinator needs "what did this agent SAY", which
// only the agent's own transcript answers — and it writes that for free.
//
// Deviations from maestro, both deliberate:
//   - Claude SIDECHAIN turns (`isSidechain: true`, i.e. sub-agent traffic) are
//     excluded from `entries`. Maestro interleaves them; measured on a real tm8
//     session running two Explore sub-agents, that buries the main thread's
//     prose under the sub-agents'. They are still counted in `stats`.
//   - Truncation is a plain `maxChars` cut with a `truncated` flag, NOT
//     maestro's clip-to-first-sentence. A sentence-clipped string reads as
//     complete while silently missing the rest.

import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  SessionTranscriptContext,
  SessionTranscriptEntry,
  SessionTranscriptPage,
  SessionTranscriptStats,
  SessionTranscriptStuck,
} from '@tm8/contract';
import { resolveCodexRollout } from '../spawn/native-session.js';
import {
  ANTIGRAVITY_BRAIN_DIR,
  normalizeAntigravityLine,
  resolveAntigravityTranscript,
} from './antigravity-transcript.js';
import { openConversation, type ConversationFile } from './conversation-file.js';
import { collectFileChanges } from './file-changes.js';

/** Tail window, doubled up to MAX when a window parses to nothing — a single
 *  oversized tool-output line can be larger than the whole window. Maestro's
 *  100 KiB start proved too small once tool output grew; tm8 starts wider. */
const TAIL_BYTES = 256 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;

/**
 * How far ONE page-back request may walk before it answers with what it has.
 *
 * A window can be full of valid records and yield no PROSE at all — a stretch
 * of pure tool traffic parses perfectly and speaks not once — so a page-back
 * has to keep stepping backwards to fill its `last`. Unbounded, that walks a
 * 50 MB file inside a single request. Bounded, a reader who hits the budget
 * gets a page that is honestly empty and a `windowStart` that lets them ask
 * again, which is the same walk spread across requests.
 */
const PAGE_BACK_SCAN_BYTES = 4 * 1024 * 1024;

const DEFAULT_LAST = 20;
const DEFAULT_MAX_CHARS = 2_000;

const STUCK_TOOL_CALL_THRESHOLD = 5;
const STUCK_SILENCE_MS = 30_000;

/** A user turn containing any of these is tm8 machinery, not a human speaking. */
const NOISE_TAG_PATTERNS = [
  /<system-reminder>/,
  /<local-command>/,
  /<local-command-caveat>/,
];

/** Codex `event_msg` payload types that are bookkeeping, not speech. */
const CODEX_EVENT_NOISE_TYPES = new Set([
  'agent_reasoning',
  'token_count',
  'task_started',
  'task_complete',
  'turn_context',
  'user_message',
  'context_compacted',
  'thread_settings_applied',
  'patch_apply_end',
]);

const CODEX_MESSAGE_TEXT_TYPES = new Set(['output_text', 'input_text', 'text', 'summary_text']);

/** Codex records that are one tool invocation. Both spellings occur in a single
 *  rollout — measured: 71 `custom_tool_call` alongside 10 `function_call`. */
const CODEX_TOOL_CALL_TYPES = new Set(['function_call', 'custom_tool_call']);

type Line = Record<string, unknown>;

const asRecord = (v: unknown): Line | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Line) : null;

// ── dialect sniffing ────────────────────────────────────────────────────────

export function isCodexLine(line: unknown): boolean {
  const rec = asRecord(line);
  if (!rec) return false;
  const type = rec.type;
  if (
    type === 'response_item' ||
    type === 'session_meta' ||
    type === 'event_msg' ||
    type === 'turn_context' ||
    type === 'function_call' ||
    type === 'function_call_output'
  ) {
    return true;
  }
  return type === 'message' && (rec.role === 'assistant' || rec.role === 'user');
}

function isCodexLog(lines: unknown[]): boolean {
  return lines.some(isCodexLine);
}

function getCodexMessage(line: unknown): { role: string; content: unknown } | null {
  const rec = asRecord(line);
  if (!rec) return null;
  if (rec.type === 'response_item') {
    const payload = asRecord(rec.payload);
    if (payload?.type === 'message' && typeof payload.role === 'string') {
      return { role: payload.role, content: payload.content };
    }
    return null;
  }
  if (rec.type === 'message' && typeof rec.role === 'string') {
    return { role: rec.role, content: rec.content };
  }
  return null;
}

function extractCodexMessageText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => asRecord(b))
    .filter((b): b is Line => b !== null && CODEX_MESSAGE_TEXT_TYPES.has(String(b.type ?? '')))
    .map((b) => String(b.text ?? '').trim())
    .filter(Boolean)
    .join(' ')
    .trim();
}

function extractCodexEventText(payload: unknown): string | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  if (CODEX_EVENT_NOISE_TYPES.has(String(rec.type ?? ''))) return null;
  const message = rec.message;
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : null;
}

export function isCodexToolCall(line: unknown): boolean {
  const rec = asRecord(line);
  if (!rec) return false;
  if (CODEX_TOOL_CALL_TYPES.has(String(rec.type ?? ''))) return true;
  const payload = asRecord(rec.payload);
  return rec.type === 'response_item' && CODEX_TOOL_CALL_TYPES.has(String(payload?.type ?? ''));
}

export function codexToolName(line: unknown): string | null {
  const rec = asRecord(line);
  if (!rec) return null;
  const payload = asRecord(rec.payload) ?? rec;
  const name = payload.name;
  return typeof name === 'string' && name !== '' ? name : null;
}

// ── text hygiene ────────────────────────────────────────────────────────────

function parseTimestamp(line: unknown): number | null {
  const rec = asRecord(line);
  const raw = rec?.timestamp;
  if (typeof raw !== 'string') return null;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function cleanText(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command>[\s\S]*?<\/local-command>/g, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/g, '')
    .trim();
}

function decodeXmlText(value: string): string {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Turn tm8's injected XML envelopes into prose.
 *
 * The first user turn of EVERY tm8 session is a `<tm8_task_prompt>` wrapping a
 * `<trusted_control>` header and an escaped `<untrusted_data>` task body. Shown
 * raw it is thousands of characters of machinery that buries the one line a
 * reader wants — the task title. So the envelope is reduced to that line and
 * the rest of the turn is kept.
 *
 * Fails CLOSED on markup it only partly understands: a half-stripped envelope
 * is more confusing than an omitted entry.
 */
function humanizeUserPrompt(text: string): string | null {
  const taskBlock = text.match(/<tm8_task_prompt\b[^>]*>[\s\S]*?<\/tm8_task_prompt>/i)?.[0];
  let taskSummary = '';
  if (taskBlock) {
    const title = decodeXmlText(taskBlock.match(/Title:\s*([^\n<]*)/i)?.[1] ?? '');
    if (title) taskSummary = `Task: ${title}`;
  }

  let remaining = text
    .replace(/<tm8_task_prompt\b[^>]*>[\s\S]*?<\/tm8_task_prompt>/gi, '')
    .replace(/<tm8_system_prompt\b[^>]*>[\s\S]*?<\/tm8_system_prompt>/gi, '')
    .replace(/<trusted_control\b[^>]*>[\s\S]*?<\/trusted_control>/gi, '')
    .replace(/<untrusted_data\b[^>]*>[\s\S]*?<\/untrusted_data>/gi, '')
    .trim();

  if (/<(?:tm8_|trusted_control\b|untrusted_data\b|environment_context\b)/i.test(remaining)) {
    remaining = '';
  }

  const readable = [taskSummary, remaining].filter(Boolean).join('\n');
  return readable || null;
}

function truncate(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (maxChars <= 0 || text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

/**
 * An entry plus the index of the record that produced it.
 *
 * THIS INDEX IS WHAT MAKES THE CURSOR EXACT. The page returned to a caller is
 * the newest `last` entries of the window, which is usually FEWER than the
 * window parsed — and the entries dropped by that slice sit between the
 * window's first byte and the first byte the caller can see. Reporting the
 * window's own start as the cursor would make the next page begin below them,
 * so they could never be reached again: a gap, in the one feature whose whole
 * point is that there are none. Reporting the offset of the record behind the
 * first entry the caller KEPT closes it exactly.
 */
interface SourcedEntry {
  entry: SessionTranscriptEntry;
  /** Index into the window's `lines` / `offsets` arrays. */
  line: number;
}

/**
 * Drop an entry that merely repeats the one before it. Both CLIs re-emit the
 * same assistant text across a streaming boundary.
 *
 * PER WINDOW, NOT PER SESSION — say it here so nobody reads it as a property
 * of the accumulated walk. Each window is extracted on its own, so a duplicate
 * pair that straddles a window boundary survives as two entries and renders
 * twice. Cosmetic, and the alternative is worse: suppressing across the seam
 * would mean the page a caller gets back depends on which page they asked for
 * previously, which is exactly the statefulness a byte cursor exists to avoid.
 */
function pushEntry(entries: SourcedEntry[], entry: SessionTranscriptEntry, line: number): void {
  const prev = entries[entries.length - 1]?.entry;
  if (prev && prev.source === entry.source && prev.text === entry.text) return;
  entries.push({ entry, line });
}

const iso = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

// ── entry extraction ────────────────────────────────────────────────────────

function extractClaudeEntries(lines: unknown[], maxChars: number): SourcedEntry[] {
  const entries: SourcedEntry[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const rec = asRecord(line);
    if (!rec) continue;
    // Sub-agent traffic is a different conversation — see the header.
    if (rec.isSidechain === true) continue;
    const at = iso(parseTimestamp(rec));
    const message = asRecord(rec.message) ?? rec;

    if (rec.type === 'assistant') {
      const content = message.content;
      const texts: string[] = [];
      if (typeof content === 'string') {
        texts.push(content);
      } else if (Array.isArray(content)) {
        for (const block of content) {
          const b = asRecord(block);
          if (b?.type === 'text' && typeof b.text === 'string') texts.push(b.text);
        }
      }
      for (const raw of texts) {
        const cleaned = cleanText(raw);
        if (!cleaned) continue;
        const cut = truncate(cleaned, maxChars);
        pushEntry(entries, { at, source: 'assistant', text: cut.text, truncated: cut.truncated }, i);
      }
    } else if (rec.type === 'user') {
      const content = message.content;
      let text: string;
      if (typeof content === 'string') {
        text = content;
      } else if (Array.isArray(content)) {
        // Text blocks only. A `tool_result` block is machine output, not speech.
        text = content
          .map((b) => asRecord(b))
          .filter((b): b is Line => b?.type === 'text' && typeof b.text === 'string')
          .map((b) => String(b.text))
          .join(' ');
      } else {
        continue;
      }
      // Strip the machinery blocks BEFORE judging the turn. Claude Code appends
      // `<system-reminder>` blocks to the operator's own prompt, so testing for
      // the tag first dropped real prompts whole; a turn that was nothing BUT
      // machinery still cleans down to empty and is dropped below.
      const humanized = humanizeUserPrompt(cleanText(text));
      if (!humanized) continue;
      // What survives the strip with a tag still in it is an unclosed block.
      if (NOISE_TAG_PATTERNS.some((p) => p.test(humanized))) continue;
      const cleaned = cleanText(humanized);
      if (cleaned.length < 3) continue;
      const cut = truncate(cleaned, maxChars);
      pushEntry(entries, { at, source: 'user', text: cut.text, truncated: cut.truncated }, i);
    }
  }
  return entries;
}

function extractCodexEntries(lines: unknown[], maxChars: number): SourcedEntry[] {
  const entries: SourcedEntry[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const at = iso(parseTimestamp(line));
    const rec = asRecord(line);
    if (!rec) continue;

    if (rec.type === 'event_msg') {
      const eventText = extractCodexEventText(rec.payload);
      if (!eventText) continue;
      const cleaned = cleanText(eventText);
      if (!cleaned) continue;
      const cut = truncate(cleaned, maxChars);
      pushEntry(entries, { at, source: 'assistant', text: cut.text, truncated: cut.truncated }, i);
      continue;
    }

    const message = getCodexMessage(rec);
    if (!message) continue;
    const text = extractCodexMessageText(message.content);
    if (!text) continue;

    if (message.role === 'assistant') {
      const cleaned = cleanText(text);
      if (!cleaned) continue;
      const cut = truncate(cleaned, maxChars);
      pushEntry(entries, { at, source: 'assistant', text: cut.text, truncated: cut.truncated }, i);
    } else if (message.role === 'user') {
      // Cleaned first, as in the claude dialect: a reminder riding on a real
      // prompt must not take the prompt down with it.
      const humanized = humanizeUserPrompt(cleanText(text));
      if (!humanized || humanized.length < 3) continue;
      if (NOISE_TAG_PATTERNS.some((p) => p.test(humanized))) continue;
      const cut = truncate(cleanText(humanized), maxChars);
      if (!cut.text) continue;
      pushEntry(entries, { at, source: 'user', text: cut.text, truncated: cut.truncated }, i);
    }
  }
  return entries;
}

// ── stats ───────────────────────────────────────────────────────────────────

/**
 * `entries` is the FULL extraction for the window, before the caller's `last`
 * slice — it is what defines a "turn" here.
 *
 * `userMessages` and `assistantMessages` count SPEECH, not JSONL records, and
 * they mean the same thing in both dialects. A record count cannot be used: in
 * claude's dialect a tool RESULT arrives as a `type:'user'` record and a tool
 * CALL as a `type:'assistant'` record with no text block, so counting records
 * reported 32 user / 52 assistant on a real transcript whose window held 2
 * human turns and 12 prose replies — and those numbers render directly above
 * the entry list they claim to describe. Codex's own tool traffic is
 * `function_call` / `function_call_output`, which are not messages, so a record
 * count also made one field mean two different quantities across the two
 * dialects this reader exists to normalise.
 *
 * Deriving them from `entries` makes the invariant structural rather than
 * remembered: userMessages + assistantMessages === entries.length for the
 * window, always, in both dialects.
 */
function collectStats(
  lines: unknown[],
  entries: SessionTranscriptEntry[],
  codex: boolean,
  partial: boolean,
): SessionTranscriptStats {
  const tools = new Map<string, number>();
  const models: string[] = [];
  const userMessages = entries.filter((e) => e.source === 'user').length;
  const assistantMessages = entries.length - userMessages;
  let toolCalls = 0;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let cacheReadTokens: number | null = null;
  let cacheCreationTokens: number | null = null;

  const addTool = (name: string | null): void => {
    toolCalls += 1;
    if (name) tools.set(name, (tools.get(name) ?? 0) + 1);
  };
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const add = (acc: number | null, v: number | null): number | null =>
    v === null ? acc : (acc ?? 0) + v;
  // Claude usage is keyed by API MESSAGE, and summed once per message AFTER
  // the loop. The harness writes one record per content block, and every
  // record of a streamed message repeats the same cumulative `usage` —
  // measured on 311 files: 67,552 usage records for 32,396 distinct
  // message.ids, byte-identical usage on every duplicate. Summing per record
  // reported 2.09x the real numbers. Last record wins; a record with no id
  // (a synthetic turn) is its own message.
  const claudeUsage = new Map<string, Line>();

  for (const [index, line] of lines.entries()) {
    const rec = asRecord(line);
    if (!rec) continue;

    if (codex) {
      if (isCodexToolCall(rec)) addTool(codexToolName(rec));
      const payload = asRecord(rec.payload);
      // Codex reports usage as a RUNNING TOTAL per token_count event, so the
      // newest wins — summing them would multiply-count the whole conversation.
      if (rec.type === 'event_msg' && payload?.type === 'token_count') {
        const info = asRecord(payload.info);
        const total = asRecord(info?.total_token_usage) ?? info;
        inputTokens = num(total?.input_tokens) ?? inputTokens;
        outputTokens = num(total?.output_tokens) ?? outputTokens;
        cacheReadTokens = num(total?.cached_input_tokens) ?? cacheReadTokens;
      }
      const turn = asRecord(rec.payload);
      if (rec.type === 'turn_context' && typeof turn?.model === 'string') {
        if (!models.includes(turn.model)) models.push(turn.model);
      }
      continue;
    }

    // Claude
    const message = asRecord(rec.message);
    if (rec.type === 'assistant') {
      // `<synthetic>` is claude's marker for a locally-fabricated assistant turn
      // (interrupts, "no response requested"), not a model anyone chose.
      // Measured on a live transcript: it lands in `models` beside the real id
      // and reads to a coordinator as if the session had switched models.
      const model = message?.model;
      if (typeof model === 'string' && model !== '<synthetic>' && !models.includes(model)) {
        models.push(model);
      }
      const content = message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          const b = asRecord(block);
          if (b?.type === 'tool_use') addTool(typeof b.name === 'string' ? b.name : null);
        }
      }
      const usage = asRecord(message?.usage);
      if (usage) {
        const id = typeof message?.id === 'string' ? message.id : `record:${index}`;
        claudeUsage.set(id, usage);
      }
    }
  }

  // Claude reports usage per API message, so distinct messages sum.
  for (const usage of claudeUsage.values()) {
    inputTokens = add(inputTokens, num(usage.input_tokens));
    outputTokens = add(outputTokens, num(usage.output_tokens));
    cacheReadTokens = add(cacheReadTokens, num(usage.cache_read_input_tokens));
    cacheCreationTokens = add(cacheCreationTokens, num(usage.cache_creation_input_tokens));
  }

  return {
    partial,
    userMessages,
    assistantMessages,
    toolCalls,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    tools: [...tools.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    models,
  };
}

// ── latest-request context ──────────────────────────────────────────────────

/** The window a `…[1m]` launch model names. The only capacity tm8 states
 *  without the provider reporting it, because the model id itself says it. */
const ONE_M_CONTEXT_TOKENS = 1_000_000;
const ONE_M_SUFFIX = '[1m]';

/** A provider count: a finite, nonnegative integer, or unknown. */
const count = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;

const NO_CONTEXT: Omit<SessionTranscriptContext, 'source' | 'unavailableReason'> = {
  usedTokens: null,
  capacityTokens: null,
  cacheReadTokens: null,
  requestInputTokens: null,
  model: null,
  observedAt: null,
  capacitySource: null,
};

/**
 * Claude Code's confirmation of a `/model` switch — the record's whole content
 * begins with it. A cancelled picker says "Kept model" instead, and a user
 * merely quoting the phrase does not begin a message with the stdout tag.
 */
const MODEL_SWITCH_STDOUT = '<local-command-stdout>Set model to';

function isModelSwitch(rec: Record<string, unknown>): boolean {
  const message = asRecord(rec.message);
  const content = rec.content ?? message?.content;
  if (typeof content === 'string') return content.trimStart().startsWith(MODEL_SWITCH_STDOUT);
  if (!Array.isArray(content)) return false;
  return content.some((block) => {
    const text = asRecord(block)?.text;
    return typeof text === 'string' && text.trimStart().startsWith(MODEL_SWITCH_STDOUT);
  });
}

/**
 * THE SWITCH MUST OUTLIVE THE WINDOW. `collectContext` sees only the tail; a
 * `/model` record that has scrolled above it would otherwise stop counting,
 * and the `[1m]` launch would be trusted again for a session that is no
 * longer running it. So the bytes BEFORE the window are scanned for the same
 * record, as raw bytes (the JSON form of the content's opening), and the
 * answer is remembered per file: a later poll scans only what it has not.
 *
 * Every uncertainty lands on "switched": a prefix too large to scan, a read
 * that fails, or a user message that happens to open with the stdout tag.
 * That costs a percentage, never states a wrong one.
 */
const MODEL_SWITCH_BYTES = Buffer.from(`"content":"${MODEL_SWITCH_STDOUT}`, 'utf8');
/** Past this much history the scan is not attempted, and capacity reads unknown. */
export const MODEL_SWITCH_SCAN_MAX_BYTES = 256 * 1024 * 1024;
const MODEL_SWITCH_CHUNK = 1024 * 1024;
const MODEL_SWITCH_CACHE_MAX = 256;

interface SwitchScan {
  /** Bytes [0, scanned) are known to hold no switch record. */
  scanned: number;
  found: boolean;
}
const switchScans = new Map<string, SwitchScan>();

/** Whether bytes [0, end) of `path` hold a claude `/model` switch record. */
export async function modelSwitchedBefore(path: string, end: number): Promise<boolean> {
  if (end <= 0) return false;
  if (end > MODEL_SWITCH_SCAN_MAX_BYTES) return true;
  let scan = switchScans.get(path);
  // A shorter prefix than before means the file was replaced: start over.
  if (!scan || scan.scanned > end) scan = { scanned: 0, found: false };
  if (!scan.found && scan.scanned < end) {
    try {
      const handle = await open(path, 'r');
      try {
        // Re-read the marker's width behind the last stop, so a match split
        // across two polls' boundaries is still seen.
        let at = Math.max(0, scan.scanned - (MODEL_SWITCH_BYTES.length - 1));
        while (at < end && !scan.found) {
          const length = Math.min(MODEL_SWITCH_CHUNK + MODEL_SWITCH_BYTES.length - 1, end - at);
          const buffer = Buffer.alloc(length);
          const { bytesRead } = await handle.read(buffer, 0, length, at);
          if (bytesRead === 0) break;
          if (buffer.subarray(0, bytesRead).indexOf(MODEL_SWITCH_BYTES) !== -1) scan.found = true;
          at += Math.max(1, bytesRead - (MODEL_SWITCH_BYTES.length - 1));
        }
      } finally {
        await handle.close();
      }
      scan.scanned = end;
    } catch {
      return true;
    }
  }
  switchScans.delete(path);
  switchScans.set(path, scan);
  if (switchScans.size > MODEL_SWITCH_CACHE_MAX) {
    const oldest = switchScans.keys().next().value;
    if (oldest !== undefined) switchScans.delete(oldest);
  }
  return scan.found;
}

/**
 * The context reading of the NEWEST request in the window.
 *
 * NOT DERIVED FROM `collectStats`, and that is the point. Stats SUM claude's
 * usage across messages and take codex's RUNNING total; either one, labelled
 * as occupancy, reports a figure that grows without bound and never falls
 * after a compaction. This reads exactly one request's own numbers.
 *
 * A forward pass, so the latest event wins: a sample is REPLACED by a newer
 * one and INVALIDATED by a compaction or a model switch that
 * lands after it — the old number describes a context that no longer exists,
 * and showing it as current would be the one lie this reading must not tell.
 *
 * `runtimeModel` is the session row's launch model. It supplies a capacity
 * only for a claude `…[1m]` launch whose sample came from that same base
 * model; everything else stays unknown rather than guessed from a table.
 */
export function collectContext(
  lines: unknown[],
  codex: boolean,
  partialWindow: boolean,
  runtimeModel: string | null = null,
  /** A claude `/model` switch lies ABOVE the window (`modelSwitchedBefore`). */
  switchedBeforeWindow = false,
): SessionTranscriptContext {
  const source = codex ? 'codex_request_usage' as const : 'claude_request_usage' as const;
  let sample: SessionTranscriptContext | null = null;
  let invalidated = false;
  let codexModel: string | null = null;
  // The live sample's model, kept beside it so a turn_context can compare
  // without reading through `sample` (which narrowing pins to null here).
  let sampleModel: string | null = null;
  // False once a claude `/model` switch is seen: the launch model is history.
  let launchModelHolds = !switchedBeforeWindow;

  // Assigned inline rather than through helpers: a closure write hides the
  // assignment from control-flow narrowing, and `sample` reads as never-set.

  for (const line of lines) {
    const rec = asRecord(line);
    if (!rec) continue;
    const observedAt = iso(parseTimestamp(rec));

    if (codex) {
      const payload = asRecord(rec.payload);
      if (rec.type === 'compacted' || (rec.type === 'event_msg' && payload?.type === 'context_compacted')) {
        sample = null;
        sampleModel = null;
        invalidated = true;
        continue;
      }
      if (rec.type === 'turn_context' && typeof payload?.model === 'string') {
        if (sampleModel !== null && sampleModel !== payload.model) {
          sample = null;
          sampleModel = null;
          invalidated = true;
        }
        codexModel = payload.model;
        continue;
      }
      if (rec.type !== 'event_msg' || payload?.type !== 'token_count') continue;
      // A token_count carrying only rate limits has `info: null` — not a request.
      const info = asRecord(payload.info);
      const lastUsage = asRecord(info?.last_token_usage);
      if (!lastUsage) continue;
      // Codex's input_tokens INCLUDES cached_input_tokens, so the input is
      // both the occupancy and the cache ratio's denominator.
      const input = count(lastUsage.input_tokens);
      const cached = count(lastUsage.cached_input_tokens);
      const window = count(info?.model_context_window);
      const capacity = window !== null && window > 0 ? window : null;
      invalidated = false;
      sampleModel = codexModel;
      sample = {
        usedTokens: input,
        capacityTokens: capacity,
        cacheReadTokens: cached,
        requestInputTokens: input,
        model: codexModel,
        observedAt,
        source,
        capacitySource: capacity === null ? null : 'provider',
        unavailableReason: input === null ? 'incomplete_usage' : null,
      };
      continue;
    }

    // Claude. Sub-agent sidechains run in their own context.
    if (rec.isSidechain === true) continue;
    if (rec.type === 'system' && rec.subtype === 'compact_boundary') {
      sample = null;
      invalidated = true;
      continue;
    }
    // A `/model` switch. Claude Code records the SAME message.model for a
    // `[1m]` variant and its plain one, so the switch itself is the only
    // evidence: it retires the sample, and from here on the launch model no
    // longer describes the session, so it proves no capacity either.
    if ((rec.type === 'user' || rec.type === 'system') && isModelSwitch(rec)) {
      sample = null;
      invalidated = true;
      launchModelHolds = false;
      continue;
    }
    if (rec.type !== 'assistant') continue;
    const message = asRecord(rec.message);
    const model = message?.model;
    // `<synthetic>` is a locally fabricated turn with no request behind it.
    if (model === '<synthetic>') continue;
    const usage = asRecord(message?.usage);
    if (!usage) continue;
    // Every record of one streamed message repeats the same usage, so the
    // last record of the newest message is simply the newest sample — no
    // summing, so no double count to dedupe.
    const input = count(usage.input_tokens);
    const read = count(usage.cache_read_input_tokens);
    const created = count(usage.cache_creation_input_tokens);
    // An absent cache part is UNKNOWN, not zero: filling it with 0 would
    // understate the context by exactly the cached prefix, usually most of it.
    const used = input !== null && read !== null && created !== null ? input + read + created : null;
    const modelId = typeof model === 'string' ? model : null;
    const capacity =
      launchModelHolds &&
      runtimeModel !== null &&
      runtimeModel.endsWith(ONE_M_SUFFIX) &&
      modelId !== null &&
      runtimeModel.slice(0, -ONE_M_SUFFIX.length) === modelId
        ? ONE_M_CONTEXT_TOKENS
        : null;
    invalidated = false;
    sample = {
      usedTokens: used,
      capacityTokens: capacity,
      cacheReadTokens: read,
      requestInputTokens: used,
      model: modelId,
      observedAt,
      source,
      capacitySource: capacity === null ? null : 'runtime',
      unavailableReason: used === null ? 'incomplete_usage' : null,
    };
  }

  if (sample !== null) return sample;
  return {
    ...NO_CONTEXT,
    source,
    unavailableReason: invalidated
      ? 'awaiting_new_sample'
      : partialWindow
        ? 'sample_outside_window'
        : 'not_reported',
  };
}

// ── stuck heuristic ─────────────────────────────────────────────────────────

/**
 * Scan BACKWARDS counting tool calls until the last assistant prose.
 *
 * Silence is measured against `now`, not against the newest record, so a worker
 * that has stopped writing entirely is still detected — that is the case the
 * heuristic exists for, and comparing two record timestamps would score it zero.
 */
function detectStuck(lines: unknown[], codex: boolean, now: number): SessionTranscriptStuck | null {
  let toolCallsSinceText = 0;
  let lastTextAt = 0;

  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    const rec = asRecord(line);
    if (!rec) continue;

    if (codex) {
      if (rec.type === 'event_msg') {
        if (extractCodexEventText(rec.payload)) {
          lastTextAt = parseTimestamp(rec) ?? 0;
          break;
        }
        continue;
      }
      const message = getCodexMessage(rec);
      if (message?.role === 'assistant' && cleanText(extractCodexMessageText(message.content))) {
        lastTextAt = parseTimestamp(rec) ?? 0;
        break;
      }
      if (isCodexToolCall(rec)) toolCallsSinceText += 1;
      continue;
    }

    if (rec.type !== 'assistant' || rec.isSidechain === true) continue;
    const content = asRecord(rec.message)?.content ?? rec.content;
    if (!Array.isArray(content)) continue;
    const blocks = content.map((b) => asRecord(b));
    if (blocks.some((b) => b?.type === 'text' && String(b.text ?? '').trim() !== '')) {
      lastTextAt = parseTimestamp(rec) ?? 0;
      break;
    }
    if (blocks.some((b) => b?.type === 'tool_use')) toolCallsSinceText += 1;
  }

  if (toolCallsSinceText <= STUCK_TOOL_CALL_THRESHOLD) return null;

  // No prose anywhere in the window: silence is unmeasurable, so report 0 and
  // let the tool-call count speak rather than inventing a duration.
  const silentMs = lastTextAt > 0 ? now - lastTextAt : 0;
  if (lastTextAt > 0 && silentMs < STUCK_SILENCE_MS) return null;
  return { silentMs, toolCallsSinceText };
}

// ── file access ─────────────────────────────────────────────────────────────

interface TailResult {
  lines: unknown[];
  /** Byte offset of each record in `lines`, parallel by index. */
  offsets: number[];
  malformed: number;
  /**
   * Byte offset of the first COMPLETE record in this window, and the cursor a
   * caller passes back as `before` to read the window immediately older than
   * this one. 0 means the window reaches the first byte of the file.
   */
  windowStart: number;
  /** One past the last byte considered: the caller's `before`, or EOF. */
  windowEnd: number;
  /** The file's size at the moment it was read. */
  size: number;
}

/**
 * Parse ONE window of a JSONL file, widening it while it yields nothing.
 *
 * A transcript can reach tens of megabytes and a SINGLE tool-output line can be
 * larger than the starting window, so a fixed window can legitimately parse to
 * zero records on a healthy file. Doubling up to MAX_TAIL_BYTES is maestro's
 * fix for exactly that.
 *
 * `before` reads the window ENDING at that byte instead of at EOF — this is the
 * whole paging mechanism. It is a BYTE offset, not a line ordinal, and that is
 * a deliberate divergence from `readSessionJournal` next door, which paginates
 * on ordinal because `seq` is neither unique nor monotonic. The journal can
 * afford an ordinal because it reads the whole file; this reader exists
 * precisely to avoid reading the whole file, and an ordinal cursor would
 * reintroduce a full scan on every page. Do not "fix" this into consistency.
 *
 * WHY A BYTE OFFSET IS A STABLE CURSOR AT ALL: an agent transcript is
 * APPEND-ONLY. Bytes never move, so an offset recorded now still names the same
 * record an hour later, and reaching it costs one seek rather than a scan.
 *
 * THE NO-OVERLAP / NO-GAP PROPERTY, which the client's accumulation rests on:
 * a seeked read lands mid-record, so the bytes before the window's first
 * newline are the tail of a record whose head is outside the window and are
 * discarded. `windowStart` is the offset just past that newline — a record
 * boundary. Reading again with `before = windowStart` therefore ends exactly
 * where this window began: consecutive windows abut, with no record read twice
 * and none skipped.
 *
 * That boundary is found in the BUFFER rather than in the decoded string on
 * purpose. A seek can land inside a multi-byte character, and the U+FFFD the
 * decoder substitutes is a different length from the bytes it replaced, so
 * string arithmetic would drift the cursor off the boundary it is supposed to
 * be exact about.
 */
async function readTail(file: ConversationFile, before?: number): Promise<TailResult> {
  const { size } = file;
  const windowEnd = before === undefined ? size : Math.max(0, Math.min(before, size));
  let windowBytes = Math.min(TAIL_BYTES, windowEnd || TAIL_BYTES);

  for (;;) {
    const offset = Math.max(0, windowEnd - windowBytes);
    const buffer = await file.read(offset, windowEnd);
    const bytesRead = buffer.length;

    // Skip the partial record a seek lands in. `indexOf` bounded by bytesRead:
    // a window with no newline at all holds one record's middle and no
    // beginning, which the doubling below is what answers.
    let start = 0;
    if (offset > 0) {
      const nl = buffer.indexOf(0x0a);
      start = nl === -1 || nl + 1 > bytesRead ? bytesRead : nl + 1;
    }
    const windowStart = offset + start;

    const lines: unknown[] = [];
    const offsets: number[] = [];
    let malformed = 0;
    let at = windowStart;
    for (const line of buffer.toString('utf8', start, bytesRead).split('\n')) {
      const lineStart = at;
      // + 1 for the '\n' the split consumed. The decode begins at a record
      // boundary, so every character here round-trips and the width is exact.
      at += Buffer.byteLength(line, 'utf8') + 1;
      if (line.trim() === '') continue;
      try {
        // An agy step becomes its Claude equivalent here, 1:1 — see antigravity-transcript.ts.
        lines.push(normalizeAntigravityLine(JSON.parse(line)));
        offsets.push(lineStart);
      } catch {
        malformed += 1;
      }
    }

    const exhausted = windowBytes >= MAX_TAIL_BYTES || windowBytes >= windowEnd;
    if (lines.length > 0 || exhausted) {
      return { lines, offsets, malformed, windowStart, windowEnd, size };
    }
    windowBytes = Math.min(windowEnd, windowBytes * 2, MAX_TAIL_BYTES);
  }
}

/**
 * Claude's project-directory name: EVERY non-alphanumeric character of the
 * absolute cwd becomes `-`.
 *
 * Reverse-engineered, so it is stated with its evidence: measured 2026-08-07
 * against this machine's `~/.claude/projects`, it resolved 65 of 65 tm8 scratch
 * sessions that had a transcript (the 6 that missed were codex sessions with no
 * claude directory at all). If claude-code ever changes the rule this returns a
 * path that does not exist, which surfaces as `no_transcript_file` — an
 * explained empty, not a crash. Re-measure with the same method before trusting
 * a bug report that says transcripts vanished.
 */
export function encodeClaudeProjectDir(cwd: string): string {
  return cwd
    .replace(/\/+$/, '')
    .split('')
    .map((c) => (/[a-zA-Z0-9]/.test(c) ? c : '-'))
    .join('');
}

// ── locating the file ───────────────────────────────────────────────────────

/** The row facts that name a transcript. Shared by the page reader and the
 *  exit-time usage reader (session-usage.ts) so the two can never disagree
 *  about which file a session's numbers came from. */
export interface LocateTranscriptOptions {
  sessionId: string;
  /** `work_sessions.agent_tool`. Anything else is `unsupported_agent_tool`. */
  agentTool: string | null;
  /** `work_sessions.native_session_id`. Required for claude, unused for codex. */
  nativeSessionId: string | null;
  /** The session's resolved cwd — its project workdir or its scratch dir. */
  cwd: string | null;
  home: string;
  /** Exact provider config dir used by the child: CLAUDE_CONFIG_DIR/CODEX_HOME. */
  agentConfigDir?: string | null;
  /** Bounded historical candidates (known identity homes plus the node home). */
  fallbackAgentConfigDirs?: string[];
}

export type LocatedTranscript =
  | { found: true; path: string; agentTool: 'claude-code' | 'codex' | 'antigravity'; searchedPaths: string[] }
  | {
      found: false;
      reason: NonNullable<SessionTranscriptPage['unavailableReason']>;
      agentTool: SessionTranscriptPage['agentTool'];
      searchedPaths: string[];
    };

/**
 * Resolve the one file a session's transcript lives in, from its row facts.
 *
 * THE PATH NEVER COMES FROM THE REQUEST — see `readSessionTranscript`. For
 * claude the path is derived (config dir + encoded cwd + native id) and the
 * first candidate that exists wins, the first candidate standing in when none
 * does so the caller's ENOENT names a real place. For codex the file is found
 * by its ownership marker, because codex mints its own rollout id.
 */
export async function locateTranscript(opts: LocateTranscriptOptions): Promise<LocatedTranscript> {
  const providerDefault =
    opts.agentTool === 'claude-code' ? join(opts.home, '.claude') : join(opts.home, '.codex');
  const configDirs = [...new Set([
    ...(opts.agentConfigDir ? [opts.agentConfigDir] : []),
    ...(opts.fallbackAgentConfigDirs ?? []),
    providerDefault,
  ])];
  const searchedPaths: string[] = [];

  if (opts.agentTool === 'claude-code') {
    const agentTool = 'claude-code';
    if (!opts.nativeSessionId) return { found: false, reason: 'no_native_session_id', agentTool, searchedPaths };
    if (!opts.cwd) return { found: false, reason: 'no_transcript_file', agentTool, searchedPaths };
    const candidates = configDirs.map((dir) =>
      join(dir, 'projects', encodeClaudeProjectDir(opts.cwd!), `${opts.nativeSessionId}.jsonl`));
    searchedPaths.push(...candidates);
    let path = candidates[0]!;
    for (const candidate of candidates) {
      try {
        await stat(candidate);
        path = candidate;
        break;
      } catch { /* try the next bounded candidate */ }
    }
    return { found: true, path, agentTool, searchedPaths };
  }
  if (opts.agentTool === 'codex') {
    // A Grok session is filed under codex but runs on xAI's own API
    // (`runtime/api-session.ts`), which names its transcript by the row's
    // native id and writes it in the Claude line format. Codex itself never
    // writes there, so a codex row only takes this path when that file exists.
    if (opts.nativeSessionId && opts.cwd && opts.agentConfigDir) {
      const direct = join(opts.agentConfigDir, 'projects', encodeClaudeProjectDir(opts.cwd), `${opts.nativeSessionId}.jsonl`);
      try {
        await stat(direct);
        return { found: true, path: direct, agentTool: 'claude-code', searchedPaths: [direct] };
      } catch { /* not a direct-provider session: scan for the Codex rollout */ }
    }
    const agentTool = 'codex';
    // Codex mints its own rollout id, so the file is found by the ownership
    // marker rather than by name — the same scan resume already relies on.
    let rollout = null;
    for (const configDir of configDirs) {
      searchedPaths.push(join(configDir, 'sessions'));
      rollout = await resolveCodexRollout({
        home: opts.home,
        configDir,
        tm8SessionId: opts.sessionId,
        cwd: opts.cwd,
      });
      if (rollout) break;
    }
    if (!rollout) return { found: false, reason: 'no_transcript_file', agentTool, searchedPaths };
    return { found: true, path: rollout.path, agentTool, searchedPaths };
  }
  if (opts.agentTool === 'antigravity') {
    const agentTool = 'antigravity';
    // ONLY the session's own isolated home (`knownAgentConfigDirs`): the row's
    // config dir and the node's ~/.gemini hold other agy conversations.
    for (const home of opts.fallbackAgentConfigDirs ?? []) {
      searchedPaths.push(join(home, ANTIGRAVITY_BRAIN_DIR));
      const path = await resolveAntigravityTranscript(home);
      if (path) return { found: true, path, agentTool, searchedPaths };
    }
    return { found: false, reason: 'no_transcript_file', agentTool, searchedPaths };
  }
  return { found: false, reason: 'unsupported_agent_tool', agentTool: null, searchedPaths };
}

// ── entry point ─────────────────────────────────────────────────────────────

export interface ReadTranscriptOptions extends LocateTranscriptOptions {
  last?: number;
  /**
   * Read the window ENDING at this byte instead of at EOF — the page-back
   * cursor, taken from a previous page's `windowStart`.
   *
   * A request carrying this is asking about HISTORY, and two fields change
   * meaning because of it: the walk keeps stepping backwards until it has
   * `last` entries (a stretch of pure tool traffic parses fine and speaks
   * nothing), and `stuck` comes back null, because "no prose for 30 seconds"
   * is a claim about NOW and a historical window has no standing to make it.
   */
  before?: number;
  maxChars?: number;
  now?: number;
  /**
   * Also scan the WHOLE file for Edit/Write tool calls and attach
   * `fileChanges` (claude-code dialect only; codex attaches null). Off by
   * default: the full-file scan costs more than the tail window.
   */
  includeFileChanges?: boolean;
  /** `work_sessions.model` — the launch model, for `collectContext`'s capacity. */
  runtimeModel?: string | null;
}

/**
 * Read one session's agent transcript and fold it into a `SessionTranscriptPage`.
 *
 * THE PATH NEVER COMES FROM THE REQUEST — every input is a column of the
 * session's own row, which the caller has already authorized by reading the
 * entity. Nothing here re-derives authorization, and nothing here accepts a
 * caller-supplied path.
 *
 * Every failure is an explained empty rather than a throw: a session with no
 * readable transcript is a normal, common state (it predates native-id capture,
 * it ran a tool with no transcript, it died before its first turn), and this
 * surface must render that honestly rather than as a zero or a 500.
 */
export async function readSessionTranscript(
  opts: ReadTranscriptOptions,
): Promise<SessionTranscriptPage> {
  const last = opts.last ?? DEFAULT_LAST;
  const maxChars = opts.maxChars ?? DEFAULT_MAX_CHARS;
  const now = opts.now ?? Date.now();

  const unavailable = (
    reason: NonNullable<SessionTranscriptPage['unavailableReason']>,
    agentTool: SessionTranscriptPage['agentTool'] = null,
    searchedPaths: string[] = [],
  ): SessionTranscriptPage => ({
    sessionId: opts.sessionId,
    available: false,
    unavailableReason: reason,
    searchedPaths,
    agentTool,
    entries: [],
    stats: null,
    stuck: null,
    lastActivityAt: null,
    malformed: 0,
    // No file was read, so there is no byte to page back from and nothing
    // older to promise. Null and false are the honest pair; 0 would name a
    // cursor into a file that was never opened.
    windowStart: null,
    hasOlder: false,
  });

  const located = await locateTranscript(opts);
  if (!located.found) {
    return unavailable(located.reason, located.agentTool, located.searchedPaths);
  }
  const { path, agentTool, searchedPaths } = located;

  const pagingBack = opts.before !== undefined;
  let file: ConversationFile;
  let tail: TailResult;
  try {
    // The walk below never leaves these bytes, so a compressed conversation is decoded once for a page.
    file = await openConversation(path, { before: opts.before, reach: PAGE_BACK_SCAN_BYTES + MAX_TAIL_BYTES });
    tail = await readTail(file, opts.before);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    return unavailable(
      code === 'ENOENT' ? 'no_transcript_file' : 'unreadable', agentTool, searchedPaths,
    );
  }

  // Sniff the dialect from the CONTENT, never from the recorded agent_tool: a
  // resumed session can have been relaunched under a different tool, and the
  // file on disk is the authority on its own format.
  let codex = isCodexLog(tail.lines);
  let lines = tail.lines;
  let offsets = tail.offsets;
  let malformed = tail.malformed;
  let windowStart = tail.windowStart;

  if (pagingBack) {
    /*
     * THE BACKWARD WALK, and why one window is not enough.
     *
     * `readTail` widens a window that parses to zero RECORDS. It cannot widen
     * one that parses to plenty of records and zero PROSE — a stretch of pure
     * tool traffic is a perfectly healthy window with nothing to say. A reader
     * walking back through such a stretch one window at a time would click
     * "earlier turns" repeatedly and watch nothing appear, so the walk is done
     * here instead, bounded by PAGE_BACK_SCAN_BYTES.
     *
     * ONLY ON A PAGE-BACK. The plain tail read keeps its single window because
     * it is the one a live surface re-reads every five seconds; making that
     * poll willing to walk megabytes would pay this feature's cost on the path
     * that never asked for it.
     */
    let scanned = tail.windowEnd - windowStart;
    let entriesSoFar = (codex ? extractCodexEntries : extractClaudeEntries)(lines, maxChars).length;
    while (entriesSoFar < last && windowStart > 0 && scanned < PAGE_BACK_SCAN_BYTES) {
      const older = await readTail(file, windowStart);
      // No progress means the window held one record's middle and `readTail`
      // exhausted its doubling — walking again would spin on the same bytes.
      if (older.windowStart >= windowStart) break;
      scanned += windowStart - older.windowStart;
      lines = [...older.lines, ...lines];
      offsets = [...older.offsets, ...offsets];
      malformed += older.malformed;
      windowStart = older.windowStart;
      codex = isCodexLog(lines);
      entriesSoFar = (codex ? extractCodexEntries : extractClaudeEntries)(lines, maxChars).length;
    }
  }

  const all = codex
    ? extractCodexEntries(lines, maxChars)
    : extractClaudeEntries(lines, maxChars);

  /*
   * THE SLICE MAY NOT CUT A RECORD IN HALF.
   *
   * One record can produce SEVERAL entries — a claude assistant message whose
   * content is `[text, tool_use, text]` yields two, and both carry the same
   * line index. The cursor is a BYTE offset, and a byte offset cannot name a
   * position INSIDE a record: the next page begins at a record boundary or it
   * begins nowhere. So when `slice(-last)` lands between two entries of one
   * record, the entries below the cut sit above the next page's start with
   * nothing able to address them, and they are lost for good.
   *
   * Widening back to the record boundary is what makes the cursor expressible
   * at all. It costs a page at most a few entries longer than `last`, which is
   * the honest price for `last` bounding TURNS while the cursor is a position
   * in BYTES.
   */
  let kept = last > 0 ? all.slice(-last) : all;
  if (kept.length < all.length && kept[0] !== undefined) {
    const firstLine = kept[0].line;
    let from = all.length - kept.length;
    while (from > 0 && all[from - 1]?.line === firstLine) from -= 1;
    kept = all.slice(from);
  }

  // THE CURSOR THE CALLER GETS BACK is the offset of the record behind the
  // FIRST ENTRY THEY CAN SEE, not the window's own first byte — see
  // `SourcedEntry`. Because of the widening above, that record contributes no
  // entry the caller cannot already see, so `before = cursor` skips nothing.
  // When the slice dropped nothing (or there is nothing to slice) the two
  // coincide.
  const cursor = kept.length < all.length && kept[0] !== undefined
    ? offsets[kept[0].line] ?? windowStart
    : windowStart;

  const lastActivity = lines.reduce<number | null>((newest, line) => {
    const ts = parseTimestamp(line);
    return ts !== null && (newest === null || ts > newest) ? ts : newest;
  }, null);

  const partialWindow = windowStart > 0 || tail.windowEnd < tail.size;
  // Only a claude `[1m]` launch has a capacity a switch could invalidate.
  const switchedBeforeWindow =
    !pagingBack && !codex && agentTool !== 'antigravity' && (opts.runtimeModel ?? '').endsWith(ONE_M_SUFFIX)
      ? await modelSwitchedBefore(path, windowStart)
      : false;
  const page: SessionTranscriptPage = {
    sessionId: opts.sessionId,
    available: true,
    unavailableReason: null,
    searchedPaths: [],
    agentTool,
    entries: kept.map((e) => e.entry),
    // `partial` answers ONE question and it is not `hasOlder`'s: are these
    // COUNTS windowed? So it is measured against the bytes `collectStats`
    // actually read — `windowStart`, the raw window — and never against
    // `cursor`, which the entry slice moves. A small file read whole, sliced
    // to `last`, has complete counts and more turns above: `partial: false`
    // with `hasOlder: true`, and both are true statements. Deriving this from
    // `cursor` made it claim the counts were partial when they were not, and
    // the CLI prints a sentence over these numbers that would then be wrong.
    stats: collectStats(
      lines, all.map((e) => e.entry), codex, partialWindow,
    ),
    // A historical window is in no position to say whether an agent is stuck
    // NOW: it is describing bytes that were written minutes or hours ago, and
    // the heuristic measures silence against the clock. Null is the refusal.
    stuck: pagingBack ? null : detectStuck(lines, codex, now),
    lastActivityAt: iso(lastActivity),
    malformed,
    windowStart: cursor,
    hasOlder: cursor > 0,
    // "Current" context is a claim about NOW, like `stuck`: a historical
    // window refuses it rather than presenting an old request as the latest.
    context: pagingBack
      ? null
      : collectContext(lines, codex, partialWindow, opts.runtimeModel ?? null, switchedBeforeWindow),
  };
  // An agy page's context is computed over the Claude-shaped records, so its
  // `source` reads claude_request_usage (input + cache read + a cache write agy
  // reports as 0). `agentTool: 'antigravity'` is the provenance; a source of its
  // own would widen the chat path's stored enum (migration 231) for nothing.

  if (opts.includeFileChanges) {
    // Codex records patches in a different envelope; null is the honest
    // answer until that parser exists — never a half-parsed accounting.
    if (codex || agentTool === 'antigravity') {
      page.fileChanges = null;
    } else {
      try {
        page.fileChanges = await collectFileChanges(path);
      } catch {
        // The tail read above succeeded, so the file existed moments ago; a
        // racing cleanup loses the accounting, not the transcript page.
        page.fileChanges = null;
      }
    }
  }

  return page;
}
