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
import { createElement, lazy, useEffect, useState, type ComponentType, type ReactNode } from 'react';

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
  const Later = meanwhile === THEIRS ? lazy(async () => ({ default: await get().catch(notLoaded) })) : null;
  /* Not with a `Suspense` of its own: React keeps what stands in for a part on the screen for 300 ms at least, and most
     parts are there in less. */
  function Wait(props: P) {
    const [Found, setFound] = useState<ComponentType<P> | null>(null);
    useEffect(() => {
      let closed = false;
      get().catch(notLoaded).then((found) => { if (!closed) setFound(() => found); });
      return () => { closed = true; };
    }, []);
    return Found ? <Found {...props} /> : <>{typeof meanwhile === 'function' ? meanwhile(props) : meanwhile as ReactNode}</>;
  }
  function Shown(props: P) {
    const [known] = useState(() => There);
    /* What began by waiting goes on in the same place, so that nothing in it starts anew when something above draws again. */
    if (known) return createElement(known, props);
    return Later ? <Later {...props} /> : <Wait {...props} />;
  }
  Shown.displayName = `Part(${what})`;
  alsoLoad(get);
  return Object.assign(Shown as ComponentType<P>, { ahead: () => void get().catch(() => undefined) });
}

/** For parts that fill their place. */
export const LOADING = <p role="status" className="pn-muted" style={{ padding: 16 }}>Loading.</p>;
