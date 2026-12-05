import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir, platform } from "node:os";
import { join } from "node:path";
import { chromium, type LaunchOptions } from "playwright-core";
import type {
  BrowserDriver,
  BrowserLaunch,
  DisposableBrowser,
} from "./driver.js";
import { LIMITS, browseMode, type BrowseMode } from "../config.js";
import { refuse } from "../errors.js";
/** Disposable sandboxed launcher. Public read-only use also requires the guarded runtime and inspecting proxy. */
export class LocalDisposableDriver implements BrowserDriver {
  readonly kind = "local-disposable" as const;
  #dirty = false;
  constructor(
    private options: {
      mode?: BrowseMode | "public-readonly";
      /** Trusted runtime flags, kept separate from the sanitized Chromium environment. */
      runtimeEnv?: NodeJS.ProcessEnv;
      executablePath?: string;
      env?: Record<string, string>;
      scratchRoot?: string;
    } = {},
  ) {}
  async launch({ proxyServer }: BrowserLaunch): Promise<DisposableBrowser> {
    const mode = this.options.mode ?? browseMode();
    const publicReadonly = mode === "public-readonly";
    if (mode !== "fixture" && !(publicReadonly
      && this.options.runtimeEnv?.TM8_GENERAL_BROWSER === "1"
      && this.options.runtimeEnv?.TM8_GENERAL_BROWSER_READONLY === "1")) refuse("disabled");
    if (this.#dirty) refuse("isolation_unavailable");
    const proxy = new URL(proxyServer);
    if (
      proxy.protocol !== "http:" ||
      proxy.hostname !== "127.0.0.1" ||
      !proxy.port ||
      !proxy.username ||
      !proxy.password
    )
      refuse("isolation_unavailable");
    const profilePath = await mkdtemp(
      join(
        this.options.scratchRoot ??
          (platform() === "linux" ? "/dev/shm" : tmpdir()),
        "tm8-browse-",
      ),
    );
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      ...this.options.env,
      HOME: profilePath,
    };
    // No inherited credentials; only explicitly provided browser library/font settings.
    for (const key of Object.keys(env))
      if (
        ![
          "PATH",
          "HOME",
          "LD_LIBRARY_PATH",
          "LD_PRELOAD",
          "FONTCONFIG_FILE",
        ].includes(key)
      )
        delete env[key];
    const options: LaunchOptions = {
      headless: true,
      chromiumSandbox: true,
      env,
      ...(this.options.executablePath
        ? { executablePath: this.options.executablePath }
        : {}),
      proxy: {
        server: proxy.origin,
        username: decodeURIComponent(proxy.username),
        password: decodeURIComponent(proxy.password),
        bypass: "<-loopback>",
      },
      args: [
        "--disable-quic",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--disable-extensions",
        "--disable-features=WebRtcAllowInputVolumeAdjustment",
        "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
      ],
    };
    let context: import("playwright-core").BrowserContext | undefined;
    try {
      context = await chromium.launchPersistentContext(profilePath, {
        ...options,
        acceptDownloads: false,
        serviceWorkers: "block",
        permissions: [],
        ignoreHTTPSErrors: false,
        viewport: { width: 1024, height: 768 },
        ...(publicReadonly ? { javaScriptEnabled: false } : {}),
      });
      const active = context;
      const teardown = async () => {
        try {
          await active.close();
          await rm(profilePath, { recursive: true, force: true });
        } catch {
          this.#dirty = true;
          refuse("isolation_unavailable");
        }
      };
      await context.routeWebSocket("**/*", (route) => route.close());
      const wire = (page: import("playwright-core").Page) => {
        page.on("download", (download) => {
          void download.cancel();
        });
        page.on("dialog", (dialog) => {
          void dialog.dismiss();
        });
        page.on("filechooser", () => {
          void active.close();
        });
      };
      context.on("page", (page) => {
        if (active.pages().length > LIMITS.maxPages) {
          void page.close();
          return;
        }
        wire(page);
      });
      for (const page of context.pages()) wire(page);
      const page = context.pages()[0] ?? (await context.newPage());
      let closed = false;
      return {
        context,
        page,
        profilePath,
        close: async () => {
          if (closed) return;
          await teardown();
          closed = true;
        },
      };
    } catch {
      try {
        await context?.close();
        await rm(profilePath, { recursive: true, force: true });
      } catch {
        this.#dirty = true;
      }
      refuse("isolation_unavailable");
    }
  }
}
