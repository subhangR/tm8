import { describe, expect, it } from 'vitest';
import type { CredentialsSpacePolicyView, CredentialsSpaceReadinessView, CredentialsStatusView } from '@tm8/contract';
import { makerLogins } from './maker-logins';

type Status = 'active' | 'stale' | 'revoked' | 'unavailable' | null;
const mine = (rows: Record<string, [boolean, Status]>) => ({
  providers: Object.entries(rows).map(([provider, [connected, status]]) => ({ provider, connected, status })),
  gitCredentialStore: 'present',
}) as unknown as CredentialsStatusView;
const space = (openai: { ready?: boolean; activeCredentials?: number }) => ({
  canLaunch: { providers: { anthropic: { ready: false, activeCredentials: 0 }, openai: { ready: false, activeCredentials: 0, ...openai } } },
}) as unknown as CredentialsSpaceReadinessView;
const policy = (openai: string[] | null, allowNode: boolean | null = null) => ({
  providers: [{ provider: 'openai', allowedSources: openai }],
  node: [{ provider: 'openai', allowNode }],
}) as unknown as CredentialsSpacePolicyView;

describe('who a person can run a model of', () => {
  it('says so for the makers that take only the person’s own login', () => {
    expect(makerLogins(mine({
      kimi: [true, 'active'], grok: [false, null], deepseek: [false, 'revoked'], antigravity: [false, 'unavailable'], groq: [false, 'stale'],
    }), null, null)).toEqual({ kimi: 'ready', grok: 'none', deepseek: 'none', antigravity: 'no tool' });
  });

  it('OpenAI: none only when every way is closed', () => {
    const nobody = mine({ openai: [false, null] });
    expect(makerLogins(nobody, space({}), policy(['member', 'space'])).openai).toBe('none');
    expect(makerLogins(nobody, space({}), policy(null, false)).openai).toBe('none');
    // The server may have a login of its own. Nobody here can see it, so nobody says there is none.
    expect(makerLogins(nobody, space({}), policy(null)).openai).toBeUndefined();
    // A login of the space that is no default can be picked.
    expect(makerLogins(nobody, space({ activeCredentials: 1 }), policy(['space'])).openai).toBeUndefined();
    expect(makerLogins(nobody, space({ ready: true }), policy(['space'])).openai).toBe('ready');
  });

  it('an own login the space does not allow is not a way', () => {
    const own = mine({ openai: [true, 'active'] });
    expect(makerLogins(own, space({}), policy(null)).openai).toBe('ready');
    expect(makerLogins(own, space({}), policy(['space'])).openai).toBe('none');
  });

  it('a question that was not answered is no answer', () => {
    expect(makerLogins(null, null, null)).toEqual({});
    expect(makerLogins(mine({ openai: [false, null] }), null, policy(['space']))).toEqual({});
  });
});
