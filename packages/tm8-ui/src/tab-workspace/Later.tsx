/** WORK, loaded when it is the page: `views/ahead.ts` asks for it before anything is drawn when it is the first one. */
import { BootLoader } from '../kit';
import { part } from '../kit/part';

export const TabWorkspaceView = part('Work', () => import('./view/TabWorkspaceView').then((m) => m.TabWorkspaceView), <BootLoader label="loading Home" />);
