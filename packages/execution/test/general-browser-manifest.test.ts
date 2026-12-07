import { describe, expect, it } from 'vitest';
import { buildAgentCommand, buildCodexArgs, composeEnv, composeManifest, resolveLaunchConfig } from '../src/spawn/manifest.js';
import { generalBrowserSurface } from '../src/spawn/general-browser.js';
import type { SpawnContext, SpawnRequest } from '../src/spawn/types.js';
const sessionId = '01a246e7-403b-7d0d-b189-d2d8787aab19';
const taskId = '01a246e6-8a2c-7ad5-9867-b28abe0af1d6';
const ownerId = '01a11b8e-721f-7b16-ae22-511d67c7af70';
const browser = generalBrowserSurface({
  env: { TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' }, sessionId, ownerId, taskIds: [taskId],
  binding: { sessionId, taskId, ownerId, allowedHosts: ['merchant.example'] }, configPath: '/private/browser.json', configSha256: 'a'.repeat(64),
})!;
const request: SpawnRequest = { spaceId: 'space-1', teamMemberId: ownerId };
const context: SpawnContext = {
  spaceId: 'space-1', project: null,
  teamMember: { id: ownerId, name: 'Browser tester', role: '', identity: '', memories: [], model: 'opus', agentTool: null,
    mode: 'worker', permissionMode: null, avatar: null, capabilities: {}, commandPermissions: {} }, tasks: [],
};
describe('general browser worker manifest hooks', () => {
  it.each(['claude-code', 'codex'])('renders %s browser command without private configuration', agentTool => {
    const launch = { ...resolveLaunchConfig(request, context, {}), agentTool, generalBrowser: browser };
    const command = buildAgentCommand(launch, {});
    expect(command).toContain('serve-remote');
    expect(command).not.toContain('/private/browser.json');
    if (agentTool === 'codex') expect(buildCodexArgs(launch).some(arg => arg.includes('TM8_BROWSER_CONFIG_PATH'))).toBe(true);
    expect(launch.permissionMode).toBe(resolveLaunchConfig(request, context, {}).permissionMode);
  });
  it('puts instructions in the prompt and config only in the private environment', () => {
    const launch = { ...resolveLaunchConfig(request, context, {}), generalBrowser: browser };
    const manifest = composeManifest({ sessionId, request, context, launch, command: buildAgentCommand(launch, {}),
      workdir: { mode: 'project', path: '/tmp' }, baseUrl: 'http://localhost:4610' });
    const env = composeEnv(manifest, '/private/manifest.json', 'http://localhost:4610', {}, undefined, undefined, undefined, undefined, undefined, browser);
    expect(env.TM8_BROWSER_CONFIG_PATH).toBe('/private/browser.json');
    expect(env.TM8_BROWSER_SESSION_ID).toBe(sessionId);
    expect(manifest.promptExtra).toContain('originating chat');
    expect(JSON.stringify(manifest)).not.toContain('/private/browser.json');
    const disabledEnv = composeEnv(manifest, '/private/manifest.json', 'http://localhost:4610', { TM8_BROWSER_CONFIG_PATH: '/ambient/browser.json', TM8_GENERAL_BROWSER: '1' });
    expect(disabledEnv.TM8_BROWSER_CONFIG_PATH).toBeUndefined();
    expect(disabledEnv.TM8_GENERAL_BROWSER).toBeUndefined();
  });
  it.each(['gemini', 'hermes'])('refuses unsupported %s MCP launch explicitly', agentTool => {
    const launch = { ...resolveLaunchConfig(request, context, {}), agentTool, generalBrowser: browser };
    expect(() => buildAgentCommand(launch, { TM8_AGENT_CMD: agentTool })).toThrow('MCP launch adapter unavailable');
    expect(buildAgentCommand({ ...launch, generalBrowser: undefined }, { TM8_AGENT_CMD: agentTool })).toBe(agentTool);
  });
});

it('simple-mode briefing describes the implemented approval, handoff, receipt and challenge path',()=>{
 const simple=generalBrowserSurface({env:{TM8_BROWSER_SIMPLE:'1'},sessionId,ownerId,taskIds:[]})!;
 for(const text of ['browser_payment','action=review','action=handoff','action=receipt','5-minute expiry','3DS/OTP/CAPTCHA','masked screenshot file','never auto-retry'])expect(simple.instructions).toContain(text);
 expect(simple.instructions).not.toContain('submit/pay is disabled until a reviewed transaction transport exists');
});

describe('simple-mode host grant reaches the MCP child and nothing else', () => {
  // A credential-shaped value, so a leak into the manifest trips the same redactor
  // the DB guard mirrors (secret-redaction.ts) and this test sees it.
  const token = 'tm8a_01a246e7403b7d0db189d2d8787aab19deadbeef';
  const simple = generalBrowserSurface({
    env: { TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_HOST_URL: 'http://127.0.0.1:17777', TM8_BROWSER_HOST_TOKEN: token },
    sessionId, ownerId, taskIds: [],
  })!;

  it('carries the host pair into the session environment the child inherits', () => {
    // The spawn path puts no `env` on the mcp-config it writes to argv
    // (`agentMcpBridgeConfig`), so the child reads these by INHERITANCE from the
    // PTY environment. That makes this copy the whole delivery mechanism.
    const launch = { ...resolveLaunchConfig(request, context, {}), generalBrowser: simple };
    const manifest = composeManifest({ sessionId, request, context, launch, command: buildAgentCommand(launch, {}),
      workdir: { mode: 'project', path: '/tmp' }, baseUrl: 'http://127.0.0.1:17777' });
    const env = composeEnv(manifest, '/private/manifest.json', 'http://127.0.0.1:17777', {}, undefined, token,
      undefined, undefined, undefined, simple);
    expect(env.TM8_BROWSER_HOST_URL).toBe('http://127.0.0.1:17777');
    expect(env.TM8_BROWSER_HOST_TOKEN).toBe(token);
    // The same credential the agent already holds, not a second or wider one.
    expect(env.TM8_BROWSER_HOST_TOKEN).toBe(env.TM8_AGENT_TOKEN);
  });

  it('keeps the token out of the manifest, the argv and the model-visible prompt', () => {
    const launch = { ...resolveLaunchConfig(request, context, {}), generalBrowser: simple };
    const command = buildAgentCommand(launch, {});
    const manifest = composeManifest({ sessionId, request, context, launch, command,
      workdir: { mode: 'project', path: '/tmp' }, baseUrl: 'http://127.0.0.1:17777' });
    expect(command).toContain('serve-simple');
    expect(command).not.toContain(token);
    expect(JSON.stringify(manifest)).not.toContain(token);
    expect(manifest.promptExtra ?? '').not.toContain(token);
    // Codex passes env by NAME; a value there would land in the recorded argv.
    const codex = buildCodexArgs({ ...launch, agentTool: 'codex' });
    expect(codex.some(arg => arg.includes('TM8_BROWSER_HOST_TOKEN'))).toBe(true);
    expect(codex.some(arg => arg.includes(token))).toBe(false);
  });

  it('never lets an ambient host pair reach a session whose browser is off', () => {
    const launch = resolveLaunchConfig(request, context, {});
    const manifest = composeManifest({ sessionId, request, context, launch, command: buildAgentCommand(launch, {}),
      workdir: { mode: 'project', path: '/tmp' }, baseUrl: 'http://127.0.0.1:17777' });
    const env = composeEnv(manifest, '/private/manifest.json', 'http://127.0.0.1:17777',
      { TM8_BROWSER_HOST_URL: 'http://127.0.0.1:9', TM8_BROWSER_HOST_TOKEN: 'ambient-token' });
    expect(env.TM8_BROWSER_HOST_URL).toBeUndefined();
    expect(env.TM8_BROWSER_HOST_TOKEN).toBeUndefined();
  });
});
