import type { McpDescriptor } from '../runtime/harness-types.js';

export type SessionMcpCommands = Record<string, { command: string; args: string[] }>;

/** Only the bound bridge receives its session grant. Browser settings stay on the browser bridge. */
export function sessionMcpServers(
  commands: SessionMcpCommands, env: NodeJS.ProcessEnv, cwd: string,
): McpDescriptor[] {
  return Object.entries(commands).map(([name, config]) => {
    const keys = ['TM8_AGENT_TOKEN', 'TM8_SESSION_ID', 'TM8_BASE_URL'];
    if (name === 'browser') keys.push(...Object.keys(env).filter(k => /^TM8_(GENERAL_BROWSER(?:_READONLY)?$|BROWSER_)/.test(k)));
    const values = Object.fromEntries(keys.flatMap(key => env[key] ? [[key, env[key]!]] : []));
    return { name, ...config, env: values, cwd };
  });
}
