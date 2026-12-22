/**
 * THE SAVED-LOGINS PORT: Settings, Secure vault (migration 466).
 *
 * Four requests to the server's own route, not catalog operations: a password never enters the
 * catalog's body or audit path (server saved-logins/route.ts). Nothing here ever RETURNS a password;
 * there is no request that could ask for one. What is typed goes out once, in `save`, and is kept in
 * no store, URL or log.
 */
import type { SavedLoginList, SavedLoginView, SavedLoginVisibility } from '@tm8/contract';
import type { HttpClient } from '../data/real/http';

export interface SavedLoginFields {
  site: string;
  username: string;
  password: string;
  label?: string;
  visibility?: SavedLoginVisibility;
  /** An authenticator setup key. Left out, the one already saved stays. */
  codeKey?: string;
}

export interface SavedLoginsPort {
  list(): Promise<SavedLoginList>;
  /** Adds a login, or saves a new password over your own one for the same site and username. */
  save(fields: SavedLoginFields): Promise<SavedLoginView>;
  update(id: string, change: { label?: string; visibility?: SavedLoginVisibility; forgetCodeKey?: true }): Promise<SavedLoginView>;
  remove(id: string): Promise<void>;
}

export function createSavedLoginsPort(http: Pick<HttpClient, 'callPath'>, spaceId: string): SavedLoginsPort {
  const all = `/v2/spaces/${encodeURIComponent(spaceId)}/saved-logins`;
  const one = (id: string) => `/v2/saved-logins/${encodeURIComponent(id)}`;
  return {
    list: () => http.callPath('GET', all),
    save: (fields) => http.callPath('POST', all, { body: fields }),
    update: (id, change) => http.callPath('PATCH', one(id), { body: change }),
    remove: async (id) => { await http.callPath('DELETE', one(id)); },
  };
}
