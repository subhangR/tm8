import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import { access } from "node:fs/promises";
import { LocalDisposableDriver } from "../src/drivers/local-disposable.js";
import {
  EgressPolicy,
  FixtureTransport,
  startFixtureProxy,
} from "../src/egress.js";
import { origin, scope } from "./helpers.js";
// Run explicitly under the host-wide heavy lock. No browser downloads, no external sites.
const browserDescribe =
  process.env.TM8_BROWSE_BROWSER_TEST === "1" ? describe : describe.skip;
browserDescribe("local disposable browser fixture", () => {
  it("fresh profiles, no storage reuse, blocked submit and downloads, teardown", async () => {
    let effects = 0;
    const fixture = createServer((req, res) => {
      if (req.url === "/commit") effects++;
      res.setHeader("content-type", "text/html");
      res.end(
        '<form method="post" action="/commit"><input name="fake"><button>Submit</button></form>',
      );
    });
    await new Promise<void>((r) => fixture.listen(0, "127.0.0.1", r));
    const a = fixture.address();
    if (!a || typeof a === "string") throw Error();
    const policy = new EgressPolicy(
      [
        {
          origin,
          path: "/",
          method: "GET",
          effect: "read",
          validateQuery: (q) => [...q].length === 0,
          validateBody: (b) => b === "",
        },
      ],
      true,
    );
    policy.addOrigin({
      origin,
      role: "navigation",
      purpose: "Fake fixture",
      approvedBy: "owner",
      approvalId: "fixture-a",
      addedAt: new Date().toISOString(),
    });
    const proxy = await startFixtureProxy(
      policy,
      new FixtureTransport(new Map([[origin, "http://127.0.0.1:" + a.port]])),
    );
    const driver = new LocalDisposableDriver({
      mode: "fixture",
      executablePath: process.env.TM8_BROWSE_EXECUTABLE,
      env: {
        LD_LIBRARY_PATH:
          "/home/tm8/prod-data/tools/browser/libs/usr/lib/x86_64-linux-gnu",
        LD_PRELOAD: "/home/tm8/prod-data/tools/browser/nopkey.so",
        FONTCONFIG_FILE: "/home/tm8/prod-data/tools/browser/fonts.conf",
      },
    });
    let first: Awaited<ReturnType<typeof driver.launch>> | undefined;
    let second: typeof first;
    try {
      first = await driver.launch({ scope, proxyServer: proxy.url });
      await first.page.goto(origin);
      await first.page.locator("input").fill("synthetic");
      expect(effects).toBe(0);
      await first.page.evaluate(() => localStorage.setItem("fake", "fixture"));
      await first.page.locator("button").click();
      expect(effects).toBe(0);
      const path = first.profilePath;
      await first.close();
      await expect(access(path)).rejects.toThrow();
      second = await driver.launch({
        scope: { ...scope, sessionId: "another" },
        proxyServer: proxy.url,
      });
      expect(second.profilePath).not.toBe(path);
      await second.page.goto(origin);
      expect(
        await second.page.evaluate(() => localStorage.getItem("fake")),
      ).toBeNull();
      expect(second.context.serviceWorkers()).toHaveLength(0);
    } finally {
      await first?.close();
      await second?.close();
      await proxy.close();
      fixture.closeAllConnections();
      await new Promise<void>((r) => fixture.close(() => r()));
    }
  }, 30000);
});
