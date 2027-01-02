/** A pass for a voice room names a member. Only that person may ask for it, never an agent that works for them. */
import { describe, expect, it } from 'vitest';
import { registerVoiceHandlers } from '../../src/facade/handlers/voice.js';
import type { OperationHandler } from '../../src/facade/registry.js';

const handler = (): OperationHandler => {
  let found: OperationHandler | undefined;
  registerVoiceHandlers({ registerAll: (all: Record<string, OperationHandler>) => { found = all['voice.token.create']; } } as never, {} as never, undefined);
  return found!;
};
const as = (authKind: string | undefined) => ({ identity: { authKind }, params: { id: 'a' } }) as never;

describe('voice.token.create', () => {
  it.each(['agent', 'agent_runtime', 'link', undefined])('refuses a session of the kind %s, before it asks anything else', async (kind) => {
    await expect(handler()(as(kind))).rejects.toMatchObject({ code: 'forbidden' });
  });
  it.each(['browser', 'cli'])('lets a person through (%s), who then hears that no voice server is set up', async (kind) => {
    await expect(handler()(as(kind))).rejects.toMatchObject({ code: 'not_implemented' });
  });
});
