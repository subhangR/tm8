import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { bearerAuthChallengeResponse, createMcpHandler, OAuthError, OAuthErrorCode, verifyBearerToken, type AuthInfo } from '@modelcontextprotocol/server';
import { Api, ApiError, type Connection } from './api.js';
import type { Config } from './config.js';
import { Store } from './store.js';
import { createProvider, MCP_PATH, READ, SCOPES } from './provider.js';
import { addInteractions } from './interactions.js';
import { createTools } from './tools.js';
import { docs } from './docs.js';
import { log } from './log.js';
import { privacy } from './privacy.js';
import { terms } from './terms.js';

/** Sadhan could not be asked whether the connection is still valid. Access is refused, but the sign-in is kept. */
class Unavailable extends Error {}

export function createApp(config: Config, store: Store, api = new Api(config.upstream)) {
  store.onEnded = async payload => {
    const connection = payload as unknown as Connection;
    log('connection_ended', connection.grantId);
    await api.end(connection);
  };
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    if (req.get('host') !== new URL(config.origin).host) { res.status(421).end(); return; }
    res.set({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); next();
  });
  app.use(rateLimit({ windowMs: 60000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use('/connect/reg', rateLimit({ windowMs: 3600000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false }));
  app.use('/connect/interaction', rateLimit({ windowMs: 60000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false }));
  const provider = createProvider(config, store, api);
  const resource = `${config.origin}${MCP_PATH}`;
  const metadataPath = '/.well-known/oauth-protected-resource/sadhan/mcp';
  const metadata = { resource, authorization_servers: [`${config.origin}/connect`],
    scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: 'Sadhan' };
  for (const path of [metadataPath, '/.well-known/oauth-protected-resource']) {
    app.get(path, (_req, res) => res.set('access-control-allow-origin', '*').json(metadata));
  }
  app.get('/.well-known/oauth-authorization-server/connect', (_req, res) => {
    res.set('access-control-allow-origin', '*').json({ issuer: `${config.origin}/connect`,
      authorization_endpoint: `${config.origin}/connect/auth`, token_endpoint: `${config.origin}/connect/token`,
      registration_endpoint: `${config.origin}/connect/reg`, revocation_endpoint: `${config.origin}/connect/token/revocation`,
      jwks_uri: `${config.origin}/connect/jwks`, response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'], scopes_supported: SCOPES,
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
      authorization_response_iss_parameter_supported: true,
    });
  });
  const verifyAccessToken = async (raw: string): Promise<AuthInfo> => {
    const invalid = () => new OAuthError(OAuthErrorCode.InvalidToken, 'Reconnect Sadhan.');
    try {
      const token = await provider.AccessToken.find(raw);
      if (!token || token.isExpired || token.aud !== resource || !token.accountId || !token.grantId) throw invalid();
      const grant = await provider.Grant.find(token.grantId);
      const connection = await store.get<Connection>('Connection', token.grantId);
      if (!grant || grant.accountId !== token.accountId || grant.clientId !== token.clientId ||
        !connection || connection.identityId !== token.accountId || connection.clientId !== token.clientId || connection.grantId !== token.grantId) throw invalid();
      await api.verify(connection);
      return { token: raw, clientId: token.clientId!, scopes: token.scope?.split(' ') ?? [], expiresAt: token.exp,
        resource: new URL(resource), extra: { connectionId: token.grantId } };
    } catch (error) {
      if (error instanceof OAuthError || (error instanceof ApiError && [401, 403, 404].includes(error.status))) throw invalid();
      // Calling a busy or restarting server an invalid sign-in makes assistants drop a good connection.
      throw new Unavailable();
    }
  };
  const bearer = { verifier: { verifyAccessToken }, requiredScopes: [READ],
    expectedResource: new URL(resource), resourceMetadataUrl: new URL(metadataPath, config.origin).href };
  // The library's own middleware has no answer for "try again later": it would send 500.
  const auth: express.RequestHandler = async (req, res, next) => {
    try { (req as { auth?: AuthInfo }).auth = await verifyBearerToken(req.headers.authorization, bearer); } catch (error) {
      if (error instanceof Unavailable) {
        log('sadhan_unavailable');
        res.status(503).set('retry-after', '5').json({ error: 'temporarily_unavailable',
          error_description: 'Sadhan is busy or restarting. You are still connected. Try again shortly.' });
        return;
      }
      const refused = bearerAuthChallengeResponse(error, bearer);
      refused.headers.forEach((value, name) => res.set(name, value));
      res.status(refused.status).send(await refused.text());
      return;
    }
    next();
  };
  const handler = toNodeHandler(createMcpHandler(async ({ authInfo }) => {
    const id = authInfo?.extra?.connectionId;
    if (typeof id !== 'string') throw new Error('Missing connection');
    const connection = await store.get<Connection>('Connection', id);
    if (!connection) throw new Error('Expired connection');
    return createTools(api, connection, authInfo!.scopes);
  }));
  const challenge = `Bearer resource_metadata="${config.origin}${metadataPath}", scope="${SCOPES.join(' ')}"`;
  app.all(MCP_PATH, (req, res, next) => {
    if (req.headers.origin && req.headers.origin !== config.origin) { res.status(403).end(); return; }
    if (!req.headers.authorization) {
      res.status(401).set('www-authenticate', challenge)
        .json({ error: 'invalid_token', error_description: 'Connect Sadhan to sign in.' }); return;
    }
    // The library's challenge names only the scope it requires. A person signing in again after an expired
    // connection would then be offered read access alone, so every 401 asks for the full set.
    const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => typeof res;
    res.writeHead = ((...args: unknown[]) => {
      if (args[0] === 401) res.setHeader('www-authenticate', `${challenge}, error="invalid_token"`);
      return writeHead(...args);
    }) as typeof res.writeHead;
    next();
  }, auth, express.json({ limit: '128kb' }), (req, res) => void handler(req, res, req.body));
  addInteractions(app, provider, store, api, config);
  // The plugin directory lists the guide with the full stop that followed it in the README.
  app.get('/connect/docs.', (_req, res) => { res.redirect(301, '/connect/docs'); });
  // ChatGPT's plugin directory proves who runs this server by reading its token here, as plain text.
  app.get('/.well-known/openai-apps-challenge', (_req, res) => {
    if (!config.openaiChallenge) { res.status(404).type('text/plain').send('Not found'); return; }
    res.set({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).type('text/plain').send(config.openaiChallenge);
  });
  for (const [path, html] of [['/connect/privacy', privacy], ['/connect/terms', terms], ['/connect/docs', docs]] as const) {
    app.get(path, (_req, res) => res.set({ 'content-security-policy': "default-src 'none'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      'referrer-policy': 'no-referrer' }).type('html').send(html));
  }
  app.use('/connect', provider.callback());
  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    // Do not log request bodies, cookies, credentials, or provider error dumps.
    const status = error && typeof error === 'object' && 'status' in error && error.status === 413 ? 413 : 500;
    res.status(status).json({ error: status === 413 ? 'request_too_large' : 'request_failed' });
  });
  return { app, provider, verifyAccessToken };
}
