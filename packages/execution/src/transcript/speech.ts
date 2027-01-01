// @tm8/execution — what was SAID in one record of a transcript.
//
// One record in, its messages out, whichever tool wrote it. A record says by
// itself which dialect it is, so nothing here has to know the file around it.
//
// NOT SPEECH: tool calls and their results, thinking, the talk of sub-agents
// (Claude's sidechains), and what a harness wraps around a prompt.
import type { SessionTranscriptEntry } from '@tm8/contract';

type Line = Record<string, unknown>;

export const asRecord = (v: unknown): Line | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Line) : null;

export interface Speech {
  at: string | null;
  source: SessionTranscriptEntry['source'];
  text: string;
  /** What tells a message that is written down twice from one that was said twice, see `isRepeat`. */
  of: string | null;
}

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

/** A user turn containing any of these is tm8 machinery, not a human speaking. */
const NOISE_TAG_PATTERNS = [
  /<system-reminder>/,
  /<local-command>/,
  /<local-command-caveat>/,
];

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

export function getCodexMessage(line: unknown): { role: string; content: unknown } | null {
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

export function extractCodexMessageText(content: unknown): string {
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

export function extractCodexEventText(payload: unknown): string | null {
  const rec = asRecord(payload);
  if (!rec) return null;
  if (CODEX_EVENT_NOISE_TYPES.has(String(rec.type ?? ''))) return null;
  const message = rec.message;
  return typeof message === 'string' && message.trim() !== '' ? message.trim() : null;
}

export function parseTimestamp(line: unknown): number | null {
  const rec = asRecord(line);
  const raw = rec?.timestamp;
  if (typeof raw !== 'string') return null;
  const parsed = new Date(raw).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export const iso = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();

export function cleanText(text: string): string {
  return text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<local-command>[\s\S]*?<\/local-command>/g, '')
    .replace(/<local-command-caveat>[\s\S]*?<\/local-command-caveat>/g, '')
    .trim();
}

/** The opposite of `escapeXml` in @tm8/prompt. `&amp;` last, or `&amp;lt;` would come out as `<`. */
const unescape = (text: string): string => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

const oneLine = (text: string): string => text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/** Of what tm8 hands an agent, the blocks that hold what somebody wrote TO it. */
const WRITTEN_TO_THE_AGENT = new Set(['message-body', 'dispatch-note', 'form-response', 'form-notice']);
const DATA_BLOCK = /<untrusted_data\b([^>]*)>\n?([\s\S]*?)\n?<\/untrusted_data>/gi;

/** The title of the task a session starts with: a line of its own once, a field of the JSON it is given now. */
function taskTitle(block: string): string {
  for (const [, attrs, body] of block.matchAll(DATA_BLOCK)) {
    if (!/\btype="entity-context"/.test(attrs!)) continue;
    for (const text of [body!, unescape(body!)]) {
      try {
        const title = asRecord(JSON.parse(text))?.title;
        if (typeof title === 'string') return oneLine(title);
      } catch { /* escaped, or cut off */ }
    }
  }
  return oneLine(unescape(block.match(/Title:\s*([^\n<]*)/i)?.[1] ?? ''));
}

/**
 * Turn tm8's injected XML envelopes into prose.
 *
 * The first user turn of EVERY tm8 session is a `<tm8_task_prompt>` around the
 * whole context of the task. Shown raw it is thousands of characters of
 * machinery, so it is reduced to the one line a reader wants, the title.
 *
 * A MESSAGE that a person or another agent sends to the session comes in an
 * envelope too: a control block, and the words in an `untrusted_data` block.
 * The words are the message. They used to be cut out with the envelope, and
 * whoever wrote to a session saw an empty turn where their own words belong.
 *
 * Fails CLOSED on markup it only partly understands: a half-stripped envelope
 * is more confusing than an omitted entry.
 */
function humanizeUserPrompt(text: string): string | null {
  const title = taskTitle(text.match(/<tm8_task_prompt\b[^>]*>[\s\S]*?<\/tm8_task_prompt>/i)?.[0] ?? '');
  const written: string[] = [];
  let remaining = text
    // Claude Code puts this around what was pasted, and tm8 pastes.
    .replace(/<\/?pasted_content\b[^>]*>/gi, '')
    .replace(/<tm8_task_prompt\b[^>]*>[\s\S]*?<\/tm8_task_prompt>/gi, '')
    .replace(/<tm8_system_prompt\b[^>]*>[\s\S]*?<\/tm8_system_prompt>/gi, '')
    .replace(/<tm8_session_id>[^<]*<\/tm8_session_id>/gi, '')
    .replace(/<trusted_control\b[^>]*>[\s\S]*?<\/trusted_control>/gi, '')
    .replace(DATA_BLOCK, (_, attrs: string, body: string) => {
      if (WRITTEN_TO_THE_AGENT.has(/\btype="([^"]*)"/.exec(attrs)?.[1] ?? '')) written.push(unescape(body).trim());
      return '';
    })
    .trim();

  if (/<(?:tm8_|trusted_control\b|untrusted_data\b|environment_context\b)/i.test(remaining)) remaining = '';
  // What survives the strip with a tag still in it is an unclosed block.
  if (NOISE_TAG_PATTERNS.some((p) => p.test(remaining))) remaining = '';

  const readable = [title ? `Task: ${title}` : '', remaining, ...written].filter(Boolean).join('\n');
  return readable || null;
}

/** A command typed at the prompt (`/clear`, `/model x`), which Claude Code files in tags, as it was typed. What it printed is not speech. */
function asTyped(text: string): string {
  const [, name] = /^\s*<command-name>([^<]*)<\/command-name>/.exec(text) ?? [];
  if (name === undefined) return text.replace(/<local-command-(stdout|stderr)>[\s\S]*?<\/local-command-\1>/g, '');
  return `${name} ${/<command-args>([\s\S]*)<\/command-args>/.exec(text)?.[1] ?? ''}`.trim();
}

/** Text blocks only. A `tool_result` block is machine output, not speech. */
function claudeText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => asRecord(b))
    .filter((b): b is Line => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => String(b.text))
    .join(' ');
}

