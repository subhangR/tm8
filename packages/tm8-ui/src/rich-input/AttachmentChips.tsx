/**
 * STAGED ATTACHMENTS AS CHIPS — the chat placement's visible half (R4).
 *
 * A view for hosts without their own upload-list markup. Every state the
 * upload machine can hold is drawn with its own control, and none is silent:
 * uploading can be cancelled, failed says why and offers the retry, uploaded
 * is a quiet chip whose × removes it until the message is sent. The refusal line (a pasted file
 * the agent-readable filter declined) and the caret-mode error ride here too
 * so a surface that adopts the hook cannot accidentally swallow either.
 */
import { VectorIcon } from '../kit';
import type { RichInputAttachments } from './useRichInput';

const CROSS = ['M4.5 4.5l7 7', 'M11.5 4.5l-7 7'];

export function AttachmentChips({
  attachments,
  testId,
  list = true,
}: {
  attachments: RichInputAttachments | null;
  testId?: string;
  /**
   * `false` draws the refusal and error lines only: a host that lists the
   * staged files elsewhere (the phone's ＋ sheet) still owes the writer the
   * reason a paste was declined, where they are typing.
   */
  list?: boolean;
}) {
  if (!attachments) return null;
  const { refusal, error } = attachments;
  const staged = list ? attachments.staged : [];
  if (staged.length === 0 && !refusal && !error) return null;

  return (
    <div className="ri-attachments" data-testid={testId ?? 'ri-attachments'}>
      {refusal ? (
        <p className="ri-attachments__refusal" role="alert">
          <span>{refusal}</span>
          <button type="button" onClick={attachments.clearRefusal}>Close</button>
        </p>
      ) : null}
      {error ? (
        <p className="ri-attachments__refusal" role="alert">{error}</p>
      ) : null}
      {staged.length ? (
        <ul className="ri-attachments__list" aria-label="Attachments" aria-live="polite">
          {staged.map((item) => (
            <li key={item.id} className="ri-attachment" data-phase={item.phase} title={item.file.name}>
              <span className="ri-attachment__name">{item.file.name}</span>
              {item.phase === 'uploading' ? <span role="status" className="ri-attachment__state">Uploading</span> : null}
              {/* Ready is the chip's resting look; the word is for screen readers. */}
              {item.phase === 'uploaded' ? <span className="ri-attachment__sr">uploaded</span> : null}
              {item.phase === 'failed' ? (
                <span role="alert" className="ri-attachment__error">{item.reason}</span>
              ) : null}
              {item.phase === 'failed' ? (
                <button
                  type="button"
                  className="ri-attachment__retry"
                  onClick={() => attachments.retry(item.id)}
                  aria-label={`Try ${item.file.name} again`}
                >
                  Try again
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => attachments.remove(item.id)}
                aria-label={`Remove ${item.file.name}`}
                title={item.phase === 'uploading' ? 'Cancel upload' : 'Remove'}
              >
                <VectorIcon paths={CROSS} size={14} strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
