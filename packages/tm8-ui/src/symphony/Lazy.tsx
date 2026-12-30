import { Suspense } from 'react';
import { whenOpened } from '../observability/when-opened';
import type { SymphonyScreenProps } from './SymphonyScreen';

const Screen = whenOpened('This page', async () => (await import('./SymphonyScreen')).SymphonyScreen);
export const LazySymphonyScreen = (props: SymphonyScreenProps) => <Suspense fallback={<p role="status">Loading…</p>}><Screen {...props} /></Suspense>;
