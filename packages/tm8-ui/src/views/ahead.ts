/** WHAT IS LOADED BEFORE IT IS ASKED FOR: the first page, beside what every page needs, and the rest once it is quiet. */
import { LazySymphonyScreen } from '../symphony';
import { TabWorkspaceView } from '../tab-workspace/Later';
import { readShellKind } from '../mobile/useShellKind';
import { EntityView, MobileShell } from './gate-parts';

/** The page of this address. It would be found out only after the first render, and asked for then. */
export function loadFirstPage(hash = window.location.hash): void {
  if (/^#\/s\/[^/]+\/symphony/.test(hash)) LazySymphonyScreen.ahead();
  else if (readShellKind() === 'mobile') MobileShell.ahead();
  else if (/^#\/s\/[^/]+\/k\//.test(hash)) EntityView.ahead();
  else TabWorkspaceView.ahead();
}

/** Long enough for the lists of the first page to be there. */
const QUIET_AFTER_MS = 4_000;

/** One after the other, while nobody is waiting for anything. Not where data costs money. */
export function loadTheRest(): void {
  const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (line?.saveData || /2g|3g/.test(line?.effectiveType ?? '')) return;
  const idle = (then: () => void) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(then, { timeout: 10_000 }) : setTimeout(then, 500));
  const all: (() => void | Promise<unknown>)[] = [
    () => LazySymphonyScreen.ahead(), () => TabWorkspaceView.ahead(), () => import('../terminal/LiveTerminal'), () => import('../panels/bodies/TaskDescription'),
    () => import('../new-session/LaunchComposerPopup'), () => import('../transcript/TranscriptSurface'), () => EntityView.ahead(),
  ];
  const next = () => { const one = all.shift(); if (one) idle(() => void Promise.resolve(one()).catch(() => undefined).then(next)); };
  setTimeout(next, QUIET_AFTER_MS);
}
