/** Trusted local transport for the shared guarded public read-only runtime. */
import { LocalDisposableDriver } from '@tm8/browse';
import { createReadonlyBrowserRuntime, type ReadonlyBrowserRuntimeOptions, type RemoteContext } from './remote-runtime.js';

export type LocalBrowserRuntimeOptions = Omit<ReadonlyBrowserRuntimeOptions, 'createContext'> & {
  /** Authenticated inspecting loopback proxy. Direct-network launches are refused. */
  proxyServer: string;
  executablePath?: string;
  scratchRoot?: string;
  /** Explicit browser library/font configuration only; runtime flags are not inherited. */
  browserEnv?: Record<string, string>;
};

export function createLocalBrowserRuntime(options: LocalBrowserRuntimeOptions) {
  const driver = new LocalDisposableDriver({
    mode: 'public-readonly',
    runtimeEnv: options.env,
    ...(options.executablePath ? { executablePath: options.executablePath } : {}),
    ...(options.scratchRoot ? { scratchRoot: options.scratchRoot } : {}),
    ...(options.browserEnv ? { env: options.browserEnv } : {}),
  });
  return createReadonlyBrowserRuntime({
    ...options,
    async createContext() {
      const browser = await driver.launch({
        scope: { ...options.binding, jobId: options.binding.sessionId, policyVersion: 1 },
        proxyServer: options.proxyServer,
      });
      // The shared runtime owns routes and all observations; the driver owns profile deletion.
      return { context: browser.context as unknown as RemoteContext, close: () => browser.close() };
    },
  });
}
