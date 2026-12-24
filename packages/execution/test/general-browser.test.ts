import { describe, expect, it } from 'vitest';
import { GENERAL_BROWSER_INSTRUCTIONS, generalBrowserSurface, simpleBrowserHostEnv, validateGeneralBrowserBinding } from '../src/spawn/general-browser.js';
import { agentMcpBridgeConfig } from '../src/spawn/manifest.js';
const sessionId = '01a246e7-403b-7d0d-b189-d2d8787aab19';
const taskId = '01a246e6-8a2c-7ad5-9867-b28abe0af1d6';
const ownerId = '01a11b8e-721f-7b16-ae22-511d67c7af70';
const binding = { sessionId, taskId, ownerId, allowedHosts: ['merchant.example'] };
const flags = { TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' };
const approved = { env: flags, sessionId, ownerId, taskIds: [taskId], binding, configPath: '/private/approved-browser.json', configSha256: 'a'.repeat(64) };
/** Shaped like a real work-session credential, so a leak into argv or prompts is visible. */
const grant = { baseUrl: 'http://127.0.0.1:17777', token: 'tm8a_01a246e7403b7d0db189d2d8787aab19deadbeef' };

describe('general browser launch boundary', () => {
  it.each([undefined, {}, { TM8_GENERAL_BROWSER: '1' }, { TM8_GENERAL_BROWSER_READONLY: '1' }, { ...flags, TM8_GENERAL_BROWSER: 'true' }])('is off unless both switches are exactly enabled', env => {
    expect(generalBrowserSurface({ ...approved, env })).toBeNull();
  });
  it('refuses missing config and binding without exposing private material', () => {
    expect(() => generalBrowserSurface({ ...approved, binding: undefined })).toThrow('session/task binding');
    expect(() => generalBrowserSurface({ ...approved, configPath: undefined })).toThrow('configuration path');
    expect(() => generalBrowserSurface({ ...approved, configPath: 'relative.json' })).toThrow('configuration path');
    expect(() => generalBrowserSurface({ ...approved, configSha256: undefined })).toThrow('configuration digest');
    expect(() => generalBrowserSurface({ ...approved, configSha256: 'invalid' })).toThrow('configuration digest');
  });
  it('refuses a different owner, session or task and never infers the first task', () => {
    expect(() => generalBrowserSurface({ ...approved, ownerId: taskId })).toThrow('session/task binding');
    expect(() => generalBrowserSurface({ ...approved, binding: { ...binding, sessionId: taskId } })).toThrow('session/task binding');
    expect(() => generalBrowserSurface({ ...approved, taskIds: [] })).toThrow('session/task binding');
    expect(() => generalBrowserSurface({ ...approved, taskIds: [sessionId] })).toThrow('session/task binding');
  });
  it.each([[], ['*'], ['localhost'], ['127.0.0.1'], ['https://merchant.example'], ['merchant.example:443']])('requires bounded DNS host policy %j', allowedHosts => {
    expect(() => validateGeneralBrowserBinding({ ...binding, allowedHosts }, sessionId, [taskId], ownerId)).toThrow('host policy');
  });
  it.each(['claude', 'codex'])('provides the shared descriptor for %s independently of chat origin', harness => {
    const surface = generalBrowserSurface({ ...approved, cwd: `/test/${harness}` })!;
    expect(surface.descriptor.name).toBe('browser');
    expect(surface.allowedTool).toBe('mcp__browser__*');
    expect(surface.descriptor.args.at(-1)).toBe('serve-remote');
    expect(surface.descriptor.cwd).toBe(`/test/${harness}`);
    expect(JSON.stringify(surface.descriptor.args)).not.toContain(approved.configPath);
    expect(surface.instructions).not.toContain(approved.configPath);
    expect(surface.descriptor.env.TM8_BROWSER_TASK_ID).toBe(taskId);
    expect(JSON.parse(surface.descriptor.env.TM8_BROWSER_ALLOWED_HOSTS!)).toEqual(binding.allowedHosts);
    expect(surface.descriptor.env.TM8_BROWSER_OWNER_ID).toBe(ownerId);
    const commandConfig = agentMcpBridgeConfig({ generalBrowser: surface });
    expect(commandConfig.browser.args).toEqual(surface.descriptor.args);
    expect(JSON.stringify(commandConfig)).not.toContain(approved.configPath);
    expect(Object.keys(surface.descriptor.env)).not.toContain('TM8_AGENT_TOKEN');
  });
  it('keeps existing connector-only behavior when off', () => {
    expect(agentMcpBridgeConfig({})).toEqual({});
  });
  it('launches beside a connector named browser instead of refusing the launch', () => {
    // 2026-12-23: a Space connector named `browser`, on by default, took this
    // entry's name, and every launch in the Space failed with "MCP server key
    // browser is already selected", WhatsApp chats included.
    const surface = generalBrowserSurface(approved)!;
    const connectorId = '01a22586-1e75-7c9b-a883-3e4769b3d9d3';
    const config = agentMcpBridgeConfig({ generalBrowser: surface, mcpSelections: [{ serverId: connectorId, serverKey: 'browser' }] });
    expect(config.browser.args).toEqual(surface.descriptor.args);
    expect(config[`connector_${connectorId.replaceAll('-', '')}`]?.args.slice(-2)).toEqual(['--connector', connectorId]);
  });
  it('instructs origin attachments, choices, approval, staging limits and secure handoff', () => {
    for (const text of ['originating chat', 'file upload', 'attach the returned file ids', 'bridge ask choice',
      'total amount and currency', 'one_time_input', 'no-save store alone', 'merchant-issued payment QR/link',
      'Do not enable a vault', 'exact missing capability', 'read-only', 'Writes, authenticated account access']) expect(GENERAL_BROWSER_INSTRUCTIONS).toContain(text);
  });
});

describe('trusted worker launch provider', () => {
  const context = { sessionId, spaceId: 'space-1', teamMemberId: ownerId, taskIds: [taskId], cwd: '/tmp', resume: false };
  it('does not call a provider while flags are off', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    let called = false;
    expect(await prepareGeneralBrowserSurface(async () => { called = true; throw new Error('must not run'); }, {}, context, {})).toBeNull();
    expect(called).toBe(false);
  });
  it('fails closed when enabled but no trusted composition exists or authorization is unavailable', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    await expect(prepareGeneralBrowserSurface(undefined, {}, context, flags)).rejects.toThrow('trusted launch authorization provider');
    await expect(prepareGeneralBrowserSurface(async () => null, {}, context, flags)).rejects.toThrow('approved remote configuration is unavailable');
    await expect(prepareGeneralBrowserSurface(async () => { throw new Error('profile refused'); }, {}, context, flags)).rejects.toThrow('profile refused');
  });
  it('passes trusted auth and fresh initial/resume context and validates the returned binding', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    const auth = { identity: 'trusted' };
    const seen: boolean[] = [];
    for (const resume of [false, true]) {
      const surface = await prepareGeneralBrowserSurface(async (actualAuth, actualContext) => {
        expect(actualAuth).toBe(auth);
        expect(actualContext).toEqual({ ...context, resume });
        seen.push(actualContext.resume);
        return { ownerId, binding, configPath: approved.configPath, configSha256: approved.configSha256 };
      }, auth, { ...context, resume }, flags);
      expect(surface?.descriptor.env.TM8_BROWSER_SESSION_ID).toBe(sessionId);
    }
    expect(seen).toEqual([false, true]);
    await expect(prepareGeneralBrowserSurface(async () => ({ ownerId, binding: { ...binding, sessionId: taskId },
      configPath: approved.configPath, configSha256: approved.configSha256 }), auth, context, flags)).rejects.toThrow('session/task binding');
  });
});


