import type { StateTone } from '../domain/words';
import './parts.css';

/**
 * STATE: how something stands, in a word. The word carries it; the dot only helps to find it, and is drawn where the
 * state is moving, asking or broken. `reason` is the sentence behind the word, for a pointer and for a screen reader.
 */
export function StateMark({ tone, reason, children }: { tone: StateTone; reason?: string | null | undefined; children: string }) {
  return (
    <span className="kit-state" data-tone={tone} title={reason ?? undefined}>
      {tone === 'quiet' ? null : <span className="kit-state__dot" aria-hidden="true" />}
      {children}
      {reason ? <span className="kit-hidden">. {reason}</span> : null}
    </span>
  );
}
