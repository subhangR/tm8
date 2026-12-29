/**
 * THE TRANSCRIPT, READ ONCE FOR EVERY SURFACE THAT SHOWS IT.
 *
 * `execution.transcript` is now rendered in two places — the Debug surface's
 * "what this agent said" section and the session panel's Transcript surface —
 * and there is exactly ONE reader and ONE turn renderer behind both. The
 * alternative was tried elsewhere in this codebase and is what the
 * `graphSurfaceFor` comment is about: a second copy drifts, and the copy that
 * drifts is always the one nobody is looking at.
 *
 * WHAT THIS FILE DOES NOT DO: it does not interpret the transcript. The
 * `stuck` heuristic, the tail boundary and the token stats stay where they are
 * read, because they are claims about the DATA, and each surface is
 * responsible for which claims it is honest enough to make. Debug makes all of
 * them. The Transcript surface makes the ones a reader of prose needs.
 */
import type { SessionTranscriptPage } from '@tm8/contract';

/** Independent of the journal and the launch record: three reads, three fates. */
export type TranscriptState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; page: SessionTranscriptPage };

export interface UnavailableReason {
  cause: string;
  remedy: string;
}

/**
 * WHY THERE IS NOTHING TO SHOW.
 *
 * Every arm names a cause the reader can act on or stop worrying about. The
 * default arm is not a fallback for a bug — the contract permits a page with
 * `available:false` and no reason, and saying "the node reported no reason" is
 * the honest rendering of that, rather than inventing one.
 */
export function transcriptUnavailableReason(page: SessionTranscriptPage): UnavailableReason {
  switch (page.unavailableReason) {
    case 'no_native_session_id':
      return {
        cause: 'Its record cannot be found',
        remedy: 'It was started before tm8 wrote down which record belongs to which agent.',
      };
    case 'unsupported_agent_tool':
      return {
        cause: 'This agent keeps no record that tm8 can read',
        remedy: 'Only Claude Code and Codex write down what is said. The terminal has what it does now.',
      };
    case 'no_transcript_file':
      return {
        cause: 'It has no record',
        remedy: 'It has said nothing yet, or the record was deleted since.',
      };
    case 'unreadable':
      return {
        cause: 'Its record could not be opened',
        remedy: 'It is there, and the server could not read it.',
      };
    default:
      return {
        cause: 'It has no record',
        remedy: 'The server gave no reason.',
      };
  }
}

/**
 * WHO SAID IT — and, just as importantly, who this does NOT claim said it.
 *
 * `SessionTranscriptEntry.source` is a bare `'user' | 'assistant'` binary with
 * no author entity and no message id (contract.ts). Two different humans
 * injecting into the same session BOTH land as `'user'` and are
 * indistinguishable here, and what tm8 itself told the agent stands among them.
 * So the label says what it is, a message to the agent, and never who wrote it:
 * that is not known here and cannot be found out.
 */
export function transcriptRoleLabel(source: 'user' | 'assistant'): string {
  return source === 'assistant' ? 'Agent' : 'Message';
}
