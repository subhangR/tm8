/**
 * DONE, AND THE WAY BACK: one for the app, wherever something was answered. It stands for the eight seconds in which the
 * server can take an answer back, says what stayed open when the person would not expect that, and says in the same place
 * when something failed. Nothing outside a provider, so a shell can mount it in any case.
 */
import { useAttentionOptional } from './attention-store';
import './attention-surfaces.css';

export function AttentionUndoToast() {
  const api = useAttentionOptional();
  if (!api || (!api.undo && !api.error)) return null;
  const { undo, error } = api;
  return (
    <div className="att-toast" role="status" aria-live="polite" data-testid="attention-toast">
      {undo ? (
        <>
          <span className="att-toast__text">Done.{undo.news ? ` ${undo.news}` : ''}</span>
          <button
            type="button"
            className="att-toast__act"
            onClick={() => void api.unresolve(undo.batchId)}
            data-testid="attention-toast-undo"
          >
            Undo
          </button>
        </>
      ) : (
        <span className="att-toast__text">{error}</span>
      )}
    </div>
  );
}
