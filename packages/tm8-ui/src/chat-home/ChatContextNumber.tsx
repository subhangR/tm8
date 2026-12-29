/**
 * THE CONTEXT NUMBER for a chat — the session strip's chip, on the
 * conversation header.
 *
 * The reading is the chat's own (231): the runtime measures every main-thread
 * request, the server stores the latest on the chat and publishes it as a
 * `chat.context` frame. So there is no tail to poll — the header draws what
 * the entity read carried, replaced by each live frame.
 *
 * A reading from a runtime that is not running is LAST KNOWN, and says so:
 * the conversation it describes has not moved, but nothing is measuring it
 * any more, so it cannot be told apart from a stale one by looking.
 */
import type { SessionTranscriptContext } from '@tm8/contract';
import { useNow, useNowSeconds } from '../kit/time';
import { formatContext } from '../transcript/context-reading';
import { ContextChip, type Fit } from '../transcript/SessionContextNumber';

/** As on the strip: past a minute the age reads in minutes, and the per-second clock rests. */
const SECONDS_MATTER_MS = 60_000;

export interface ChatContextNumberProps {
  context: SessionTranscriptContext;
  /** Why the reading is no longer updating, or null while the runtime runs. */
  stale: string | null;
  /** `stack` in the Workspace action strip; the header's `medium` otherwise. */
  fit?: Fit;
}

export function ChatContextNumber({ context, stale, fit = 'medium' }: ChatContextNumberProps) {
  const coarse = useNow();
  const observed = Date.parse(context.observedAt ?? '');
  const young = stale === null && Number.isFinite(observed) && coarse - observed < SECONDS_MATTER_MS;
  const fine = useNowSeconds(young);
  const reading = formatContext(context, Math.max(coarse, fine), { stale });
  return (
    <span className="tch-context">
      <ContextChip reading={reading} fit={fit} testId={fit === 'stack' ? 'chat-context-strip' : 'chat-context'} />
    </span>
  );
}

/** Why the number stands still: the agent of this chat is not running now. */
export function staleReason(runtimeState: 'cold' | 'live' | 'stopped' | undefined): string | null {
  if (runtimeState === 'stopped') return 'the agent rests and goes on with the next message';
  if (runtimeState === 'cold') return 'the agent starts with the next message';
  return null;
}
