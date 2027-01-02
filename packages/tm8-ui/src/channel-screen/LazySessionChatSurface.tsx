import { part } from '../kit/part';

/** The production route boundary; direct unit tests keep importing the module. */
export const LazySessionChatSurface = part('The chat', () => import('./SessionChatSurface').then((m) => m.SessionChatSurface), <div className="chs-host-loading" role="status">Loading Chat…</div>);
