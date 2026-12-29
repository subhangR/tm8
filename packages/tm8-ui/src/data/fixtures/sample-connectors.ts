/**
 * THE CONNECTORS OF THE SAMPLE SPACE: one that is ready, one that has to be connected
 * again, one that waits for an admin. So the list behind ＋ in a chat, and in the start
 * of an agent, can be looked at without a server.
 *
 * The space switches none on by itself, so a chat's box says nothing about connectors
 * until somebody turns one on. What a chat was given holds as long as the page is open.
 * Nothing can be connected here, and whoever tries is told that this is sample data.
 */
import { ada } from '../../fixtures/actors';
import { McpUiError } from '../../mcp/errors';
import type { McpAccount, McpCatalog, McpPort, McpSelection, McpServer } from '../../mcp/port';

const account = (id: string, over: Partial<McpAccount> = {}): McpAccount => ({
  id, label: 'ada@example.com', ownerId: ada.id, ownerLabel: 'You', canUse: true, canManage: true,
  status: 'connected', sharing: 'private', scope: 'member', ...over,
});

const connector = (id: string, title: string, description: string, over: Partial<McpServer> = {}): McpServer => ({
  id, version: 1, title, description, transport: 'http', url: `https://${id}.example/mcp`, auth: 'oauth',
  approved: true, enabled: true, canApprove: true, canManage: true, canAttach: true, accounts: [], ...over,
});

const CATALOG: McpCatalog = {
  canRegister: true,
  canAttach: true,
  defaults: [],
  servers: [
    connector('conn-mail', 'Gmail', 'Reads and sends mail', { accounts: [account('conn-mail-ada')] }),
    connector('conn-figma', 'Figma', 'Reads drawings and their comments', {
      accounts: [account('conn-figma-ada', { canUse: false, status: 'needs_reconnect' })],
    }),
    // The server takes `canAttach` back as long as nobody approved it.
    connector('conn-linear', 'Linear', 'Reads and writes issues', { approved: false, canAttach: false }),
  ],
};

export function sampleConnectors(): McpPort {
  const chosen = new Map<string, McpSelection[]>();
  const refuse = (): Promise<never> => Promise.reject(new McpUiError('This is sample data, so nothing can be connected here.'));
  return {
    catalog: async () => structuredClone(CATALOG),
    chatSelections: async (chatId) => chosen.get(chatId) ?? null,
    setChatSelections: async (chatId, value) => {
      if (value) chosen.set(chatId, value);
      else chosen.delete(chatId);
      return value;
    },
    catalogEntries: async () => [],
    members: async () => [{ id: ada.id, label: ada.displayName }],
    addFromCatalog: refuse,
    request: refuse,
    patch: refuse,
    register: refuse,
    update: refuse,
    remove: refuse,
    importConfig: refuse,
    importMany: refuse,
    attach: refuse,
    detach: refuse,
    test: refuse,
    createKey: refuse,
    rotateKey: refuse,
    startOAuth: refuse,
    share: refuse,
    revoke: refuse,
  };
}
