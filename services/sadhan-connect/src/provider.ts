import Provider, { errors, interactionPolicy, type Configuration } from 'oidc-provider';
import type { Config } from './config.js';
import type { Store } from './store.js';
import type { Api, Connection } from './api.js';

export const READ = 'sadhan:read';
export const WRITE = 'sadhan:write';
/** Run agents and chats, and change the instructions agents follow. Off unless the person ticks it. */
export const AGENTS = 'sadhan:agents';
export const SCOPES = [READ, WRITE, AGENTS];
export const MCP_PATH = '/sadhan/mcp';

export function createProvider(config: Config, store: Store, api: Api): Provider {
  const resource = `${config.origin}${MCP_PATH}`;
  const policy = interactionPolicy.base();
  // A previous client's SSO session must never choose a space or approve access.
  policy.get('login')!.checks.add(new interactionPolicy.Check('sadhan_connection',
    'Choose a Sadhan space for this connection', ctx => !ctx.oidc.result?.login));
  const configuration: Configuration = {
    adapter: store.adapter(), jwks: config.jwks, cookies: { keys: config.cookieKeys },
    responseTypes: ['code'], clientAuthMethods: ['none', 'client_secret_post', 'client_secret_basic'],
    clientBasedCORS: (_ctx, origin, client) => origin === config.origin || (client.redirectUris ?? []).some(uri => new URL(uri).origin === origin),
    pkce: { required: () => true },
    // Clients such as Claude Code send the resource scopes when they register.
    scopes: ['openid', 'offline_access', ...SCOPES],
    features: {
      devInteractions: { enabled: false }, registration: { enabled: true, initialAccessToken: false },
      registrationManagement: { enabled: false }, revocation: { enabled: true,
        allowedPolicy: (_ctx, client, token) => client.clientId === token.clientId },
      userinfo: { enabled: false }, rpInitiatedLogout: { enabled: false },
      resourceIndicators: { enabled: true,
        defaultResource: async () => resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx, indicator) => {
          if (indicator !== resource) throw new errors.InvalidTarget('Unknown Sadhan resource');
          return { scope: SCOPES.join(' '), audience: resource, accessTokenTTL: 900, accessTokenFormat: 'opaque' };
        },
      },
    },
    // A validator runs even when the custom property is omitted. No client-
    // supplied URLs are fetched (JWKS, sector documents or request objects).
    extraClientMetadata: { properties: ['sadhan_client'], validator: (_ctx, _key, _value, metadata) => {
      for (const field of ['jwks_uri', 'sector_identifier_uri', 'request_uris', 'initiate_login_uri']) {
        if (metadata[field]) throw new errors.InvalidClientMetadata(`${field} is not supported`);
      }
      if (!metadata.redirect_uris?.length || metadata.redirect_uris.length > 8) {
        throw new errors.InvalidClientMetadata('Register between one and eight redirect URIs');
      }
      for (const redirect of metadata.redirect_uris) {
        const url = new URL(redirect);
        const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
        if (url.username || url.password || url.hash ||
          !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))) {
          throw new errors.InvalidClientMetadata('Redirect URI must use HTTPS or a local desktop callback');
        }
      }
      if (metadata.grant_types?.some(type => !['authorization_code', 'refresh_token'].includes(type))) {
        throw new errors.InvalidClientMetadata('Only authorization code and refresh grants are supported');
      }
    } },
    interactions: { policy, url: (_ctx, interaction) => `/connect/interaction/${interaction.uid}` },
    async findAccount(_ctx, id) {
      const account = await store.get('Account', id);
      if (!account) return undefined;
      return { accountId: id, claims: async () => ({ sub: id }) };
    },
    async issueRefreshToken(ctx, client, token) {
      if (!client.grantTypeAllowed('refresh_token') || !token.accountId || !token.grantId) return false;
      const connection = await store.get<Connection>('Connection', token.grantId);
      if (!connection || connection.clientId !== client.clientId || connection.identityId !== token.accountId) return false;
      await api.verify(connection);
      return true;
    },
    // The browser sign-in lasts an hour; a connection must outlive it. Its own limits are the
    // seven-day grant and the Sadhan session, which every call rechecks.
    expiresWithSession: async () => false,
    rotateRefreshToken: true,
    renderError: async ctx => {
      ctx.type = 'html';
      ctx.set('cache-control', 'no-store');
      ctx.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      ctx.body = '<!doctype html><html lang="en"><title>Sadhan connection</title><h1>Connection not completed</h1><p>Return to your assistant and start Connect Sadhan again.</p></html>';
    },
    ttl: { AccessToken: 900, AuthorizationCode: 60, Interaction: 600,
      Grant: 7 * 86400, RefreshToken: 7 * 86400, Session: 3600 },
  };
  const provider = new Provider(`${config.origin}/connect`, configuration);
  provider.proxy = true; // bound to loopback; the supplied nginx config overwrites forwarded headers
  return provider;
}
