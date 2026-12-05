import { describe, it, expect } from "vitest";
import {
  EgressPolicy,
  FixtureTransport,
  PinnedHttpsTransport,
  isPublicAddress,
  startFixtureProxy,
  type OutboundRequest,
} from "../src/egress.js";
import { canonicalUrl, parseJson } from "../src/schema.js";
import { origin } from "./helpers.js";
import { createServer } from "node:http";
describe("egress enforcement", () => {
  it.each([
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.1.1",
    "192.168.1.1",
    "192.0.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::ffff:127.0.0.1",
    "::ffff:8.8.8.8",
    "64:ff9b::a00:1",
    "fc00::1",
    "fe80::1",
    "ff02::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
  ])("blocks non-global %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });
  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"])(
    "recognizes public %s without network",
    (ip) => expect(isPublicAddress(ip)).toBe(true),
  );
  it.each([
    "http://public.example",
    "https://127.0.0.1",
    "https://0x7f000001",
    "https://user:pass@public.example",
    "https://public.example:444/",
    "https://public.example./",
    "file:///tmp/x",
    "javascript:alert(1)",
    "https://public.example\\@evil.test",
    "https://metadata.google.internal",
    "https://xn--80ak6aa92e.test/",
    "https://xn--shop-9nd.test/",
    "https://asset.xn--shop-9nd.test/",
    "https://[::1]",
    "https://public.example/#secret",
  ])("refuses URL %s", (url) =>
    expect(() => canonicalUrl(url)).toThrow("unsafe_origin"),
  );
  it("fails mixed DNS answers before any socket and validates CNAME chain", async () => {
    for (const result of [
      { addresses: ["8.8.8.8", "127.0.0.1"], chain: [] },
      { addresses: ["8.8.8.8"], chain: ["metadata.internal"] },
    ]) {
      await expect(
        new PinnedHttpsTransport({ resolve: async () => result }).send({
          url: "https://public.example/",
          method: "GET",
          body: "",
          contentType: null,
        }),
      ).rejects.toThrow("private_network");
    }
  });
  const read: OutboundRequest = {
    url: origin + "/",
    method: "GET",
    body: "",
    contentType: null,
  };
  const commit: OutboundRequest = {
    url: origin + "/commit",
    method: "POST",
    body: '{"fake":true}',
    contentType: "application/json",
  };
  function policy() {
    const p = new EgressPolicy(
      [
        {
          origin,
          path: "/",
          method: "GET",
          effect: "read",
          validateQuery: (q) => [...q].length === 0,
          validateBody: (b) => b === "",
        },
        {
          origin,
          path: "/commit",
          method: "POST",
          effect: "commit",
          validateQuery: (q) => [...q].length === 0,
          validateBody: (b) => b === '{"fake":true}',
        },
      ],
      true,
    );
    p.addOrigin({
      origin,
      role: "navigation",
      purpose: "Fake",
      approvedBy: "owner",
      approvalId: "a",
      addedAt: new Date().toISOString(),
    });
    return p;
  }
  it("origin approval does not authorize effects, query leaks, changed bodies or other origins", () => {
    const p = policy();
    p.authorize(read);
    for (const req of [
      commit,
      { ...read, url: origin + "/?name=FakeCanary" },
      { ...read, url: "http://other.test/" },
      { ...read, url: origin + "/autosave" },
      { ...read, method: "POST" as const },
    ])
      expect(() => p.authorize(req)).toThrow();
    p.reserve(commit, "execution-1", Date.now() + 5000);
    expect(() => p.authorize({ ...commit, body: '{"fake":false}' })).toThrow();
    p.authorize(commit);
    expect(() => p.authorize(commit)).toThrow("approval_required");
  });
  it("revocation, expiry and redirect cap refuse", () => {
    let now = 1000;
    const p = new EgressPolicy(
      [
        {
          origin,
          path: "/commit",
          method: "POST",
          effect: "commit",
          validateQuery: () => true,
          validateBody: () => true,
        },
      ],
      true,
      () => now,
    );
    p.addOrigin({
      origin,
      role: "api",
      purpose: "fake",
      approvedBy: "o",
      approvalId: "a",
      addedAt: "x",
    });
    p.reserve(commit, "x", 2000);
    now = 2000;
    expect(() => p.authorize(commit)).toThrow("approval_required");
    for (let n = 0; n < 5; n++) p.redirect();
    expect(() => p.redirect()).toThrow("rate_limited");
    p.revoke();
    expect(() => p.authorize(commit)).toThrow("revoked");
  });
  it("fixture transport only registers explicit loopback listeners", () => {
    expect(
      () =>
        new FixtureTransport(new Map([[origin, "http://169.254.169.254/"]])),
    ).toThrow();
  });
  it("inspecting fixture proxy refuses unapproved requests and allows one exact request", async () => {
    let effects = 0;
    const fixture = createServer((req, res) => {
      if (req.url === "/commit") effects++;
      res.setHeader("content-type", "text/html");
      res.end("fake");
    });
    await new Promise<void>((r) => fixture.listen(0, "127.0.0.1", r));
    const a = fixture.address();
    if (!a || typeof a === "string") throw Error();
    const p = policy();
    const proxy = await startFixtureProxy(
      p,
      new FixtureTransport(new Map([[origin, "http://127.0.0.1:" + a.port]])),
    );
    try {
      const u = new URL(proxy.url);
      const send = async (r: OutboundRequest) =>
        new Promise<number>((resolve, reject) => {
          import("node:http").then(({ request }) => {
            const req = request(
              {
                host: u.hostname,
                port: u.port,
                path: r.url,
                method: r.method,
                headers: {
                  "proxy-authorization":
                    "Basic " +
                    Buffer.from(
                      decodeURIComponent(u.username) +
                        ":" +
                        decodeURIComponent(u.password),
                    ).toString("base64"),
                  ...(r.contentType ? { "content-type": r.contentType } : {}),
                },
              },
              (res) => {
                res.resume();
                res.on("end", () => resolve(res.statusCode!));
              },
            );
            req.on("error", reject);
            req.end(r.body);
          });
        });
      expect(await send(read)).toBe(200);
      expect(await send(commit)).toBe(403);
      expect(effects).toBe(0);
      p.reserve(commit, "once", Date.now() + 5000);
      expect(await send(commit)).toBe(200);
      expect(await send(commit)).toBe(403);
      expect(effects).toBe(1);
    } finally {
      await proxy.close();
      fixture.closeAllConnections();
      await new Promise<void>((r) => fixture.close(() => r()));
    }
  });
});
describe("strict JSON", () => {
  it.each([
    '{"x":1,"x":2}',
    '{"a":{"x":1,"x":2}}',
    '{"a":1,"\\u0061":2}',
    "[1,]",
    '{"n":1e999}',
    '{"x":1} trailing',
  ])("rejects ambiguous %s", (s) =>
    expect(() => parseJson(s)).toThrow("invalid_input"),
  );
  it("keeps valid nested strings and objects", () =>
    expect(parseJson('{"x":["fake",true,null,{"a":1}]}')).toEqual({
      x: ["fake", true, null, { a: 1 }],
    }));
});
