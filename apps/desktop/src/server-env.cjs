'use strict';
/**
 * The environment the desktop shell hands the server it forks. Kept apart from
 * `main.cjs`, which needs Electron, so `test/server-env.test.cjs` can run under
 * plain Node.
 */

/**
 * The connector OAuth clients a desktop operator sets in `desktop.env`
 * (`deploy/desktop.sh` loads it): `TM8_MCP_CLIENT_ID_<KEY>`,
 * `TM8_MCP_CLIENT_SECRET_<KEY>` (`packages/server/src/mcp/provider-config.ts`)
 * and `TM8_GOOGLE_OAUTH_CLIENT_ID`. Without them GitHub, Slack, Google and
 * Figma cannot be connected on desktop. No agent lane carries these names:
 * the server reads them itself and never sends them to a session.
 */
const OAUTH_CLIENT_ENV = /^(TM8_MCP_CLIENT_(ID|SECRET)_[A-Z0-9]+(_[A-Z0-9]+)*|TM8_GOOGLE_OAUTH_CLIENT_ID)$/;

/**
 * Every `node_modules/.bin` directory is removed from PATH.
 *
 * `bun run` and `npm run` PREPEND the `node_modules/.bin` of the package AND
 * EVERY ANCESTOR directory, up to `/node_modules/.bin`. The server hands this
 * PATH to every agent it spawns, and only APPENDS the real install dirs
 * (`withAgentBinDirs`), so any `claude` a package manager happened to leave in
 * an ancestor wins. Measured 2026-09-25: a stray `~/package.json` pinned
 * `@anthropic-ai/claude-code@2.1.77` into `~/node_modules/.bin`, and under
 * `bun run desktop` every lane ran it instead of `/opt/homebrew/bin/claude`
 * (2.1.280). Opus 5.5 then refused with a 400 ("2.1.280 or newer is
 * required"). A packaged `.app` never has these entries; a dev launch
 * should not either.
 */
function withoutPackageManagerBins(pathValue) {
  if (!pathValue) return pathValue;
  return pathValue
    .split(':')
    .filter((dir) => dir !== '' && !/(^|\/)node_modules\/\.bin\/?$/.test(dir))
    .join(':');
}

/**
 * The launching shell's environment, minus every `TM8_*` variable except the
 * connector OAuth clients.
 *
 * Started from a terminal inside a sadhan agent lane, the shell inherits that
 * lane's `TM8_AGENT_TOKEN`, `TM8_SESSION_ID`, `TM8_BASE_URL`, … and the server
 * hands its own env to every agent it spawns — so without this, desktop agents
 * would authenticate as, and report to, a session on a different server. This
 * node's `TM8_*` configuration is the set `main.cjs` writes, plus
 * `OAUTH_CLIENT_ENV` below.
 */
function inheritedEnv(source) {
  const env = Object.fromEntries(Object.entries(source).filter(([k]) => !k.startsWith('TM8_') || OAUTH_CLIENT_ENV.test(k)));
  if (env.PATH !== undefined) env.PATH = withoutPackageManagerBins(env.PATH);
  return env;
}

module.exports = { OAUTH_CLIENT_ENV, inheritedEnv, withoutPackageManagerBins };
