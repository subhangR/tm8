/** THE DASHBOARD, LOADED WHEN IT IS OPENED. It is more code than most screens, and most visits never open it. */
import { Suspense, type ReactNode } from 'react';
import type { ObserveScreenProps, ObserveUnservedProps } from './ObserveScreen';
import { whenOpened } from './when-opened';
import './observe-nav.css';

const SplitScreen = whenOpened('This page', async () => (await import('./ObserveScreen')).ObserveScreen);
const SplitUnserved = whenOpened('This page', async () => (await import('./ObserveScreen')).ObserveUnserved);

const opening = (screen: ReactNode) => <Suspense fallback={<p className="ob-opening" role="status">Loading Observe…</p>}>{screen}</Suspense>;

export function LazyObserveScreen(props: ObserveScreenProps) {
  return opening(<SplitScreen {...props} />);
}
export function LazyObserveUnserved(props: ObserveUnservedProps) {
  return opening(<SplitUnserved {...props} />);
}
