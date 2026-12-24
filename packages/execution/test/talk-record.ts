/**
 * THE RECORD OF ONE SESSION, written the way Claude Code 2.1.322 writes it: the same kinds of lines, the same keys in the
 * same order, the same frames round a message. What is said in it is made up. The shapes were read off a real record and
 * out of the program on 24 December 2026; no word of that record is here.
 *
 * Not a test. The tests of the extractor and of the recorder build their records with it, and append to them as an agent does.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** `null`: the agent of the session. Otherwise the id of a helper. */
export type Who = string | null;

let calls = 0;
/** An id as the tool makes them, different each time and the same in each run. */
const callId = (): string => `toolu_01Sample${String(++calls).padStart(17, '0')}`;
export const helperId = (n: number): string => `a${n.toString(16).padStart(16, '0')}`;

const COORDINATOR_FRAME = (text: string): string =>
  `The coordinator sent a message while you were working:\n${text}\n\nAddress this before completing your current task.`;
const PEER_FRAME = (from: string, text: string): string =>
  `Another Claude session sent a message:\n<agent-message from="${from}">\n${text}\n</agent-message>\n\nThat "other Claude session" is an agent working inside this same session.`;

export class TalkRecord {
  /** `<folder>/<native session id>.jsonl`, and beside it the folder of the same name with the helpers in it. */
  readonly path: string;
  readonly session: string;
  /** The moment the next line is written in. Every line is a second later than the one before. */
  now: number;
  model = 'claude-opus-5-6';
  private readonly metas = new Map<string, Record<string, unknown>>();

  constructor(folder: string, session: string = randomUUID(), at = '2026-12-22T10:00:00.000Z') {
    this.session = session;
    this.path = join(folder, `${session}.jsonl`);
    this.now = Date.parse(at);
    mkdirSync(dirname(this.path), { recursive: true });
    this.raw(null, { type: 'mode', mode: 'default', sessionId: session });
  }

  file(who: Who): string { return who === null ? this.path : join(this.path.slice(0, -'.jsonl'.length), 'subagents', `agent-${who}.jsonl`); }
  meta(who: string): string { return this.file(who).replace(/\.jsonl$/, '.meta.json'); }
  pass(seconds: number): this { this.now += seconds * 1000; return this; }
  private stamp(): string { this.now += 1000; return new Date(this.now).toISOString(); }

  /** A line as it is, for what no method below writes. */
  raw(who: Who, line: unknown): void { appendFileSync(this.file(who), `${typeof line === 'string' ? line : JSON.stringify(line)}\n`); }

  private head(who: Who, prompt = false): Record<string, unknown> {
    return { parentUuid: randomUUID(), isSidechain: who !== null, ...(prompt ? { promptId: randomUUID() } : {}), ...(who === null ? {} : { agentId: who }) };
  }
  private foot(): Record<string, unknown> {
    return { userType: 'external', entrypoint: 'cli', cwd: '/work/sample', sessionId: this.session, version: '2.1.322', gitBranch: 'main', slug: 'made-up-sample' };
  }

  /** One block of an answer. The tool writes it twice: once as a copy of the request, which is not to be counted. */
  answer(who: Who, block: Record<string, unknown>, stop: 'tool_use' | 'end_turn' = 'tool_use', effort = 'max'): string {
    const at = this.stamp();
    this.raw(who, { type: 'api-request-blob', sessionId: this.session, hash: 'f'.repeat(64), message: { role: 'assistant', content: [block] } });
    this.raw(who, {
      ...this.head(who),
      message: {
        model: this.model, id: `msg_01Sample${randomUUID().slice(0, 8)}`, type: 'message', role: 'assistant', content: [block], container: null, stop_reason: stop,
        stop_sequence: null, stop_details: null, usage: { input_tokens: 2, cache_creation_input_tokens: 90, cache_read_input_tokens: 4000, output_tokens: 40 },
      },
      ...(block.type === 'tool_use' ? { wireToolInputs: { [block.id as string]: block.input } } : {}),
      apiBlockIndex: 0, requestId: 'req_sample', requestedModel: this.model, type: 'assistant', uuid: randomUUID(), timestamp: at, effort, perTurnEffort: effort, ...this.foot(),
    });
    return at;
  }
  /** It ends its turn. */
  says(who: Who, text: string): string { return this.answer(who, { type: 'text', text }, 'end_turn'); }
  uses(who: Who, name: string, input: Record<string, unknown>): string {
    const id = callId();
    this.answer(who, { type: 'tool_use', id, name, input, caller: { type: 'direct' } });
    return id;
  }
  /** What a tool gave back. */
  result(who: Who, call: string, toolUseResult: unknown, content = 'done', error = false): void {
    this.raw(who, {
      ...this.head(who, true), type: 'user', message: { role: 'user', content: [{ tool_use_id: call, type: 'tool_result', content: [{ type: 'text', text: content }], ...(error ? { is_error: true } : {}) }] },
      uuid: randomUUID(), timestamp: this.stamp(), toolUseResult, sourceToolAssistantUUID: randomUUID(), ...this.foot(),
    });
  }
  /** A line of a person, of the harness, or of another agent. */
  user(who: Who, content: string, more: Record<string, unknown> = {}): void {
    this.raw(who, { ...this.head(who, true), type: 'user', message: { role: 'user', content }, uuid: randomUUID(), timestamp: this.stamp(), ...more, ...this.foot() });
  }

