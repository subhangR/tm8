import * as z from 'zod';

const sessionSchema = z.object({
  sessionId: z.string().uuid(), kind: z.enum(['browser', 'cli']),
  spaceId: z.string().uuid().nullable().optional(),
  // The database sends an offset (+00:00) here, not Z.
  expiresAt: z.string().datetime({ offset: true }),
});
const identitySchema = z.object({ authKind: z.literal('bearer'),
  account: z.object({ identityId: z.string().min(1).max(200), username: z.string() }), session: sessionSchema });
const spaceSchema = z.object({ id: z.string().uuid(), name: z.string(),
  description: z.string().nullish(), memberCount: z.number().nullish() });
/** Starting an agent is refused for reasons the person can fix, such as a missing key, so these refusals keep the server's sentence. */
const LAUNCH_PATHS = ['/v2/execution/spawn', '/v2/chats'];
/** One short line of server text, without folders or anything shaped like a key. */
export const sentence = (value: unknown) => typeof value !== 'string' ? undefined : value.replace(/(^|[\s'"(])\/[\w.@-]+(\/[\w.@-]+)+/g, '$1(path)')
  .replace(/\b(sk-|xai-|gsk_|gh[pousr]_|github_pat_|tm8[a-z]_|AKIA|AIza)[\w-]{8,}/g, '(hidden)').replace(/\b(bearer\s+)\S+/gi, '$1(hidden)').replace(/\b(?=[\w.+=-]*\d)(?=[\w.+=-]*[a-z])(?![0-9a-f]{8}-[0-9a-f]{4}-)[\w.+=-]{32,}/gi, '(hidden)').replace(/\s+/g, ' ').trim().slice(0, 300) || undefined;
const PASSWORD_REASONS = ['space_password_required', 'space_password_rejected'] as const;
export type Connection = { token: string; identityId: string; spaceId: string; spaceName: string;
  clientId: string; expiresAt: string; grantId?: string;
  /** The sign-in made on the connect page. Only its id is kept: ending it also ends this space session. */
  parentSessionId?: string;
  /** The person ticked the box that lets agents work without asking. */
  fullAccess?: boolean };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly reason?: string) {
    super(status === 401 ? 'Your Sadhan session has expired. Reconnect Sadhan.' :
      status === 403 && code === 'folder_not_allowed' ? 'Your Sadhan account has no server folder for projects. Ask the server admin to grant one.' :
      status === 403 ? 'Sadhan refused access. Check your space membership or space password.' :
      status === 409 && code === 'not_allowed_now' ? 'Sadhan did not allow this in the current state of the item. Nothing was changed.' :
      status === 409 ? 'This item changed. Read its latest version before retrying.' :
      status === 404 ? 'This item is unavailable in the connected space.' :
      // Codes with a space are our own sentences, never text from the server.
      status === 400 && code.includes(' ') ? code :
      status === 429 ? 'Too many requests. Please try again shortly.' : 'Sadhan could not complete this request.');
  }
}

/** Fixed first-party origin; credentials never follow redirects or enter tool output. */
export class Api {
  constructor(readonly origin: string, private readonly fetcher: typeof fetch = fetch) {}
  async request(path: string, token?: string, method = 'GET', body?: unknown): Promise<any> {
    if (!path.startsWith('/v2/') || new URL(path, this.origin).origin !== this.origin) throw new Error('Invalid API path');
    const ask = () => this.fetcher(new URL(path, this.origin), {
      method, redirect: 'error', signal: AbortSignal.timeout(LAUNCH_PATHS.includes(path) ? 60000 : path.endsWith('/launch/suggest') ? 30000 : 20000),
      headers: { accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    let response = await ask();
    // A busy server sheds reads for a moment. One more try is safe for a read and saves the person a failed tool.
    if (response.status === 503 && method === 'GET') {
      await response.body?.cancel(); await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 500));
      response = await ask();
    }
    if (!response.ok) {
      let code = 'request_refused';
      if (LAUNCH_PATHS.includes(path) && response.status < 500 && response.status !== 401) {
        throw new ApiError(response.status, code, sentence((await response.json().catch(() => null))?.error?.message));
      }
      // Keep only the two refusals the consent page can act on; nothing else from the body is used.
      if (response.status === 403 && path === '/v2/auth/space/enter') {
        const reason = (await response.json().catch(() => null))?.error?.details?.reason;
        if (PASSWORD_REASONS.includes(reason)) code = reason;
      } else if (response.status === 403) {
        const reason = (await response.json().catch(() => null))?.error?.details?.reason;
        if (reason === 'path_grant_required' || reason === 'project_roots_unset') code = 'folder_not_allowed';
      } else if (response.status === 409) {
        // Tell a stale version from a rule of the item itself; the server's own text is still not passed on.
        const upstream = (await response.json().catch(() => null))?.error?.code;
        if (upstream === 'invariant_violation') code = 'not_allowed_now';
      } else await response.body?.cancel();
      throw new ApiError(response.status, code);
    }
    // Limit the body before decoding; upstream content is untrusted too.
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError(502, 'empty_response');
    const chunks: Uint8Array[] = []; let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.length;
      if (bytes > 2_000_000) { await reader.cancel(); throw new ApiError(502, 'response_too_large'); }
      chunks.push(value);
    }
    const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!json || typeof json !== 'object' || !('data' in json)) throw new ApiError(502, 'invalid_response');
    return json.data;
  }
  /** Sends file bytes to an upload slot this connection just opened. */
  async upload(path: string, token: string, uploadToken: string | undefined, bytes: Uint8Array): Promise<void> {
    const response = await this.fetcher(new URL(path, this.origin), { method: 'PUT', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream', ...(uploadToken ? { 'x-tm8-upload-token': uploadToken } : {}) }, body: new Uint8Array(bytes) });
    await response.body?.cancel();
    if (!response.ok) throw new ApiError(response.status, 'upload_refused');
  }
  /** Reads a small text file. The size is checked while reading, not trusted from a header. */
  async download(path: string, token: string): Promise<string> {
    const response = await this.fetcher(new URL(path, this.origin), { redirect: 'error', signal: AbortSignal.timeout(60000), headers: { authorization: `Bearer ${token}` } });
    if (!response.ok || !response.body) { await response.body?.cancel(); throw new ApiError(response.ok ? 502 : response.status, 'download_refused'); }
    const chunks: Uint8Array[] = []; let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > 2_000_000) throw new ApiError(400, 'This file is too large to read here. Open it in Sadhan.');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  async identity(token: string) { return identitySchema.parse(await this.request('/v2/auth/session', token)); }
  async login(username: string, password: string) {
    const result = z.object({ token: z.string().startsWith('tm8s_') }).parse(await this.request('/v2/auth/login', undefined, 'POST', {
      username, password, kind: 'browser', label: 'Sadhan assistant connection',
    }));
    return { token: result.token, identity: await this.identity(result.token) };
  }
  async spaces(token: string, cursor?: string) {
    // spaces.list is an ARRAY in the v2 contract, unlike collections.query.
    // Page the chooser locally; do not invent upstream cursor/limit parameters.
    if (cursor !== undefined && !/^\d{1,8}$/.test(cursor)) throw new ApiError(400, 'invalid_cursor');
    const offset = cursor === undefined ? 0 : Number(cursor);
    const spaces = z.array(spaceSchema).parse(await this.request('/v2/spaces', token));
    return { items: spaces.slice(offset, offset + 100), nextCursor: offset + 100 < spaces.length ? String(offset + 100) : null };
  }
  async enter(token: string, spaceId: string, spacePassword?: string) {
    return z.object({ token: z.string().startsWith('tm8s_'), spaceId: z.string().uuid(), session: sessionSchema }).parse(
      await this.request('/v2/auth/space/enter', token, 'POST', {
        spaceId, ...(spacePassword ? { spacePassword } : {}), label: 'Sadhan assistant connection',
      }));
  }
  async verify(connection: Connection): Promise<void> {
    const current = await this.identity(connection.token);
    if (current.account.identityId !== connection.identityId || current.session.spaceId !== connection.spaceId ||
      Date.parse(current.session.expiresAt) <= Date.now() || Date.parse(connection.expiresAt) <= Date.now()) {
      throw new ApiError(401, 'connection_expired');
    }
    // Membership is checked again by the API, not frozen in the OAuth grant.
    await this.request(`/v2/spaces/${connection.spaceId}`, connection.token);
  }
  async logout(token: string, sessionId?: string) { await this.request('/v2/auth/logout', token, 'POST', sessionId ? { sessionId } : {}); }
  /** End the Sadhan side of a connection. Sadhan ends a space session together with the sign-in it came from. */
  async end(connection: Connection): Promise<void> { await this.logout(connection.token, connection.parentSessionId); }
}
