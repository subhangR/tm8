import { getOperation } from '@tm8/contract';
import { describe, expect, it } from 'vitest';

import { assertPersonRequest } from '../src/http/person-only.js';
import type { RequestIdentity } from '../src/http/types.js';

const person: RequestIdentity = { kind: 'bearer', authKind: 'cli', identityId: 'i' };
const toolRun: RequestIdentity = { ...person, workSessionId: 'w' };
const agent: RequestIdentity = { ...toolRun, authKind: 'agent' };
const refused = (identity: RequestIdentity, name: Parameters<typeof getOperation>[0]) => {
  try { assertPersonRequest(identity, getOperation(name)); return false; } catch { return true; }
};

describe('what a tool run may not do as the person who ran it', () => {
  it('refuses changes to keys, members and invites, and merging, and leaves the person alone', () => {
    for (const name of ['mcp.tokens.create', 'spaces.invites.create', 'spaces.members.updateRole', 'credentials.space.create', 'tools.secrets.bind', 'tracking.pr.merge'] as const) {
      expect(refused(toolRun, name), name).toBe(true);
      expect(refused(person, name), name).toBe(false);
    }
  });
  it('refuses answers in forms, which an agent gives in its own name', () => {
    for (const name of ['forms.responses.save', 'forms.responses.submit', 'forms.responses.discard'] as const) {
      expect([refused(toolRun, name), refused(person, name), refused(agent, name)], name).toEqual([true, false, false]);
    }
  });
  it('leaves ordinary work and reads alone', () => {
    for (const name of ['entities.create', 'messages.post', 'tools.run', 'execution.spawn', 'mcp.tokens.list', 'entities.markSeen', 'forms.create', 'forms.responses.get'] as const) expect(refused(toolRun, name), name).toBe(false);
  });
  it('lets only a person change a password', () => {
    expect([refused(person, 'auth.password.change'), refused(toolRun, 'auth.password.change'), refused(agent, 'auth.password.change')]).toEqual([false, true, true]);
    expect(refused({ kind: 'anonymous' }, 'auth.password.change'), 'the handler asks for sign-in').toBe(false);
  });
});
