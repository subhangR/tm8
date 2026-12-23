import type { CraftHandle } from './useCraft';

/** What stands in a craft's place until it is read, when it cannot be, and when it was deleted. */
export function CraftNotReady({ state, onRetry, onHome }: { state: Exclude<CraftHandle['state'], 'ready'>; onRetry(): void; onHome(): void }) {
  if (state === 'loading') return <p className="crf-empty" role="status">Loading the craft…</p>;
  if (state === 'deleted') {
    return (
      <div className="crf-empty" data-testid="dsn-deleted">
        <p>This craft was deleted.</p>
        <button type="button" className="dsn-btn" onClick={onHome}>Back to Crafts</button>
      </div>
    );
  }
  return (
    <div className="crf-empty" data-testid="dsn-error">
      <p>This craft could not be read.</p>
      <button type="button" className="dsn-btn" onClick={onRetry}>Retry</button>
    </div>
  );
}
