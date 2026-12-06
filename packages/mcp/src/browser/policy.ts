import { BlockList, isIP } from 'node:net';
/**
 * Per-task browser policy: which hosts the browser may reach, whether it may share cookies,
 * and where its evidence (step screenshots + action log) goes.
 *
 * The allowlist is enforced in three independent places, so one bypass is not enough:
 *  1. the guard refuses to forward a navigation (or a new tab) whose URL is off the list;
 *  2. after EVERY step the guard re-reads the page URL and blanks the page if a redirect,
 *     a script or a link took it off the list;
 *  3. Chromium itself is launched with a dead proxy that only allowlisted hosts bypass, plus
 *     host-resolver rules that fail DNS for everything else. That covers sub-resources,
 *     fetch/XHR, WebSockets, IP literals and loopback, which (1) and (2) never see.
 */

export interface BrowserTaskPolicy {
  /** tm8 task this browser runs for. Approval tokens are bound to it. */
  taskId: string;
  /**
   * Host patterns: `shop.example` (that host only) or `*.shop.example` (sub-domains only;
   * list both to allow both). Lowercase DNS names; no scheme, port, path or IP literal.
   */
  allowedHosts: string[];
  /** Trusted SIMPLE-mode public web capability; never a model tool argument. */
  publicWeb?: boolean;
  /**
   * Cookies/logins from an earlier run. Off by default: every task starts with an empty
   * profile. When the user opts in this is the path of a Playwright storage-state file.
   */
  storageStatePath?: string;
  /** Test fixtures only: let the agent open `data:` pages. Never set for real tasks. */
  allowDataUrls?: boolean;
}

const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export class PolicyError extends Error {}

/** Validate and normalise a policy. Throws PolicyError on anything ambiguous. */
export function normalisePolicy(input: BrowserTaskPolicy): BrowserTaskPolicy {
  if (!input.taskId || !/^[0-9a-zA-Z-]{8,64}$/.test(input.taskId)) {
    throw new PolicyError('policy.taskId must be a tm8 task id');
  }
  if (!Array.isArray(input.allowedHosts) || (input.allowedHosts.length === 0 && input.publicWeb !== true)) {
    throw new PolicyError('policy.allowedHosts must list at least one host; there is no allow-all');
  }
  const allowedHosts = input.allowedHosts.map((raw) => {
    const host = raw.trim().toLowerCase();
    const bare = host.startsWith('*.') ? host.slice(2) : host;
    const labels = bare.split('.');
    if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label)) || /^[0-9.]+$/.test(bare)) {
      throw new PolicyError(`policy.allowedHosts entry "${raw}" is not a DNS host or *.host pattern`);
    }
    return host;
  });
  return { ...input, allowedHosts: [...new Set(allowedHosts)] };
}

/** True when `host` matches one of the patterns. `*.a.b` matches `x.a.b` and `y.x.a.b`, not `a.b`. */
export function hostAllowed(host: string, patterns: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return patterns.some((p) => (p.startsWith('*.') ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p));
}

export type UrlVerdict = { ok: true; origin: string } | { ok: false; reason: string };

/** Decide whether the browser may be on (or go to) `url` under this policy. */
export function checkUrl(url: string, policy: BrowserTaskPolicy): UrlVerdict {
  if (url === 'about:blank') return { ok: true, origin: 'about:blank' };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'not an absolute URL' };
  }
  if (parsed.protocol === 'data:') {
    return policy.allowDataUrls ? { ok: true, origin: 'data:' } : { ok: false, reason: 'data: URLs are only allowed in test fixtures' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, reason: `scheme ${parsed.protocol} is not allowed` };
  }
  if (parsed.username || parsed.password) return { ok: false, reason: 'URLs with embedded credentials are not allowed' };
  if (policy.publicWeb === true) {
    if (!isPublicWebHost(parsed.hostname)) return { ok: false, reason: 'private or non-public destination is not allowed' };
    return { ok: true, origin: parsed.origin.toLowerCase() };
  }
  if (!hostAllowed(parsed.hostname, policy.allowedHosts)) {
    return { ok: false, reason: `host ${parsed.hostname} is not on this task's allowlist` };
  }
  return { ok: true, origin: parsed.origin.toLowerCase() };
}

/**
 * Chromium switches that enforce the allowlist inside the browser. Every request goes to a
 * proxy that does not exist (connection refused) unless its host is on the bypass list;
 * `<-loopback>` removes Chromium's implicit loopback bypass, so a page cannot reach the CDP
 * port. The resolver rules additionally fail DNS for any non-listed name.
 */
export function chromiumEgressArgs(policy: BrowserTaskPolicy): string[] {
  const bypass = [...policy.allowedHosts, '<-loopback>'].join(';');
  const exclude = policy.allowedHosts.map((h) => `EXCLUDE ${h}`).join(', ');
  return [
    '--proxy-server=http://0.0.0.0:9',
    `--proxy-bypass-list=${bypass}`,
    `--host-resolver-rules=MAP * ~NOTFOUND, ${exclude}`,
  ];
}

const PRIVATE_WEB = new BlockList();
for (const [address,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]] as const) PRIVATE_WEB.addSubnet(address,bits,'ipv4');
const PUBLIC_V6 = new BlockList(); PUBLIC_V6.addSubnet('2000::',3,'ipv6');
for (const [address,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as const) PRIVATE_WEB.addSubnet(address,bits,'ipv6');
/** Lexical check only; SIMPLE runtime additionally checks DNS answers on each request. */
export function isPublicWebHost(raw: string): boolean {
  const host=raw.toLowerCase().replace(/^\[|\]$/g,'').replace(/\.$/,'');
  const family=isIP(host);
  if(family===4)return !PRIVATE_WEB.check(host,'ipv4');
  if(family===6)return PUBLIC_V6.check(host,'ipv6')&&!PRIVATE_WEB.check(host,'ipv6');
  return host.length<=253 && host.split('.').length>=2 && host.split('.').every(label=>HOST_LABEL.test(label))
    && !/(?:^|\.)(localhost|local|internal|test|invalid|onion)$/.test(host);
}
