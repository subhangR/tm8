/**
 * The transcript a Grok or Kimi work session writes, in the Claude Code line
 * format, so the session view, `session_transcript` and `session_tail` read it
 * with the reader they already use (`transcript/read-transcript.ts`).
 *
 * Spawn chooses the path (`SpawnService`) and passes it in this variable; the
 * session reader finds it by the session's native id (`locateTranscript`).
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const API_SESSION_TRANSCRIPT_ENV = 'TM8_API_SESSION_TRANSCRIPT';

const TOOL_RESULT_CAP = 8_000;

export class ApiSessionTranscript {
  private text = '';
  private ready = false;

  constructor(private readonly path: string | undefined, private readonly sessionId: string | null = null) {}

  private write(type: 'user' | 'assistant', content: unknown): void {
    if (!this.path) return;
    try {
      if (!this.ready) { mkdirSync(dirname(this.path), { recursive: true }); this.ready = true; }
      appendFileSync(this.path, `${JSON.stringify({
        type, timestamp: new Date().toISOString(), ...(this.sessionId ? { sessionId: this.sessionId } : {}),
        message: { role: type, content },
      })}\n`);
    } catch {
      // A transcript that cannot be written costs the reader, never the session.
    }
  }

  user(text: string): void {
    this.flush();
    this.write('user', text);
  }

  assistantText(delta: string): void {
    this.text += delta;
  }

  /** Ends the assistant's current speech, optionally with the tool call it made. */
  flush(toolUse?: { id: string; name: string; input: unknown }): void {
    const content: unknown[] = [];
    if (this.text.trim()) content.push({ type: 'text', text: this.text });
    this.text = '';
    if (toolUse) content.push({ type: 'tool_use', id: toolUse.id, name: toolUse.name, input: toolUse.input ?? {} });
    if (content.length > 0) this.write('assistant', content);
  }

  toolResult(id: string, result: unknown, isError: boolean): void {
    const text = typeof result === 'string' ? result : JSON.stringify(result ?? '');
    this.write('user', [{
      type: 'tool_result', tool_use_id: id, is_error: isError,
      content: text.length > TOOL_RESULT_CAP ? `${text.slice(0, TOOL_RESULT_CAP)}…` : text,
    }]);
  }
}
