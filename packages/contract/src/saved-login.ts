/**
 * Saved logins (migration 466): the rules the server, the agent browser and the UI must agree on.
 * Pure: no value is stored or logged here.
 */

export type SavedLoginVisibility = 'private' | 'space';
/** What became of one use of a saved login. Never a reason text from the site. */
export type SavedLoginOutcome = 'filled' | 'signed_in' | 'not_signed_in' | 'needs_code' | 'refused';

export interface SavedLoginUse {
  at: string;
  outcome: SavedLoginOutcome;
  /** The person whose agent used it. */
  by: string | null;
  workSessionId: string | null;
  chatId: string | null;
}

/** One saved login as a person may see it. The password is on no type that leaves the server. */
export interface SavedLoginView {
  id: string;
  label: string;
  /** `https://host[:port]`, without a leading `www.` ({@link loginSite}). */
  site: string;
  /** In full to its owner; masked for everyone else. */
  username: string;
  visibility: SavedLoginVisibility;
  /** The server can make this site's two-step codes. */
  hasCodeKey: boolean;
  mine: boolean;
  /** Its owner, or a space admin. */
  canDelete: boolean;
  ownerName: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  /** Newest first. Someone else's shared login lists only the reader's own uses. */
  uses: SavedLoginUse[];
}

export interface SavedLoginList {
  logins: SavedLoginView[];
  /** Agents on this server have a browser that can use a saved login. */
  agentsCanUse: boolean;
}

export const SAVED_LOGIN_LABEL_MAX = 80;
export const SAVED_LOGIN_USERNAME_MAX = 320;
export const SAVED_LOGIN_PASSWORD_MAX = 1024;

const LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?';
/** A name with a dot and a non-numeric ending, so never an IP address or a bare machine name. */
const PUBLIC_HOST = new RegExp(`^(?:${LABEL}\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`);
/** The names the agent browser refuses to open (`isPublicWebHost`), so a login could never be used there. */
const PRIVATE_SUFFIX = /\.(?:localhost|local|internal|test|invalid|onion)$/;

/**
 * The one address a login belongs to, from what a person types or the page a browser is on.
 *
 * EXACT, on purpose: `account.shop.com` is not `shop.com`. A site may hand its subdomains to other
 * people, so filling a password on any of them would hand it over too. `www.` is the single
 * exception: `www.shop.com` and `shop.com` are the same site by convention, and sites redirect
 * between them. https only, because a password sent over http is readable on the way.
 *
 * Null when it is not such an address.
 */
export function loginSite(input: string): string | null {
  const text = input.trim();
  if (text === '' || text.length > 2048) return null;
  let url: URL;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  const host = url.hostname.replace(/\.$/, '');
  if (host.length > 253 || !PUBLIC_HOST.test(host) || PRIVATE_SUFFIX.test(host)) return null;
  // Only when a real name is left: `www.com` is a site of its own.
  const bare = host.startsWith('www.') && host.slice(4).includes('.') ? host.slice(4) : host;
  return `https://${bare}${url.port === '' ? '' : `:${url.port}`}`;
}

/** `shop.com` for `https://shop.com`: how a site is written for a person. */
export const siteName = (site: string): string => site.replace(/^https:\/\//, '');

/** Enough to tell two accounts apart, not enough to use: `t•••h@gmail.com`, `98•••10`. */
export function maskUsername(username: string): string {
  const at = username.lastIndexOf('@');
  const name = at > 0 ? username.slice(0, at) : username;
  const rest = at > 0 ? username.slice(at) : '';
  if (name.length <= 2) return `${name.slice(0, 1)}•••${rest}`;
  if (at < 0 && name.length >= 8) return `${name.slice(0, 2)}•••${name.slice(-2)}`;
  return `${name.slice(0, 1)}•••${name.slice(-1)}${rest}`;
}