describe('session-scoped simple browser launch', () => {
  const simple = { env: { TM8_BROWSER_SIMPLE: '1' }, sessionId, ownerId, taskIds: [] };
  it('passes headed Chrome and its display to the child only when both node switches are valid', () => {
    const headed = generalBrowserSurface({ ...simple, env: { TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_HEADED: '1', TM8_BROWSER_DISPLAY: ':99' } })!;
    expect(headed.descriptor.env).toMatchObject({ TM8_BROWSER_HEADED: '1', DISPLAY: ':99' });
    for (const env of [{ TM8_BROWSER_HEADED: '1' }, { TM8_BROWSER_DISPLAY: ':99' }, { TM8_BROWSER_HEADED: '1', TM8_BROWSER_DISPLAY: 'evil.example:0' }]) {
      const surface = generalBrowserSurface({ ...simple, env: { TM8_BROWSER_SIMPLE: '1', ...env } })!;
      expect(surface.descriptor.env).not.toHaveProperty('TM8_BROWSER_HEADED');
      expect(surface.descriptor.env).not.toHaveProperty('DISPLAY');
    }
  });
  it('admits an authenticated unattached session without broker configuration', () => {
    const surface = generalBrowserSurface(simple)!;
    expect(surface.descriptor.args.at(-1)).toBe('serve-simple');
    expect(surface.descriptor.env).toEqual({ TM8_BROWSER_SIMPLE: '1', TM8_BROWSER_SESSION_ID: sessionId,
      TM8_BROWSER_OWNER_ID: ownerId });
    expect(surface.instructions).toContain('A session scope is not task approval');
    expect(surface.instructions).toContain('existing file upload pipeline');
    expect(surface.instructions).toContain('Never request or accept passport/ID');
    expect(surface.instructions).toContain('never treat the session id as a task approval');
    expect(JSON.stringify(surface)).not.toContain(approved.configPath);
  });
  it('passes only a unique known task and never invents authority for a multi-task session', () => {
    expect(generalBrowserSurface({ ...simple, taskIds: [taskId] })!.descriptor.env.TM8_BROWSER_TASK_ID).toBe(taskId);
    expect(generalBrowserSurface({ ...simple, taskIds: [taskId, sessionId] })!.descriptor.env.TM8_BROWSER_TASK_ID).toBeUndefined();
    expect(generalBrowserSurface({ ...simple, taskIds: ['not-a-task'] })!.descriptor.env.TM8_BROWSER_TASK_ID).toBeUndefined();
  });
  it('rejects missing authenticated identity and unsafe executable paths', () => {
    for (const invalid of ['', '   ', 'owner\nprivate', 'owner\x7f', 'owner\u0085', 'a'.repeat(201)]) {
      expect(() => generalBrowserSurface({ ...simple, ownerId: invalid })).toThrow('authenticated session');
    }
    expect(generalBrowserSurface({ ...simple, ownerId: 'local-owner' })!.descriptor.env.TM8_BROWSER_OWNER_ID).toBe('local-owner');
    expect(() => generalBrowserSurface({ ...simple, sessionId: '' })).toThrow('authenticated session');
    expect(() => generalBrowserSurface({ ...simple, env: { ...simple.env, TM8_BROWSER_EXECUTABLE_PATH: 'relative' } })).toThrow('absolute');
    expect(() => generalBrowserSurface({ ...simple, env: { ...simple.env, TM8_BROWSER_EXECUTABLE_PATH: '/a\nprivate' } })).toThrow('absolute');
    expect(generalBrowserSurface({ ...simple, env: { ...simple.env, TM8_BROWSER_EXECUTABLE_PATH: '/opt/chromium' } })!.descriptor.env.TM8_BROWSER_EXECUTABLE_PATH).toBe('/opt/chromium');
  });
  it('uses the verified worker identity on initial/resume and bypasses broker preparation', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    const provider = async () => { throw new Error('broker must not run'); };
    const context = { sessionId, spaceId: 'space', teamMemberId: taskId, taskIds: [], cwd: '/tmp', resume: false };
    for (const resume of [false, true]) {
      const surface = await prepareGeneralBrowserSurface(provider, { identityId: ownerId }, { ...context, resume }, simple.env, grant);
      expect(surface!.descriptor.env.TM8_BROWSER_OWNER_ID).toBe(ownerId);
      expect(surface!.descriptor.env.TM8_BROWSER_TASK_ID).toBeUndefined();
    }
    expect((await prepareGeneralBrowserSurface(provider, { identityId: 'local-owner' }, context, simple.env, grant))!.descriptor.env.TM8_BROWSER_OWNER_ID).toBe('local-owner');
    await expect(prepareGeneralBrowserSurface(provider, { actorId: ownerId }, context, simple.env, grant)).rejects.toThrow('authenticated session');
    expect(generalBrowserSurface({ ...simple, env: { TM8_BROWSER_SIMPLE: 'true' } })).toBeNull();
  });
});