/** The messages of one record, in order. Most records have none. */
export function speechOf(line: unknown): Speech[] {
  const rec = asRecord(line);
  if (!rec) return [];
  const at = iso(parseTimestamp(rec));
  const byAgent = (raw: string, of: string | null): Speech[] => {
    const text = cleanText(raw);
    return text ? [{ at, source: 'assistant', text, of }] : [];
  };
  // Cleaned BEFORE it is judged: a harness appends `<system-reminder>` blocks
  // to the operator's own prompt, and testing for the tag first dropped real
  // prompts whole. However short it is, it was said: "ok" is an answer.
  const toAgent = (raw: string, of: string | null): Speech[] => {
    const text = humanizeUserPrompt(cleanText(raw))?.trim();
    return text ? [{ at, source: 'user', text, of }] : [];
  };

  if (isCodexLine(rec)) {
    if (rec.type === 'event_msg') return byAgent(extractCodexEventText(rec.payload) ?? '', 'event');
    const message = getCodexMessage(rec);
    if (!message) return [];
    const text = extractCodexMessageText(message.content);
    return message.role === 'assistant' ? byAgent(text, 'item') : message.role === 'user' ? toAgent(text, 'item') : [];
  }

  // Sub-agent traffic is a different conversation.
  if (rec.isSidechain === true) return [];
  const message = asRecord(rec.message) ?? rec;
  if (rec.type === 'assistant') {
    const id = typeof message.id === 'string' ? message.id : null;
    if (typeof message.content === 'string') return byAgent(message.content, id);
    if (!Array.isArray(message.content)) return [];
    return message.content.flatMap((block) => {
      const b = asRecord(block);
      return b?.type === 'text' && typeof b.text === 'string' ? byAgent(b.text, id) : [];
    });
  }
  // What the harness itself tells the agent in the name of the user: the end of
  // something in the background, the text of a skill, the summary after a
  // compaction. Nobody wrote it, and Claude Code does not show it either.
  const origin = asRecord(rec.origin)?.kind;
  if (origin === 'task-notification' || rec.isCompactSummary === true || (rec.isMeta === true && origin !== 'human')) return [];
  if (rec.type === 'user') return toAgent(asTyped(claudeText(message.content)), typeof rec.uuid === 'string' ? rec.uuid : null);
  // What somebody wrote while the agent was at work. Claude Code hands it over
  // in the middle of the turn and files it as an attachment, never as a `user`
  // record. The other commands in that queue are the harness's own.
  const attached = rec.type === 'attachment' ? asRecord(rec.attachment) : null;
  if (attached?.type === 'queued_command' && attached.commandMode === 'prompt') {
    return toAgent(claudeText(attached.prompt), typeof rec.uuid === 'string' ? rec.uuid : null);
  }
  return [];
}

/**
 * Whether `next` is `before` written down once more. Both tools do that: Claude
 * Code repeats a text of the SAME message across a streaming boundary, and
 * older Codex files hold each text as an event and as an item. The same words
 * in two messages were said twice, and are shown twice.
 */
export function isRepeat(before: Speech | undefined, next: Speech): boolean {
  if (!before || before.source !== next.source || before.text !== next.text) return false;
  // A person's words have nothing that repeats them, so without a name they are two messages.
  if (before.of === null && next.of === null) return next.source === 'assistant';
  const kinds = [before.of, next.of].sort().join();
  return kinds === 'event,item' || (before.of === next.of && kinds !== 'event,event' && kinds !== 'item,item');
}
