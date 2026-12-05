import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import { browseRoute, isBrowsePath } from "../../server/src/browse/routes.js";
describe("browse HTTP boundary", () => {
  it.each([
    {},
    { TM8_BROWSE_MODE: "off" },
    { TM8_BROWSE_MODE: "on" },
    { TM8_BROWSE_MODE: "container" },
    { TM8_BROWSE_MODE: "fixture" },
  ])("refuses every route with env %j", async (env) => {
    const server = createServer((req, res) => browseRoute(req, res, env));
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const a = server.address();
      if (!a || typeof a === "string") throw Error();
      for (const path of [
        "/v2/browse",
        "/v2/browse/sessions",
        "/v2/browse/approve",
        "/v2/browse/cdp",
        "/v2/browse/takeover",
      ]) {
        const response = await fetch("http://127.0.0.1:" + a.port + path, {
          method: "POST",
          body: "{invalid",
        });
        expect(response.status).toBe(
          env.TM8_BROWSE_MODE === "fixture" ? 403 : 503,
        );
        expect((await response.json()).error.code).toBe(
          env.TM8_BROWSE_MODE === "fixture"
            ? "browse_auth_unavailable"
            : "browse_disabled",
        );
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  it("matches only its own prefix", () => {
    expect(isBrowsePath("/v2/browse/foo")).toBe(true);
    expect(isBrowsePath("/v2/browser")).toBe(false);
  });
});
