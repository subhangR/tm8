import type { Scope } from "./contract.js";
import type { BrowserDriver, DisposableBrowser } from "./drivers/driver.js";
import { browseMode, LIMITS } from "./config.js";
import type { ScopeAuthority } from "./authority.js";
import { assertCurrent } from "./authority.js";
import { refuse } from "./errors.js";
/** Trusted executor service; never exposed directly to the model or live HTTP. */
export class BrowserSessions {
  #sessions = new Map<
    string,
    {
      browser: DisposableBrowser;
      scope: Scope;
      born: number;
      used: number;
    }
  >();
  #dirty = false;
  #opening = new Set<string>();
  #cancelled = new Set<string>();
  #closing = new Map<string, Promise<void>>();
  #timer: ReturnType<typeof setInterval> | undefined;
  constructor(
    private driver: BrowserDriver,
    private authority: ScopeAuthority,
    private revoke: (scope: Scope) => Promise<void>,
    private env: NodeJS.ProcessEnv = process.env,
    private now = Date.now,
  ) {}
  #key(s: Scope) {
    return s.ownerId + "|" + s.taskId + "|" + s.sessionId;
  }
  async open(scope: Scope, proxyServer: string): Promise<DisposableBrowser> {
    if (browseMode(this.env) === "off") refuse("disabled");
    if (this.#dirty) refuse("isolation_unavailable");
    assertCurrent(this.authority, scope);
    const key = this.#key(scope);
    const born = this.now();
    if (this.#sessions.has(key) || this.#opening.has(key))
      refuse("outside_task");
    this.#cancelled.delete(key);
    this.#opening.add(key);
    let browser: DisposableBrowser;
    try {
      browser = await this.driver.launch({ scope, proxyServer });
    } finally {
      this.#opening.delete(key);
    }
    try {
      assertCurrent(this.authority, scope);
      if (this.#cancelled.has(key) || this.now() - born >= LIMITS.sessionMs)
        refuse("revoked");
    } catch (e) {
      try {
        await this.revoke(scope);
      } finally {
        try {
          await browser.close();
        } catch {
          this.#dirty = true;
        }
      }
      throw e;
    }
    this.#sessions.set(key, {
      browser,
      scope: structuredClone(scope),
      born,
      used: this.now(),
    });
    this.#timer ??= setInterval(() => {
      void this.sweep().catch(() => {
        this.#dirty = true;
      });
    }, 1000);
    this.#timer.unref();
    return browser;
  }
  touch(scope: Scope): void {
    assertCurrent(this.authority, scope);
    const session = this.#sessions.get(this.#key(scope));
    if (!session) refuse("outside_task");
    if (
      this.now() - session.born >= LIMITS.sessionMs ||
      this.now() - session.used >= LIMITS.idleMs
    )
      refuse("revoked");
    session.used = this.now();
  }
  async close(scope: Scope): Promise<void> {
    const key = this.#key(scope);
    this.#cancelled.add(key);
    const prior = this.#closing.get(key);
    if (prior) return prior;
    const session = this.#sessions.get(key);
    if (!session) return;
    const closing = (async () => {
      try {
        try {
          await this.revoke(session.scope);
        } finally {
          await session.browser.close();
        }
        this.#sessions.delete(key);
      } catch {
        this.#dirty = true;
        refuse("isolation_unavailable");
      } finally {
        this.#closing.delete(key);
      }
      if (!this.#sessions.size && this.#timer) {
        clearInterval(this.#timer);
        this.#timer = undefined;
      }
    })();
    this.#closing.set(key, closing);
    return closing;
  }
  async sweep(): Promise<void> {
    for (const session of this.#sessions.values()) {
      let current = true;
      try {
        assertCurrent(this.authority, session.scope);
      } catch {
        current = false;
      }
      if (
        !current ||
        this.now() - session.born >= LIMITS.sessionMs ||
        this.now() - session.used >= LIMITS.idleMs
      )
        await this.close(session.scope);
    }
  }
  async closeAll(): Promise<void> {
    for (const key of this.#opening) this.#cancelled.add(key);
    for (const session of [...this.#sessions.values()])
      await this.close(session.scope);
  }
}
