import type { BrowserContext, Page } from "playwright-core";
import type { Scope } from "../contract.js";
/** Executor-only port. Never serialize this port, a Page, or browser control to the planner. */
export interface DisposableBrowser {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly profilePath: string;
  close(): Promise<void>;
}
export interface BrowserLaunch {
  scope: Scope;
  /** Mandatory external, inspecting policy proxy. No direct-network fallback. */
  proxyServer: string;
}
export interface BrowserDriver {
  readonly kind: "local-disposable" | "container" | "remote-cdp";
  launch(options: BrowserLaunch): Promise<DisposableBrowser>;
}
