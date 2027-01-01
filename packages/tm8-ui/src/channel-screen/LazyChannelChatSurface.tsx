import { part } from '../kit/part';

/** Same split point as the session chat: the composer and feed are the heavy
    half of this package and a panel that never opens a channel never pays. */
export const LazyChannelChatSurface = part('The chat', () => import('./ChannelChatSurface').then((m) => m.ChannelChatSurface), <div className="chs-host-loading" role="status">Loading Chat…</div>);
