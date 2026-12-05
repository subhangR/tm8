import { BlockList, isIP } from "node:net";
import { Resolver } from "node:dns/promises";
import https from "node:https";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import tls from "node:tls";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { canonicalUrl } from "./schema.js";
import { digest } from "./canonical.js";
import type { ActionPayload } from "./contract.js";
import { LIMITS } from "./config.js";
import { refuse } from "./errors.js";
const denied = new BlockList();
for (const [ip, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  denied.addSubnet(ip, bits, "ipv4");
for (const [ip, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const)
  denied.addSubnet(ip, bits, "ipv6");
const public6 = new BlockList();
public6.addSubnet("2000::", 3, "ipv6");
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4
    ? !denied.check(address, "ipv4")
    : family === 6
      ? public6.check(address, "ipv6") && !denied.check(address, "ipv6")
      : false;
}
export interface Resolution {
  addresses: string[];
  chain: string[];
}
export interface ResolverPort {
  resolve(host: string): Promise<Resolution>;
}
export class PublicResolver implements ResolverPort {
  async resolve(host: string): Promise<Resolution> {
    const resolver = new Resolver({ timeout: 2000, tries: 1 });
    const chain: string[] = [];
    let name = host;
    for (let i = 0; i < 8; i++) {
      let aliases: string[];
      try {
        aliases = await resolver.resolveCname(name);
      } catch (e) {
        if (
          ["ENODATA", "ENOTFOUND"].includes(
            (e as NodeJS.ErrnoException).code ?? "",
          )
        )
          break;
        throw e;
      }
      if (!aliases.length) break;
      if (aliases.length !== 1 || chain.includes(aliases[0]!))
        refuse("private_network");
      name = aliases[0]!;
      chain.push(name);
      if (i === 7) refuse("private_network");
    }
    const answers = await Promise.allSettled([
      resolver.resolve4(name),
      resolver.resolve6(name),
    ]);
    const addresses: string[] = [];
    for (const answer of answers) {
      if (answer.status === "fulfilled") addresses.push(...answer.value);
      else if (
        !["ENODATA", "ENOTFOUND"].includes(
          (answer.reason as NodeJS.ErrnoException).code ?? "",
        )
      )
        refuse("private_network");
    }
    return { addresses, chain };
  }
}
export interface OutboundRequest {
  url: string;
  method: "GET" | "POST";
  body: string;
  contentType: string | null;
}
export interface OutboundResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}
export interface Transport {
  send(
    request: OutboundRequest,
    revalidate?: () => void,
  ): Promise<OutboundResponse>;
}
export interface RequestRule {
  origin: string;
  path: string;
  method: "GET" | "POST";
  effect: "read" | "commit";
  validateQuery: (query: URLSearchParams) => boolean;
  validateBody: (body: string) => boolean;
}
export interface OriginEntry {
  origin: string;
  role: "navigation" | "asset" | "api";
  purpose: string;
  approvedBy: string;
  approvalId: string;
  addedAt: string;
}
export class EgressPolicy {
  #origins = new Map<string, OriginEntry>();
  #permits = new Map<
    string,
    {
      digest: string;
      expiresAt: number;
    }
  >();
  #redirects = 0;
  #epoch = 0;
  #seenExecutions = new Set<string>();
  #revoked = false;
  constructor(
    private rules: readonly RequestRule[],
    private fixture = false,
    private now = Date.now,
    private current: () => boolean = () => fixture,
  ) {}
  allowed(origin: string): boolean {
    return !this.#revoked && this.#origins.has(origin);
  }
  addOrigin(entry: OriginEntry): void {
    if (this.#revoked) refuse("revoked");
    if (canonicalUrl(entry.origin, this.fixture).origin !== entry.origin)
      refuse("unsafe_origin");
    if (
      this.#origins.size >= LIMITS.maxOrigins &&
      !this.#origins.has(entry.origin)
    )
      refuse("rate_limited");
    this.#origins.set(entry.origin, structuredClone(entry));
    this.#epoch++;
    this.#permits.clear();
  }
  removeOrigin(origin: string): void {
    this.#origins.delete(origin);
    this.#epoch++;
    this.#permits.clear();
  }
  revoke(): void {
    this.#revoked = true;
    this.#epoch++;
    this.#origins.clear();
    this.#permits.clear();
  }
  reserve(
    request: OutboundRequest,
    executionId: string,
    expiresAt: number,
  ): void {
    this.#validate(request, "commit");
    if (
      expiresAt > this.now() + LIMITS.permitMs ||
      expiresAt <= this.now() ||
      this.#seenExecutions.has(executionId)
    )
      refuse("approval_mismatch");
    this.#seenExecutions.add(executionId);
    this.#permits.set(executionId, { digest: digest(request), expiresAt });
  }
  reserveAction(
    action: ActionPayload,
    request: OutboundRequest,
    executionId: string,
    expiresAt: number,
  ): void {
    if (action.kind === "pay") refuse("handoff_required");
    if (
      request.url !== action.form.actionUrl ||
      request.method !== action.form.method ||
      digest(request) !== action.form.requestTemplateDigest ||
      digest(request.body) !== action.form.semanticPayloadDigest
    )
      refuse("approval_mismatch");
    this.reserve(request, executionId, expiresAt);
  }
  #validate(request: OutboundRequest, effect?: "read" | "commit"): RequestRule {
    if (this.#revoked || !this.current()) refuse("revoked");
    const u = canonicalUrl(request.url, this.fixture);
    if (!this.allowed(u.origin)) refuse("origin_not_allowed");
    const rule = this.rules.find(
      (r) =>
        r.origin === u.origin &&
        r.path === u.pathname &&
        r.method === request.method &&
        (!effect || r.effect === effect),
    );
    if (
      !rule ||
      !rule.validateQuery(u.searchParams) ||
      !rule.validateBody(request.body)
    )
      refuse("unsupported");
    return rule;
  }
  authorize(request: OutboundRequest): () => void {
    const rule = this.#validate(request);
    const epoch = this.#epoch;
    const boundDigest = digest(request);
    const stable = () => {
      if (this.#epoch !== epoch || digest(request) !== boundDigest)
        refuse("approval_mismatch");
    };
    if (rule.effect === "read")
      return () => {
        this.#validate(request, "read");
        stable();
      };
    const hash = digest(request);
    let winner: string | undefined;
    for (const [id, permit] of this.#permits) {
      if (permit.expiresAt <= this.now()) {
        this.#permits.delete(id);
        continue;
      }
      if (permit.digest === hash) {
        winner = id;
        break;
      }
    }
    if (!winner) refuse("approval_required");
    const expiry = this.#permits.get(winner)!.expiresAt;
    this.#permits.delete(winner);
    return () => {
      this.#validate(request, "commit");
      stable();
      if (this.now() >= expiry) refuse("approval_expired");
    }; // burned before connection, including uncertain failures
  }
  redirect(): void {
    if (++this.#redirects > 5) refuse("rate_limited");
  }
}
/** HTTPS L7 transport: validated IP is used by the actual TLS socket; hostname is retained for SNI/cert checks. */
export class PinnedHttpsTransport implements Transport {
  constructor(private resolver: ResolverPort = new PublicResolver()) {}
  async send(
    request: OutboundRequest,
    revalidate?: () => void,
  ): Promise<OutboundResponse> {
    const url = canonicalUrl(request.url);
    const resolution = await this.resolver.resolve(url.hostname);
    if (
      !resolution.addresses.length ||
      resolution.addresses.some((ip) => !isPublicAddress(ip)) ||
      resolution.chain.some((h) => {
        try {
          canonicalUrl("https://" + h);
          return false;
        } catch {
          return true;
        }
      })
    )
      refuse("private_network");
    revalidate?.();
    const address = resolution.addresses[0]!;
    return new Promise((resolve, reject) => {
      const agent = new https.Agent({ keepAlive: false });
      agent.createConnection = ((
        _options: unknown,
        callback: (error: Error | null, socket?: tls.TLSSocket) => void,
      ) => {
        revalidate?.();
        const socket = tls.connect({
          host: address,
          port: 443,
          servername: url.hostname,
          rejectUnauthorized: true,
          checkServerIdentity: (_host, cert) =>
            tls.checkServerIdentity(url.hostname, cert),
        });
        socket.setTimeout(5000, () => socket.destroy(new Error("timeout")));
        socket.once("secureConnect", () => {
          try {
            revalidate?.();
          } catch {
            socket.destroy();
            callback(new Error("revoked"));
            return;
          }
          if (socket.remoteAddress !== address || !socket.authorized) {
            socket.destroy();
            callback(new Error("peer_mismatch"));
          } else callback(null, socket);
        });
        socket.once("error", (e) => callback(e));
        return undefined;
      }) as typeof agent.createConnection;
      const req = https.request(
        url,
        {
          agent,
          method: request.method,
          headers: {
            ...(request.contentType
              ? { "content-type": request.contentType }
              : {}),
            "content-length": Buffer.byteLength(request.body),
          },
        },
        (res) => collect(res).then(resolve, reject),
      );
      req.setTimeout(5000, () => req.destroy(new Error("timeout")));
      req.on("error", () => reject(new Error("transport_unavailable")));
      req.end(request.body);
    });
  }
}
async function collect(res: IncomingMessage): Promise<OutboundResponse> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    const b = Buffer.from(chunk);
    if ((size += b.length) > 2 * 1024 * 1024) {
      res.destroy();
      refuse("unsupported");
    }
    chunks.push(b);
  }
  const headers: Record<string, string> = {};
  for (const key of ["content-type", "location", "content-disposition"]) {
    const value = res.headers[key];
    if (typeof value === "string") headers[key] = value;
  }
  return {
    status: res.statusCode ?? 502,
    headers,
    body: Buffer.concat(chunks),
  };
}
/** Explicit local fake-site transport. Registered destinations must be test-process loopback listeners. */
export class FixtureTransport implements Transport {
  constructor(private fixtures: ReadonlyMap<string, string>) {
    this.fixtures = new Map(fixtures);
    for (const [origin, target] of fixtures) {
      canonicalUrl(origin, true);
      const u = new URL(target);
      if (
        u.protocol !== "http:" ||
        u.hostname !== "127.0.0.1" ||
        !u.port ||
        u.pathname !== "/" ||
        u.search ||
        u.hash ||
        u.username ||
        u.password
      )
        refuse("invalid_input");
    }
  }
  async send(
    request: OutboundRequest,
    revalidate?: () => void,
  ): Promise<OutboundResponse> {
    const u = canonicalUrl(request.url, true);
    const base = this.fixtures.get(u.origin);
    if (!base) refuse("origin_not_allowed");
    revalidate?.();
    return new Promise((resolve, reject) => {
      const req = http.request(
        new URL(u.pathname + u.search, base),
        {
          method: request.method,
          headers: {
            host: u.host,
            ...(request.contentType
              ? { "content-type": request.contentType }
              : {}),
          },
        },
        (res) => collect(res).then(resolve, reject),
      );
      req.setTimeout(5000, () => req.destroy());
      req.on("error", () => reject(new Error("fixture_unavailable")));
      req.end(request.body);
    });
  }
}
/** Fixture HTTP proxy only. Opaque CONNECT, upgrades and arbitrary tunnels are refused. */
export async function startFixtureProxy(
  policy: EgressPolicy,
  transport: FixtureTransport,
): Promise<{
  url: string;
  close(): Promise<void>;
}> {
  const token = randomBytes(24).toString("hex");
  const server = http.createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      try {
        if (req.method !== "GET" && req.method !== "POST")
          refuse("unsupported");
        const auth = req.headers["proxy-authorization"] ?? "";
        const expected =
          "Basic " + Buffer.from("fixture:" + token).toString("base64");
        if (
          auth.length !== expected.length ||
          !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))
        ) {
          res.writeHead(407, { "proxy-authenticate": 'Basic realm="fixture"' });
          res.end();
          return;
        }
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 256 * 1024) refuse("unsupported");
        }
        const request: OutboundRequest = {
          url: req.url ?? "",
          method: req.method,
          body,
          contentType:
            typeof req.headers["content-type"] === "string"
              ? req.headers["content-type"]
              : null,
        };
        const revalidate = policy.authorize(request);
        const result = await transport.send(request, revalidate);
        if (result.status >= 300 && result.status < 400) policy.redirect();
        if (
          result.headers["content-type"]?.includes(
            "application/octet-stream",
          ) ||
          result.headers["content-disposition"]
        )
          refuse("unsupported");
        res.writeHead(result.status, {
          ...result.headers,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        });
        res.end(result.body);
      } catch {
        res.writeHead(403, {
          "content-type": "text/plain",
          "cache-control": "no-store",
        });
        res.end("browse_refused");
      }
    },
  );
  server.on("connect", (_req, socket) => {
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  server.on("upgrade", (_req, socket) => socket.destroy());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") refuse("unsupported");
  return {
    url: "http://fixture:" + token + "@127.0.0.1:" + address.port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((e) => (e ? reject(e) : resolve()));
      }),
  };
}