  /** Starts a helper in the background: the call, the first line of the helper's own record, its meta file, and the result that names it. */
  brief(who: Who, helper: string, name: string, prompt: string, more: Record<string, unknown> = {}): string {
    const call = this.uses(who, 'Agent', { description: name, subagent_type: 'general-purpose', prompt });
    this.begin(helper, call, name, prompt, more);
    this.result(who, call, {
      isAsync: true, status: 'async_launched', agentId: helper, description: name, resolvedModel: this.model, prompt, outputFile: '/tmp/sample.output', canReadOutputFile: true, canContinueAgent: true,
    });
    return call;
  }
  private begin(helper: string, call: string, name: string, prompt: string, more: Record<string, unknown>): void {
    mkdirSync(dirname(this.file(helper)), { recursive: true });
    // `pickedEffortModel` says the same for everybody. The model is in the helper's own answers.
    this.setMeta(helper, { agentType: 'general-purpose', isBuiltIn: true, description: name, toolUseId: call, spawnDepth: 1, effort: 'max', pickedEffortModel: 'claude-fable-5-2', ...more });
    this.user(helper, prompt);
  }
  setMeta(helper: string, more: Record<string, unknown>): void {
    this.metas.set(helper, { ...this.metas.get(helper), ...more });
    writeFileSync(this.meta(helper), JSON.stringify(this.metas.get(helper)));
  }

  /** Starts a helper and waits for it: its report is the result of the call. */
  briefAndWait(who: Who, helper: string, name: string, prompt: string, report: string): string {
    const call = this.uses(who, 'Agent', { description: name, subagent_type: 'Explore', prompt });
    this.begin(helper, call, name, prompt, { finished: true });
    this.says(helper, report);
    this.result(who, call, {
      status: 'completed', prompt, agentId: helper, agentType: 'Explore', harnessNoteCount: 0, harnessTailCount: 1,
      content: [{ type: 'text', text: report }, { type: 'text', text: 'agentId: for a follow-up, send it a message' }], resolvedModel: this.model,
      totalDurationMs: 4200, totalTokens: 900, totalToolUseCount: 3, usage: { input_tokens: 2, output_tokens: 40 },
    }, report);
    return call;
  }

