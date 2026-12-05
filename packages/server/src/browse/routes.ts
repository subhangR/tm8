import type { IncomingMessage, ServerResponse } from "node:http";
/**
 * Phase B has no reviewed owner/job credential adapter (B1 R1). Live routes
 * always refuse, including when fixture mode is requested in a server env.
 * No browser package import/constructor and no startup side effects.
 */
export function browseRoute(
  req: IncomingMessage,
  res: ServerResponse,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const enabled = env.TM8_BROWSE_MODE === "fixture";
  res.writeHead(enabled ? 403 : 503, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(
    JSON.stringify({
      ok: false,
      error: { code: enabled ? "browse_auth_unavailable" : "browse_disabled" },
    }),
  );
}
export function isBrowsePath(pathname: string): boolean {
  return pathname === "/v2/browse" || pathname.startsWith("/v2/browse/");
}
