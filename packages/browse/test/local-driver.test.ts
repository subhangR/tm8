import { describe, it, expect, vi, beforeEach } from "vitest";
import { access } from "node:fs/promises";
const mocks = vi.hoisted(() => ({ launch: vi.fn() }));
vi.mock("playwright-core", () => ({
  chromium: { launchPersistentContext: mocks.launch },
}));
import { LocalDisposableDriver } from "../src/drivers/local-disposable.js";
import { scope } from "./helpers.js";
const page = { on: vi.fn() };
function context() {
  return {
    pages: () => [page],
    on: vi.fn(),
    routeWebSocket: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  };
}
describe("local driver boundary without launching browser", () => {
  beforeEach(() => {
    mocks.launch.mockReset();
  });
  it("fresh profiles, hardened options, no inherited env and destroyed profiles", async () => {
    const c1 = context(),
      c2 = context();
    mocks.launch.mockResolvedValueOnce(c1).mockResolvedValueOnce(c2);
    const driver = new LocalDisposableDriver({
      mode: "fixture",
      env: {
        FAKE_SECRET_CANARY: "do-not-inherit",
        LD_LIBRARY_PATH: "/fake/libs",
      },
    });
    const a = await driver.launch({
      scope,
      proxyServer: "http://fixture:fake@127.0.0.1:12345",
    });
    const b = await driver.launch({
      scope,
      proxyServer: "http://fixture:fake@127.0.0.1:12345",
    });
    expect(a.profilePath).not.toBe(b.profilePath);
    const options = mocks.launch.mock.calls[0]![1];
    expect(options).toMatchObject({
      chromiumSandbox: true,
      acceptDownloads: false,
      serviceWorkers: "block",
      permissions: [],
      ignoreHTTPSErrors: false,
    });
    expect(options.env).not.toHaveProperty("FAKE_SECRET_CANARY");
    expect(options).not.toHaveProperty("recordVideo");
    expect(options.args.join(" ")).not.toContain("--no-sandbox");
    expect(options.args.join(" ")).not.toContain("remote-debugging-port");
    await a.close();
    await b.close();
    await expect(access(a.profilePath)).rejects.toThrow();
    await expect(access(b.profilePath)).rejects.toThrow();
    expect(c1.close).toHaveBeenCalledTimes(1);
  });
  it("sandbox failure removes profile and never retries with weaker flags", async () => {
    mocks.launch.mockRejectedValue(Error("sandbox failed FAKE_SECRET_CANARY"));
    const driver = new LocalDisposableDriver({ mode: "fixture" });
    await expect(
      driver.launch({
        scope,
        proxyServer: "http://fixture:fake@127.0.0.1:12345",
      }),
    ).rejects.toThrow("isolation_unavailable");
    expect(mocks.launch).toHaveBeenCalledTimes(1);
    await expect(access(mocks.launch.mock.calls[0]![0])).rejects.toThrow();
  });
  it("no launch without mandatory loopback fixture policy proxy", async () => {
    await expect(
      new LocalDisposableDriver({ mode: "fixture" }).launch({
        scope,
        proxyServer: "http://public.example:8080",
      }),
    ).rejects.toThrow("isolation_unavailable");
    expect(mocks.launch).not.toHaveBeenCalled();
  });
});

describe("driver flag", () => {
  it("off refuses before Playwright", async () => {
    mocks.launch.mockReset();
    await expect(
      new LocalDisposableDriver({ mode: "off" }).launch({
        scope,
        proxyServer: "http://fixture:fake@127.0.0.1:12345",
      }),
    ).rejects.toThrow("disabled");
    expect(mocks.launch).not.toHaveBeenCalled();
  });
});


describe("public read-only local driver", () => {
  beforeEach(() => mocks.launch.mockReset());
  it("requires both flags and keeps them out of Chromium environment", async () => {
    for (const runtimeEnv of [{}, { TM8_GENERAL_BROWSER: "1" }, { TM8_GENERAL_BROWSER_READONLY: "1" }]) {
      const driver = new LocalDisposableDriver({ mode: "public-readonly", runtimeEnv });
      await expect(driver.launch({ scope, proxyServer: "http://fixture:fake@127.0.0.1:12345" })).rejects.toThrow("disabled");
    }
    expect(mocks.launch).not.toHaveBeenCalled();
    const c = context(); mocks.launch.mockResolvedValue(c);
    const driver = new LocalDisposableDriver({ mode: "public-readonly", runtimeEnv: { TM8_GENERAL_BROWSER: "1", TM8_GENERAL_BROWSER_READONLY: "1", PRIVATE_CANARY: "private" } });
    const browser = await driver.launch({ scope, proxyServer: "http://fixture:fake@127.0.0.1:12345" });
    const options = mocks.launch.mock.calls[0]![1];
    expect(options).toMatchObject({ chromiumSandbox: true, javaScriptEnabled: false, acceptDownloads: false, serviceWorkers: "block", permissions: [], proxy: { server: "http://127.0.0.1:12345", username: "fixture", password: "fake", bypass: "<-loopback>" } });
    expect(options.env).not.toHaveProperty("TM8_GENERAL_BROWSER");
    expect(options.env).not.toHaveProperty("PRIVATE_CANARY");
    expect(options.args).not.toContain("--no-sandbox");
    await browser.close();
    await expect(access(browser.profilePath)).rejects.toThrow();
  });
  it("never starts public read-only Chromium without authenticated loopback proxy", async () => {
    for (const proxyServer of ["http://127.0.0.1:12345", "http://user:pass@proxy.example.com:12345", "https://user:pass@127.0.0.1:12345"]) {
      await expect(new LocalDisposableDriver({ mode: "public-readonly", runtimeEnv: { TM8_GENERAL_BROWSER: "1", TM8_GENERAL_BROWSER_READONLY: "1" } }).launch({ scope, proxyServer })).rejects.toThrow("isolation_unavailable");
    }
    expect(mocks.launch).not.toHaveBeenCalled();
  });
  it("rechecks mutable runtime flags before each launch", async () => {
    const runtimeEnv = { TM8_GENERAL_BROWSER: "1", TM8_GENERAL_BROWSER_READONLY: "1" };
    const driver = new LocalDisposableDriver({ mode: "public-readonly", runtimeEnv });
    runtimeEnv.TM8_GENERAL_BROWSER = "0";
    await expect(driver.launch({ scope, proxyServer: "http://fixture:fake@127.0.0.1:12345" })).rejects.toThrow("disabled");
    expect(mocks.launch).not.toHaveBeenCalled();
  });
});