  /**
   * A message. `lands`: how it stands in the record of the receiver, `false` when it never gets there. `name`: it is sent to a
   * name, and the tool answers with the id.
   */
  send(from: Who, to: Who, text: string, { summary = null as string | null, lands = 'attachment' as 'attachment' | 'user' | false, name = null as string | null } = {}): string {
    const call = this.uses(from, 'SendMessage', {
      to: name ?? to ?? 'main', ...(summary === null ? {} : { summary }), message: text, type: 'message', recipient: name ?? to ?? 'main', content: text.slice(0, 50),
    });
    this.result(from, call, to === null
      ? { success: true, message: "Message queued for the main conversation's next turn." }
      : { success: true, message: `Message queued for delivery to ${to} at its next tool round.`, pin: { id: to, name: name ?? to, ref: '3fa9c1' } });
    if (lands !== false) this.lands(from, to, text, lands);
    return call;
  }
  /** The receiver takes the message. */
  lands(from: Who, to: Who, text: string, how: 'attachment' | 'user' = 'attachment'): void {
    const origin = from === null ? { kind: 'coordinator' } : { kind: 'peer', from, senderTaskId: from, name: 'general-purpose', body: text };
    if (to === null) this.queue('enqueue', `<agent-message from="${from}">\n${text}\n</agent-message>`);
    if (how === 'user') {
      this.user(to, from === null ? COORDINATOR_FRAME(text) : PEER_FRAME(from, text), { isMeta: true, origin });
      return;
    }
    const at = this.stamp();
    this.raw(to, {
      ...this.head(to),
      attachment: {
        type: 'queued_command', prompt: from === null ? text : `<agent-message from="${from}">\n${text}\n</agent-message>`, source_uuid: randomUUID(),
        ...(to === null ? { commandMode: 'prompt' } : {}), origin, ...(to === null ? { timestamp: at } : {}), isMeta: true,
      },
      type: 'attachment', uuid: randomUUID(), timestamp: at, rendered: [{ content: from === null ? COORDINATOR_FRAME(text) : PEER_FRAME(from, text) }], renderedRole: 'system', ...this.foot(),
    });
  }
  /** A message to a name nobody has. */
  sendToNobody(from: Who, name: string, text: string): string {
    const call = this.uses(from, 'SendMessage', { to: name, message: text, type: 'message', recipient: name });
    this.result(from, call, { success: false, message: `No agent named '${name}' is reachable.\nCheck the spelling, or use the agent ID.`, display: 'not reachable' });
    return call;
  }

  /**
   * A helper has finished and its report comes back. Whoever it is for, it waits in the queue of the session, which stands in the
   * record of its agent. Then it lands in the record of the one who gets it: as a line of its own, or in the middle of a turn.
   */
  report(helper: string, to: Who, call: string, text: string | null, { taken = 'user' as 'user' | 'mid_turn', status = 'completed', before = '' } = {}): void {
    if (text !== null) this.says(helper, text);
    this.setMeta(helper, { finished: true });
    const note = this.note(helper, call, text, status);
    this.queue('enqueue', note);
    if (taken === 'mid_turn') this.queue('remove', note, { reason: 'absorbed_mid_turn' });
    this.landsNote(to, before + note, taken);
  }
  private queue(operation: 'enqueue' | 'remove', content: string, more: Record<string, unknown> = {}): void {
    this.raw(null, { type: 'queue-operation', operation, timestamp: this.stamp(), sessionId: this.session, content, ...more });
  }
  private landsNote(to: Who, note: string, taken: 'user' | 'mid_turn'): void {
    const origin = { kind: 'task-notification', producer: 'session-task' };
    if (taken === 'user') { this.user(to, note, { origin, promptSource: 'system' }); return; }
    const at = this.stamp();
    this.raw(to, {
      ...this.head(to),
      attachment: { type: 'queued_command', prompt: note, source_uuid: randomUUID(), delivery_id: randomUUID(), commandMode: 'task-notification', origin, runId: '0sample-run', timestamp: at },
      type: 'attachment', uuid: randomUUID(), timestamp: at, rendered: [{ content: note }], renderedRole: 'system', ...this.foot(),
    });
  }
  note(helper: string, call: string, text: string | null, status = 'completed'): string {
    return [
      '<task-notification>', `<task-id>${helper}</task-id>`, `<tool-use-id>${call}</tool-use-id>`, '<output-file>/tmp/sample.output</output-file>', `<status>${status}</status>`,
      '<summary>Agent "sample" finished</summary>', '<note>A task-notification fires each time this agent stops.</note>', ...(text === null ? [] : [`<result>${text}</result>`]),
      '<usage><subagent_tokens>900</subagent_tokens><tool_uses>3</tool_uses><duration_ms>4200</duration_ms></usage>', '</task-notification>',
    ].join('\n');
  }
  /** A command that ran in the background has ended. It is not an agent, and it said nothing. */
  commandEnded(to: Who): void {
    const note = '<task-notification>\n<task-id>b0sample1</task-id>\n<status>completed</status>\n<summary>Background command "tests" completed</summary>\n</task-notification>';
    this.queue('enqueue', note);
    this.landsNote(to, note, 'mid_turn');
  }
  /** The conversation is summed up, and what was said before stands in it again. */
  compacts(who: Who, summary: string): void { this.user(who, summary, { isVisibleInTranscriptOnly: true, isCompactSummary: true }); }
}
