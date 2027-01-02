import { part } from '../kit/part';

export const LazyChannelScreen = part('The chat', () => import('./ChannelScreen').then((m) => m.ChannelScreen), <div className="chs-host-loading" role="status">Loading Chat…</div>);
