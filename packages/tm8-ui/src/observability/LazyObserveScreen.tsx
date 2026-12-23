/** THE DASHBOARD, LOADED WHEN IT IS OPENED. It is more code than most screens, and most visits never open it. */
import { Suspense, lazy, type ReactNode } from 'react';
import type { ObserveScreenProps, ObserveUnservedProps } from './ObserveScreen';
import './observe-nav.css';

const SplitScreen = lazy(async () => ({ default: (await import('./ObserveScreen')).ObserveScreen }));
const SplitUnserved = lazy(async () => ({ default: (await import('./ObserveScreen')).ObserveUnserved }));

const opening = (screen: ReactNode) => <Suspense fallback={<p className="ob-opening" role="status">Loading Observe…</p>}>{screen}</Suspense>;

export function LazyObserveScreen(props: ObserveScreenProps) {
  return opening(<SplitScreen {...props} />);
}
export function LazyObserveUnserved(props: ObserveUnservedProps) {
  return opening(<SplitUnserved {...props} />);
}
