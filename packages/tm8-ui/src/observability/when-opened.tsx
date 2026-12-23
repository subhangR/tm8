/**
 * A PART OF OBSERVE THAT IS LOADED WHEN IT IS OPENED. When its file cannot be downloaded, a line in its place says so and
 * the rest of tm8 stays. Retry loads the page anew: a browser does not ask a second time for a module it could not get.
 */
import { lazy, type ComponentType } from 'react';
import { ErrorBody } from '../panels/detail/PanelStates';

export function whenOpened<P extends object>(what: string, load: () => Promise<ComponentType<P>>) {
  const notLoaded = (error: unknown): ComponentType<P> => {
    console.error(`[tm8-ui] ${what} could not be loaded`, error);
    return () => <ErrorBody errorText={`${what} could not be loaded.`} onRetry={() => window.location.reload()} />;
  };
  return lazy(async () => ({ default: await load().catch(notLoaded) }));
}