/**
 * Regression cover for the Dec 6 defect: a spawned session composed the simple
 * browser descriptor with no host pair, so `serve-simple` exited at start
 * (`simple-host.ts`) and the only symptom the model saw was the MCP server
 * closing its connection.
 */
describe('spawned-session simple browser host grant', () => {
  const simple = { env: { TM8_BROWSER_SIMPLE: '1' }, sessionId, ownerId, taskIds: [] };
  const context = { sessionId, spaceId: 'space', teamMemberId: taskId, taskIds: [], cwd: '/tmp', resume: false };
  const provider = async () => { throw new Error('broker must not run'); };

  it('accepts only the loopback grammar the child itself enforces', () => {
    expect(simpleBrowserHostEnv(grant)).toEqual({
      TM8_BROWSER_HOST_URL: 'http://127.0.0.1:17777', TM8_BROWSER_HOST_TOKEN: grant.token,
    });
    // A trailing slash is normalised away, because the child rejects any pathname but '/'.
    expect(simpleBrowserHostEnv({ ...grant, baseUrl: 'http://127.0.0.1:17777/' })!.TM8_BROWSER_HOST_URL)
      .toBe('http://127.0.0.1:17777');
    for (const baseUrl of ['', 'not a url', 'http://127.0.0.1', 'https://127.0.0.1:17777',
      'http://localhost:17777', 'http://10.0.0.1:17777', 'http://[::1]:17777',
      'http://user:pw@127.0.0.1:17777', 'http://127.0.0.1:17777/v2', 'http://127.0.0.1:17777/?a=1',
      'http://127.0.0.1:17777/#f']) {
      expect(simpleBrowserHostEnv({ ...grant, baseUrl }), baseUrl).toBeNull();
    }
    for (const token of ['', ' ', 'tok en', 'tok\nen', 'tok\u0000en']) {
      expect(simpleBrowserHostEnv({ ...grant, token }), JSON.stringify(token)).toBeNull();
    }
    expect(simpleBrowserHostEnv(undefined)).toBeNull();
  });

  it('hands the spawned child the host URL and this session\'s own token on spawn and resume', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    for (const resume of [false, true]) {
      const surface = await prepareGeneralBrowserSurface(
        provider, { identityId: ownerId }, { ...context, resume }, simple.env, grant)!;
      expect(surface!.descriptor.args.at(-1)).toBe('serve-simple');
      expect(surface!.descriptor.env.TM8_BROWSER_HOST_URL).toBe('http://127.0.0.1:17777');
      expect(surface!.descriptor.env.TM8_BROWSER_HOST_TOKEN).toBe(grant.token);
      // The token travels in the child's env only: never argv, never the model's instructions.
      expect(JSON.stringify(surface!.descriptor.args)).not.toContain(grant.token);
      expect(surface!.instructions).not.toContain(grant.token);
    }
  });

  it('omits the capability rather than spawning a child that exits at start', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    expect(await prepareGeneralBrowserSurface(provider, { identityId: ownerId }, context, simple.env))
      .toBeNull();
    for (const bad of [{ ...grant, token: '' }, { ...grant, baseUrl: 'http://evil.example:80' },
      { ...grant, baseUrl: 'http://0.0.0.0:17777' }]) {
      expect(await prepareGeneralBrowserSurface(provider, { identityId: ownerId }, context, simple.env, bad))
        .toBeNull();
    }
  });

  it('never carries a grant into the approved remote mode or while simple mode is off', async () => {
    const { prepareGeneralBrowserSurface } = await import('../src/spawn/general-browser.js');
    expect(await prepareGeneralBrowserSurface(provider, { identityId: ownerId }, context, {}, grant)).toBeNull();
    const remote = await prepareGeneralBrowserSurface(
      async () => ({ ownerId, binding, configPath: approved.configPath, configSha256: approved.configSha256 }),
      { identityId: ownerId }, { ...context, taskIds: [taskId] }, flags, grant);
    expect(Object.keys(remote!.descriptor.env)).not.toContain('TM8_BROWSER_HOST_TOKEN');
    expect(JSON.stringify(remote)).not.toContain(grant.token);
  });
});
