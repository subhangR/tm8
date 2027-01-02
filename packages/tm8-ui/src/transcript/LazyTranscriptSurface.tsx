import { part } from '../kit/part';

/** The production route boundary; direct unit tests keep importing the module. */
export const LazyTranscriptSurface = part('The transcript', () => import('./TranscriptSurface').then((m) => m.TranscriptSurface), (
  <div className="tr-surface__state" role="status">
    Loading Transcript…
  </div>
));
