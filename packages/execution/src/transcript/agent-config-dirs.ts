import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import {
  AGENT_CREDENTIAL_CONFIG_DIR_VAR,
  AGENT_CREDENTIAL_NODE_CONFIG_DIR,
  agentCredentialProviderFor,
} from '../spawn/agent-credentials.js';
import { antigravitySessionHome, codexSessionHome } from '../spawn/mcp-home.js';

/** Finite provider homes this node can have written to; never a recursive scan. */
export async function knownAgentConfigDirs(opts: {
  agentTool: string | null;
  dataDir?: string;
  home?: string;
  /**
   * The session being looked up. A Codex child runs with CODEX_HOME set to
   * its own isolated home under the data dir (`isolateCodexMcpHome`), so that
   * home is where its rollouts are; it leads the list because it is the most
   * specific. It only widens where the marker scan looks — ownership is still
   * proven per rollout.
   */
  sessionId?: string;
}): Promise<string[]> {
  // agy keeps EVERY conversation on the machine under its HOME, so only the
  // session's own isolated home proves ownership; the member and node homes
  // would hand back someone else's conversation.
  if (opts.agentTool === 'antigravity') {
    const home = opts.dataDir && opts.sessionId ? antigravitySessionHome(opts.dataDir, opts.sessionId) : null;
    return home ? [home] : [];
  }
  const provider = agentCredentialProviderFor(opts.agentTool);
  // Preserve the historical Claude fallback for an unknown/null tool, but get
  // every admitted tool and node directory from the credential table. There is
  // no provider switch here for the next provider to drift out of.
  const nodeConfigDir = AGENT_CREDENTIAL_NODE_CONFIG_DIR[provider ?? 'anthropic'];
  const nodeDir = join(opts.home ?? homedir(), nodeConfigDir);
  const sessionHome = opts.agentTool === 'codex' && opts.dataDir && opts.sessionId
    ? codexSessionHome(opts.dataDir, opts.sessionId)
    : null;
  const sessionDirs = sessionHome ? [sessionHome] : [];
  if (!provider || !opts.dataDir) return [...sessionDirs, nodeDir];
  let identities: import('node:fs').Dirent[];
  try {
    identities = await readdir(join(opts.dataDir, 'credentials'), { withFileTypes: true });
  } catch {
    return [...sessionDirs, nodeDir];
  }
  return [...new Set([
    ...sessionDirs,
    ...identities
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('id_'))
      .map((entry) => {
        const identityHome = join(opts.dataDir!, 'credentials', entry.name);
        // Claude/Codex read the explicit `<home>/<provider>` configDir. A
        // HOME-scoped CLI instead reads its ordinary dot-directory beneath the
        // redirected member HOME; returning `<home>/<provider>` for Gemini,
        // Hermes or Cursor would search a directory the spawned CLI never read.
        return AGENT_CREDENTIAL_CONFIG_DIR_VAR[provider] === null
          ? join(identityHome, nodeConfigDir)
          : join(identityHome, provider);
      }),
    nodeDir,
  ])];
}
