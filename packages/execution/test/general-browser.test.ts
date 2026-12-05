import { describe, expect, it } from 'vitest';
import { GENERAL_BROWSER_INSTRUCTIONS, generalBrowserSurface, validateGeneralBrowserBinding } from '../src/spawn/general-browser.js';
import { agentMcpBridgeConfig } from '../src/spawn/manifest.js';
const sessionId = '01a246e7-403b-7d0d-b189-d2d8787aab19';
const taskId = '01a246e6-8a2c-7ad5-9867-b28abe0af1d6';
const ownerId = '01a11b8e-721f-7b16-ae22-511d67c7af70';
const binding = { sessionId, taskId, ownerId, allowedHosts: ['merchant.example'] };
const flags = { TM8_GENERAL_BROWSER: '1', TM8_GENERAL_BROWSER_READONLY: '1' };
const approved = { env: flags, sessionId, ownerId, taskIds: [taskId], binding, configPath: '/private/approved-browser.json', configSha256: 'a'.repeat(64) };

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
      const surface = await prepareGeneralBrowserSurface(provider, { identityId: ownerId }, { ...context, resume }, simple.env);
      expect(surface!.descriptor.env.TM8_BROWSER_OWNER_ID).toBe(ownerId);
      expect(surface!.descriptor.env.TM8_BROWSER_TASK_ID).toBeUndefined();
    }
    expect((await prepareGeneralBrowserSurface(provider, { identityId: 'local-owner' }, context, simple.env))!.descriptor.env.TM8_BROWSER_OWNER_ID).toBe('local-owner');
    await expect(prepareGeneralBrowserSurface(provider, { actorId: ownerId }, context, simple.env)).rejects.toThrow('authenticated session');
    expect(generalBrowserSurface({ ...simple, env: { TM8_BROWSER_SIMPLE: 'true' } })).toBeNull();
  });
});
