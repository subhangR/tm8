import { Suspense } from 'react';
import { whenOpened } from '../observability/when-opened';
import type { DeskScreenProps } from './DeskScreen';

const Screen = whenOpened('This page', async () => (await import('./DeskScreen')).DeskScreen);
export const LazyDeskScreen = (props: DeskScreenProps) => <Suspense fallback={<p role="status">Loading…</p>}><Screen {...props} /></Suspense>;
