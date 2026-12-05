export type BrowseMode = "off" | "fixture";
/** Unknown and future values fail closed; there is no live mode in Phase B. */
export function browseMode(env: NodeJS.ProcessEnv = process.env): BrowseMode {
  return env.TM8_BROWSE_MODE === "fixture" ? "fixture" : "off";
}
export const LIMITS = Object.freeze({
  sessionMs: 20 * 60000,
  idleMs: 5 * 60000,
  approvalMs: 5 * 60000,
  previewMs: 5 * 60000,
  observationMs: 30000,
  permitMs: 10000,
  maxOrigins: 16,
  maxPages: 3,
});
