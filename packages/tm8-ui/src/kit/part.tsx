/**
 * A PART OF THE APP THAT IS LOADED WHEN IT IS FIRST SHOWN, so that nobody waits for an editor, a terminal or a settings page
 * before the first list is there. The module that exports it does this in place of the real one, and whoever uses it
 * need not know:
 *
 *   export const LiveTerminal = part('The terminal', () => import('./LiveTerminal').then((m) => m.LiveTerminal));
 *
 * Once it is there it draws in the same frame as any other component: a second one is not "Loading" again, and `ahead`
 * loads it before it is asked for. When its file cannot be had, a line in its place says so and the rest of tm8 stays.
 * Retry loads the page anew, as a browser does not ask twice for a module it could not get.
 *
 * ONLY WHAT IS NOT NEEDED TO SEE A LIST. And its stylesheet stays with the module that exports it: loaded later, it would
 * stand behind sheets that are written to come after it.
 *
 * In tests every part is loaded before the first one runs (`test-setup.ts`), so a render there is as whole as it ever was.
 */
import { Suspense, lazy, type ComponentType, type ReactNode } from 'react';

/** What tests load first. On the global, so that the set-up finds it without taking this module into every suite. */
const all: Set<() => Promise<unknown>> = ((globalThis as { __tm8Parts?: Set<() => Promise<unknown>> }).__tm8Parts ??= new Set());
/** Something else that the app loads when it needs it, and that a test has from the start. */
export const alsoLoad = (load: () => Promise<unknown>): void => { all.add(load); };

/** For `meanwhile`: whoever shows the part has a `Suspense` around it, which says what stands there. */
export const THEIRS = Symbol('their own Suspense');

/** `meanwhile`: what stands there until then, with what it will be given if it can show some of that. Nothing for what opens over the page. */
export function part<P extends object>(what: string, load: () => Promise<ComponentType<P>>, meanwhile: ReactNode | ((props: P) => ReactNode) | typeof THEIRS = null): ComponentType<P> & { ahead(): void } {
  let There: ComponentType<P> | null = null;
  let asked: Promise<ComponentType<P>> | null = null;
  const get = () => (asked ??= load().then((found) => (There = found)));
  const notLoaded = (error: unknown): ComponentType<P> => {
    console.error(`[tm8-ui] ${what} could not be loaded`, error);
    return () => (
      <p role="alert" className="pn-muted">{`${what} could not be loaded. `}<button type="button" className="pn-btn" onClick={() => window.location.reload()}>Retry</button></p>
    );
  };
  const Later = lazy(async () => ({ default: await get().catch(notLoaded) }));
  function Shown(props: P) {
    if (There) return <There {...props} />;
    if (meanwhile === THEIRS) return <Later {...props} />;
    return <Suspense fallback={typeof meanwhile === 'function' ? meanwhile(props) : meanwhile}><Later {...props} /></Suspense>;
  }
  Shown.displayName = `Part(${what})`;
  alsoLoad(get);
  return Object.assign(Shown as ComponentType<P>, { ahead: () => void get().catch(() => undefined) });
}

/** For parts that fill their place. */
export const LOADING = <p role="status" className="pn-muted" style={{ padding: 16 }}>Loading.</p>;
