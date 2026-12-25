/**
 * While any Space runs as a system user of its own (TM8_TENANT_USERS), what tm8 would run itself for ANY Space does not
 * run: chats, connectors, voice note transcriptions. And tm8 does not start in that mode while a call from this machine
 * without a login would count as the owner.
 */
import { HarnessRegistry, TenantUsers, useTenantUsers } from '@tm8/execution';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalTranscriber } from '../../src/bridges/runtime/transcribe.js';
import { composeChatHarnessFoundation } from '../../src/chat/compose.js';
import { readTenantUsers } from '../../src/main.js';
import { McpProxy } from '../../src/mcp/proxy.js';

const ACME = '11111111-1111-4111-8111-111111111111', OTHER = '22222222-2222-4222-8222-222222222222';
const tenants = () => new TenantUsers([{ user: 'tm8-t-a1b2c3', uid: 41001, root: '/nowhere/t/tm8-t-a1b2c3', home: '/nowhere/t/tm8-t-a1b2c3/home', spaces: [ACME], socket: '/nowhere/a.sock' }], '/nowhere/t');

describe('with tenants, what tm8 runs itself runs for no Space', () => {
  beforeEach(() => { useTenantUsers(tenants()); });
  afterEach(() => { useTenantUsers(null); });

  it('a chat is refused before anything is prepared, in a Space that is no tenant\'s too', async () => {
    const { resolvePreparedLaunch } = composeChatHarnessFoundation({ nodeId: 'node', registry: new HarnessRegistry([]), db: {} } as never);
    for (const spaceId of [OTHER, ACME]) {
      await expect(resolvePreparedLaunch({ spaceId, chatId: 'c' } as never, {} as never, {} as never))
        .rejects.toMatchObject({ details: { reason: 'tenant_mode_chat_not_in_host' } });
    }
  });

  it('a connector is refused before anybody is asked', async () => {
    let asked = 0;
    const proxy = new McpProxy({
      credentials: {} as never,
      authorize: () => { asked += 1; return Promise.reject(new Error('not asked')); },
      definition: () => { asked += 1; return Promise.reject(new Error('not asked')); },
    });
    await expect(proxy.request({ identityId: 'mia' } as never, 'session', 'server', 'tools/list'))
      .rejects.toMatchObject({ details: { reason: 'tenant_mode_connector_not_in_host' } });
    expect(asked).toBe(0);
  });

  it('a voice note is not given to the transcriber', async () => {
    await expect(createLocalTranscriber('/bin/cat')(Buffer.from('audio'))).rejects.toThrow(/do not run on this server/);
  });
});

describe('without tenants nothing changes', () => {
  it('the connector goes on to ask, as before', async () => {
    let asked = 0;
    const proxy = new McpProxy({ credentials: {} as never, authorize: () => { asked += 1; return Promise.reject(new Error('stop here')); }, definition: () => Promise.reject(new Error('no')) });
    await expect(proxy.request({ identityId: 'mia' } as never, 'session', 'server', 'tools/list')).rejects.toThrow('stop here');
    expect(asked).toBe(1);
  });
});

describe('tm8 does not start with tenants', () => {
  it('while a call without a login from this machine would be the owner', () => {
    expect(() => readTenantUsers({ TM8_TENANT_USERS: '/etc/tm8/tenants.json' }, { hostSockets: '/run/tm8-host/prod-*.sock', dataDir: null, autoOwnerOff: false }))
      .toThrow(/TM8_NODE_MODE=multi or TM8_DISABLE_AUTO_OWNER=1/);
  });

  it('without session hosts', () => {
    expect(() => readTenantUsers({ TM8_TENANT_USERS: '/etc/tm8/tenants.json' }, { hostSockets: undefined, dataDir: null, autoOwnerOff: true }))
      .toThrow(/TM8_SESSION_HOSTS is not/);
  });

  it('and without the setting it reads nothing', () => {
    expect(readTenantUsers({}, { hostSockets: undefined, dataDir: null, autoOwnerOff: false })).toBeNull();
  });
});
