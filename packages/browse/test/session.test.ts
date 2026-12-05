import { describe, it, expect, vi } from "vitest";
import { BrowserSessions } from "../src/session.js";
import { browseMode, LIMITS } from "../src/config.js";
import {
  ContainerDriver,
  type ContainerIsolation,
} from "../src/drivers/container.js";
import type {
  DisposableBrowser,
  BrowserDriver,
} from "../src/drivers/driver.js";
import { scope } from "./helpers.js";
function fakeBrowser(): DisposableBrowser {
  return {
    context: {} as DisposableBrowser["context"],
    page: {} as DisposableBrowser["page"],
    profilePath: "/tmp/fixture-profile",
    close: vi.fn(async () => {}),
  };
}
describe("session boundary", () => {
  it("off/unset/unknown never calls driver", async () => {
    const launch = vi.fn(async () => fakeBrowser());
    for (const mode of [undefined, "off", "on", "container", "local"]) {
      const service = new BrowserSessions(
        { kind: "local-disposable", launch },
        { current: () => scope },
        async () => {},
        { TM8_BROWSE_MODE: mode },
      );
      await expect(
        service.open(scope, "http://fixture:test@127.0.0.1:1"),
      ).rejects.toThrow("disabled");
    }
    expect(launch).not.toHaveBeenCalled();
    expect(browseMode({})).toBe("off");
  });
  it("one disposable context per task/session; idle, hard lifetime and revocation clean up", async () => {
    for (const kind of ["idle", "hard", "revoked"]) {
      let now = 0;
      let current: typeof scope | null = scope;
      const browser = fakeBrowser();
      const revoke = vi.fn(async () => {});
      const service = new BrowserSessions(
        { kind: "local-disposable", launch: async () => browser },
        { current: () => current },
        revoke,
        { TM8_BROWSE_MODE: "fixture" },
        () => now,
      );
      await service.open(scope, "fixture");
      await expect(service.open(scope, "fixture")).rejects.toThrow(
        "outside_task",
      );
      if (kind === "hard") {
        for (let i = 1; i < 4; i++) {
          now = i * 4 * 60000;
          service.touch(scope);
        }
        now = LIMITS.sessionMs;
      } else if (kind === "idle") now = LIMITS.idleMs;
      else current = null;
      await service.sweep();
      expect(browser.close).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledTimes(1);
    }
  });
  it("cleanup failure blocks worker from new launches", async () => {
    const browser = fakeBrowser();
    vi.mocked(browser.close).mockRejectedValue(Error("fake"));
    const launch = vi.fn(async () => browser);
    const service = new BrowserSessions(
      { kind: "local-disposable", launch },
      { current: () => scope },
      async () => {},
      { TM8_BROWSE_MODE: "fixture" },
    );
    await service.open(scope, "fixture");
    await expect(service.close(scope)).rejects.toThrow("isolation_unavailable");
    await expect(
      service.open({ ...scope, sessionId: "new" }, "fixture"),
    ).rejects.toThrow();
    vi.mocked(browser.close).mockResolvedValue();
    await service.closeAll();
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
describe("container driver: mocked Docker only", () => {
  function setup() {
    const browser = fakeBrowser();
    const cli = { run: vi.fn(async () => "fake-container") };
    const isolation: ContainerIsolation = {
      image: "tm8/browser@sha256:" + "a".repeat(64),
      network: "tm8-browse-fixture",
      proxyAddress: "http://proxy:8080",
      seccompProfile: "/reviewed/seccomp.json",
      verify: vi.fn(async () => true),
      registerReaper: vi.fn(async () => {}),
      connect: vi.fn(async () => browser),
    };
    return {
      driver: new ContainerDriver(cli, isolation, () => 1000, "fixture"),
      cli,
      isolation,
      browser,
    };
  }
  it("enforces caps, no host mounts/ports/image pulls and tears down", async () => {
    const s = setup();
    const browser = await s.driver.launch({ scope, proxyServer: "ignored" });
    const args = s.cli.run.mock.calls[0]![0] as readonly string[];
    for (const flag of [
      "--pull=never",
      "--read-only",
      "--cap-drop=ALL",
      "--pids-limit",
      "--tmpfs",
      "--memory",
      "--cpus",
      "--shm-size",
    ])
      expect(args).toContain(flag);
    for (const forbidden of [
      "--privileged",
      "--network=host",
      "--pid=host",
      "--ipc=host",
      "--volume",
      "-v",
      "--publish",
      "-p",
      "--no-sandbox",
    ])
      expect(args).not.toContain(forbidden);
    expect(args).toContain("1000:1000");
    expect(args).toContain("no-new-privileges:true");
    expect(s.isolation.registerReaper).toHaveBeenCalled();
    await browser.close();
    await browser.close();
    expect(s.cli.run.mock.calls.filter(([a]) => a[0] === "rm")).toHaveLength(1);
  });
  it("refuses before Docker without reviewed isolation", async () => {
    const s = setup();
    s.isolation.verify = async () => false;
    await expect(s.driver.launch({ scope, proxyServer: "" })).rejects.toThrow(
      "isolation_unavailable",
    );
    expect(s.cli.run).not.toHaveBeenCalled();
  });
  it("failed worker connection removes container and never falls back", async () => {
    const s = setup();
    s.isolation.connect = async () => {
      throw Error("fake");
    };
    await expect(s.driver.launch({ scope, proxyServer: "" })).rejects.toThrow(
      "isolation_unavailable",
    );
    expect(s.cli.run.mock.calls.at(-1)![0][0]).toBe("rm");
  });
});
describe("session cancellation during startup", () => {
  it("prevents concurrent launch and destroys a browser cancelled while launching", async () => {
    let resolve!: (browser: DisposableBrowser) => void;
    const pending = new Promise<DisposableBrowser>((r) => {
      resolve = r;
    });
    const browser = fakeBrowser();
    const launch = vi.fn(() => pending);
    const revoke = vi.fn(async () => {});
    const service = new BrowserSessions(
      { kind: "local-disposable", launch },
      { current: () => scope },
      revoke,
      { TM8_BROWSE_MODE: "fixture" },
    );
    const opening = service.open(scope, "fixture");
    await expect(service.open(scope, "fixture")).rejects.toThrow(
      "outside_task",
    );
    await service.close(scope);
    resolve(browser);
    await expect(opening).rejects.toThrow("revoked");
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(launch).toHaveBeenCalledTimes(1);
  });
});
describe("startup counts toward hard lifetime", () => {
  it("destroys a late startup rather than extending the twenty-minute deadline", async () => {
    let now = 0;
    let resolve!: (browser: DisposableBrowser) => void;
    const browser = fakeBrowser();
    const pending = new Promise<DisposableBrowser>((r) => {
      resolve = r;
    });
    const service = new BrowserSessions(
      { kind: "local-disposable", launch: () => pending },
      { current: () => scope },
      async () => {},
      { TM8_BROWSE_MODE: "fixture" },
      () => now,
    );
    const opening = service.open(scope, "fixture");
    now = LIMITS.sessionMs;
    resolve(browser);
    await expect(opening).rejects.toThrow("revoked");
    expect(browser.close).toHaveBeenCalledTimes(1);
  });
});
