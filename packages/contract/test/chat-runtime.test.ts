import { describe, expect, it } from 'vitest';
import {
  ChatCredentialIntentSchema, ChatRuntimeStateSchema, CredentialProviderNameSchema, MessagePartSchema,
  SetChatCredentialsInputSchema, SetChatModelInputSchema,
  LAUNCH_MODEL_CATALOG, chatCredentialChoice, chatCredentialProviderForModel, launchModel,
  fitLaunchModelEffort, launchModelProvider, storedLaunchModel, withChatCredentialChoice,
  type ChatCredentialIntent,
} from '../src/index.js';

const PIN_A = '10000000-0000-4000-8000-000000000001';
const PIN_B = '10000000-0000-4000-8000-000000000002';

describe('chat configuration and public runtime boundaries', () => {
  it('remembers provider pins across a model switch without replacing the default', () => {
    const initial: ChatCredentialIntent = { defaultChoice: { source: 'member' }, byProvider: {} };
    const claude = withChatCredentialChoice(initial, 'anthropic', { source: 'space', credentialId: PIN_A });
    const codex = withChatCredentialChoice(claude, 'openai', { source: 'space', credentialId: PIN_B });
    expect(chatCredentialChoice(codex, 'anthropic')).toEqual({ source: 'space', credentialId: PIN_A });
    expect(chatCredentialChoice(codex, 'openai')).toEqual({ source: 'space', credentialId: PIN_B });
    expect(initial.byProvider).toEqual({});
    expect(ChatCredentialIntentSchema.parse(codex)).toEqual(codex);
  });

  it('remembers an unpinned provider choice and updates only the default for unseen providers', () => {
    const intent: ChatCredentialIntent = {
      defaultChoice: { source: 'auto' },
      byProvider: { anthropic: { source: 'space', credentialId: PIN_A } },
    };
    const next = withChatCredentialChoice(intent, 'openai', { source: 'node' });
    expect(chatCredentialChoice(next, 'openai')).toEqual({ source: 'node' });
    expect(chatCredentialChoice(next, 'anthropic')).toEqual(intent.byProvider.anthropic);
    expect(next.defaultChoice).toEqual({ source: 'node' });
  });

  it.each(['kimi', 'grok', 'groq'] as const)('keeps %s account choices independent of native defaults', provider => {
    const intent: ChatCredentialIntent = { defaultChoice: { source: 'node' }, byProvider: {} };
    expect(chatCredentialChoice(intent, provider)).toEqual({ source: 'auto' });
    const selected = withChatCredentialChoice(intent, provider, { source: 'member' });
    expect(chatCredentialChoice(selected, provider)).toEqual({ source: 'member' });
    expect(chatCredentialChoice(selected, 'anthropic')).toEqual({ source: 'node' });
    expect(chatCredentialChoice(selected, 'openai')).toEqual({ source: 'node' });
    expect(ChatCredentialIntentSchema.parse(selected)).toEqual(selected);
  });

  it('offers every measured Grok and Kimi model with the efforts its provider accepts', () => {
    const grokModels = LAUNCH_MODEL_CATALOG.filter(entry => entry.provider === 'grok');
    expect(grokModels.map(entry => [entry.model, entry.efforts])).toEqual([
      ['grok-4.7', ['low', 'medium', 'high', 'xhigh']],
      ['grok-4.6', ['low', 'medium', 'high', 'xhigh']],
      ['grok-4.5', ['low', 'medium', 'high']],
      ['grok-4.3', ['low', 'medium']],
      // xAI refuses reasoning effort on the 4.20 pair.
      ['grok-4.20-0309-reasoning', []],
      ['grok-4.20-0309-non-reasoning', []],
    ]);
    for (const entry of grokModels) {
      expect(entry.agentTool).toBe('codex');
      expect(chatCredentialProviderForModel(entry.model)).toBe('grok');
    }
    const kimiModels = LAUNCH_MODEL_CATALOG.filter(entry => entry.provider === 'moonshot');
    expect(kimiModels.map(entry => entry.model)).toEqual([
      'kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3', 'kimi-k2.7-code', 'kimi-k2.7-code-highspeed', 'kimi-k2.6',
    ]);
    for (const entry of kimiModels) {
      expect(entry).toMatchObject({ agentTool: 'claude-code', efforts: entry.model === 'kimi-k3.1-pro' ? ['low', 'high', 'max'] : ['low', 'medium', 'high', 'xhigh'] });
      expect(chatCredentialProviderForModel(entry.model)).toBe('kimi');
    }
    expect(CredentialProviderNameSchema.parse('grok')).toBe('grok');
    expect(CredentialProviderNameSchema.parse('groq')).toBe('groq');
    expect(launchModel('openai/gpt-oss-120b')).toBeUndefined();
    expect(storedLaunchModel('openai/gpt-oss-120b')?.provider).toBe('groq');
    expect(chatCredentialProviderForModel('openai/gpt-oss-120b')).toBe('groq');
  });

  it('offers what Claude Code takes for every Claude model', () => {
    // Asked of Claude Code 2.1.322 for each of them: it lists xhigh and sends it on. It does not know ultra.
    for (const entry of LAUNCH_MODEL_CATALOG.filter(entry => entry.provider === 'anthropic')) {
      // Haiku 4.5 has no levels, by Anthropic's own page.
      expect(entry.efforts, entry.model).toEqual(entry.model === 'claude-haiku-4-5-20251001' ? [] : ['low', 'medium', 'high', 'xhigh', 'max']);
    }
  });

  it('offers the levels Codex 0.177.4 lists for every GPT model, and never `persistent`', () => {
    const upToMax = ['low', 'medium', 'high', 'xhigh', 'max'];
    expect(Object.fromEntries(LAUNCH_MODEL_CATALOG.filter(entry => entry.provider === 'openai').map(entry => [entry.model, entry.efforts]))).toEqual({
      'gpt-6.3-astra': [...upToMax, 'ultra'], 'gpt-6.2-astra': [...upToMax, 'ultra'], 'gpt-6.2-sol': [...upToMax, 'ultra'],
      'gpt-6-astra': [...upToMax, 'ultra'], 'gpt-6.1-sol': [...upToMax, 'ultra'], 'gpt-6.1-terra': [...upToMax, 'ultra'],
      'gpt-6-sol': [...upToMax, 'ultra'], 'gpt-6-luna': upToMax, 'gpt-5.6-luna': upToMax,
    });
  });

  it('no longer offers a retired model, and knows an offered one that replaces it on the same tool', () => {
    for (const [retired, by] of [['gpt-5.6-sol', 'gpt-6.2-sol'], ['gpt-5.6-terra', 'gpt-6.1-terra']] as const) {
      expect(launchModel(retired)).toBeUndefined();
      expect(storedLaunchModel(retired)?.replacedBy).toBe(by);
      expect(launchModel(by)?.agentTool).toBe(storedLaunchModel(retired)?.agentTool);
    }
  });

  it('runs a saved level the model has lost on the closest one below, and leaves every other alone', () => {
    expect(fitLaunchModelEffort('kimi-k3.1-pro', 'medium')).toBe('low');
    expect(fitLaunchModelEffort('kimi-k3.1-pro', 'xhigh')).toBe('high');
    expect(fitLaunchModelEffort('grok-4.5', 'xhigh')).toBe('high');
    expect(fitLaunchModelEffort('grok-4.3', 'high')).toBe('medium');
    expect(fitLaunchModelEffort('claude-haiku-4-5-20251001', 'high')).toBeNull();
    expect(fitLaunchModelEffort('gpt-5.6-sol', 'max')).toBe('max');
    expect(fitLaunchModelEffort('grok-4.5', null)).toBeNull();
    expect(fitLaunchModelEffort('a-model-nobody-lists', 'ultra')).toBe('ultra');
  });

  it('names the company of every model, also of one it no longer lists, and never by the agent tool', () => {
    for (const entry of LAUNCH_MODEL_CATALOG) {
      expect(launchModelProvider(entry.model), entry.model).toBe(entry.provider);
      // An unlisted id goes by its family, so a family may not have two companies.
      expect(launchModelProvider(`${entry.model.split('-')[0]}-unlisted`), entry.model).toBe(entry.provider);
    }
    // Recorded on real sessions, and gone from the catalog.
    expect(launchModelProvider('kimi-k2-thinking')).toBe('moonshot');
    expect(launchModelProvider('gpt-5-codex')).toBe('openai');
    expect(launchModelProvider('openai/gpt-oss-120b')).toBe('groq');
    for (const unknown of ['sonnet', 'a-model-nobody-lists', '', null, undefined]) expect(launchModelProvider(unknown)).toBeNull();
    // Showing a model is a guess. Paying for one is not.
    expect(chatCredentialProviderForModel('kimi-k2-thinking')).toBeNull();
  });

  it('derives credential providers from catalog models and never accepts a client provider override', () => {
    expect(chatCredentialProviderForModel('gpt-6.1-sol')).toBe('openai');
    expect(chatCredentialProviderForModel('unknown-model')).toBeNull();
    const update = {
      model: 'gpt-6.1-sol', reasoningEffort: 'xhigh',
      credentialSelection: { source: 'space', credentialId: PIN_B },
      expectedConfigRevision: 3, clientMutationId: 'switch-1',
    };
    expect(SetChatModelInputSchema.parse(update)).toEqual(update);
    expect(SetChatModelInputSchema.safeParse({ ...update, provider: 'anthropic' }).success).toBe(false);
    expect(SetChatModelInputSchema.safeParse({ ...update, reasoningEffort: 'invented' }).success).toBe(false);
    expect(SetChatModelInputSchema.safeParse({ ...update, expectedConfigRevision: 0 }).success).toBe(false);
    const { expectedConfigRevision: _revision, ...unfencedMutation } = update;
    expect(SetChatModelInputSchema.safeParse(unfencedMutation).success).toBe(false);
    expect(SetChatModelInputSchema.parse({ model: 'gpt-6.1-sol' })).toEqual({ model: 'gpt-6.1-sol' });
    expect(SetChatCredentialsInputSchema.safeParse({ credentialSelection: { source: 'node', credentialId: PIN_B } }).success).toBe(false);
  });

  it('accepts corrected text snapshots with item attribution without changing legacy text parts', () => {
    const base = { seq: 1, kind: 'text', createdAt: '2026-10-10T00:00:00.000Z' };
    expect(MessagePartSchema.parse({ ...base, payload: { text: 'legacy' } }).payload).toEqual({ text: 'legacy' });
    const corrected = { text: 'final text', itemId: 'item-1', operation: 'replace', revision: 2, phase: 'final' };
    expect(MessagePartSchema.parse({ ...base, payload: corrected }).payload).toEqual(corrected);
  });

  it('keeps current and desired configurations separate and refuses private launch evidence', () => {
    const state = {
      schemaVersion: 1, configRevision: 4, pendingForNextClaim: true,
      activeTurn: {
        turnId: PIN_A, configRevision: 3, generation: 2,
        model: 'gpt-6.1-sol', provider: 'openai', agentTool: 'codex',
        reasoningEffort: 'xhigh', status: 'running',
        credential: { provider: 'openai', source: 'member', resolutionReason: 'member' },
      },
      runtime: { generation: 2, phase: 'running', continuity: 'portable_verified', observedAt: null },
    };
    expect(ChatRuntimeStateSchema.parse(state)).toEqual(state);
    expect(ChatRuntimeStateSchema.safeParse({ ...state, nativeSessionId: 'thread-id' }).success).toBe(false);
    expect(ChatRuntimeStateSchema.safeParse({ ...state, activeTurn: { ...state.activeTurn, env: { OPENAI_API_KEY: 'secret' } } }).success).toBe(false);
    expect(ChatRuntimeStateSchema.safeParse({ ...state, runtime: { ...state.runtime, storagePath: '/private/home' } }).success).toBe(false);
  });
});
