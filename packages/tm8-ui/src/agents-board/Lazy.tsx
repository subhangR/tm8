/** THE SCREENS OF THE BOARD, LOADED WHEN ONE IS OPENED. When a file cannot be downloaded, a line in its place says so. */
import { Suspense, type ReactNode } from 'react';
import { whenOpened } from '../observability/when-opened';
import type { PullRequestsScreenProps } from './PullRequestsScreen';
import type { PullRequestPageProps } from './PullRequestPage';

const Screen = whenOpened('This page', async () => (await import('./PullRequestsScreen')).PullRequestsScreen);
const Page = whenOpened('This pull request', async () => (await import('./PullRequestPage')).PullRequestPage);

const opening = (screen: ReactNode) => <Suspense fallback={<p role="status">Loading…</p>}>{screen}</Suspense>;

export const LazyPullRequestsScreen = (props: PullRequestsScreenProps) => opening(<Screen {...props} />);
export const LazyPullRequestPage = (props: PullRequestPageProps) => opening(<Page {...props} />);
