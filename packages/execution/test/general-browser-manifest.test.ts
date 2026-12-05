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
