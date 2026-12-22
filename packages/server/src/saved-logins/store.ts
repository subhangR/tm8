/**
 * Saved logins (migration 466): the one module that seals and opens a website password.
 *
 * Who may do what is decided in SQL, under the caller's own claims. Nothing here logs a value, puts
 * one in an error, or returns one to a person: `open` and `code` answer an agent browser's sign-in,
 * and there is no method that shows a saved password to anyone.
 */
import { randomUUID } from 'node:crypto';
import {
  CollabError, SAVED_LOGIN_LABEL_MAX, SAVED_LOGIN_PASSWORD_MAX, SAVED_LOGIN_USERNAME_MAX, loginSite, maskUsername,
  type SavedLoginOutcome, type SavedLoginView, type SavedLoginVisibility,
} from '@tm8/contract';
import type { Db, DbClaims } from '../db/types.js';
import { localKeyProvider, type KeyProvider } from '../credentials/key-provider.js';
import { openSecret, sealSecret } from '../credentials/secret-box.js';
import { currentCode, parseCodeKey } from './code-key.js';

export interface SavedLoginInput {
  /** What the person typed, or the page's address: reduced to its site. */
  site: string;
  username: string;
  password: string;
  label?: string | null;
  visibility?: SavedLoginVisibility | null;
  /** An authenticator setup key. Blank keeps the one already saved. */
  codeKey?: string | null;
}

/** Who last asked the agent for something: its own person, or another member of the space. An outsider is refused in SQL. */
export type Asker = 'launcher' | 'member';

/** A login an agent may use on the page it is on. The username is masked. */
export interface UsableLogin { id: string; label: string; username: string; mine: boolean }

/** One sign-in's worth of a saved login. Goes to the agent browser, never to a person or a model. */
export interface OpenedLogin { useId: string; username: string; password: string; hasCodeKey: boolean }

/** Where an agent is, as the server resolved it from the token: exactly one of the two. */
export interface AgentPlace { workSessionId?: string | undefined; chatId?: string | undefined }

interface SealedRow {
  loginId: string; spaceId: string; ownerAccountId: string; site: string; keyId: string; ciphertext: string; nonce: string;
}

/** Every refusal names the field and the rule, never what was typed. */
const invalid = (field: string, message: string): CollabError => new CollabError('invalid_input', message, { details: { field } });

function text(value: unknown, field: string, name: string, max: number): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed === '') throw invalid(field, `Enter ${name}.`);
  if (trimmed.length > max || /\p{Cc}/u.test(trimmed)) throw invalid(field, `That is not ${name} this can save.`);
  return trimmed;
}

export class SavedLoginStore {
  private readonly db: Db;
  private readonly keys: KeyProvider;

  constructor(options: { db: Db; dataDir: string; keys?: KeyProvider }) {
    this.db = options.db;
    this.keys = options.keys ?? localKeyProvider(options.dataDir);
  }

  async list(claims: DbClaims, spaceId: string): Promise<SavedLoginView[]> {
    return (await this.db.rpc<SavedLoginView[]>(claims, 'list_saved_logins', [spaceId])).map(forReader);
  }

  /** Adds a login, or saves the new password over the caller's own one for that site and username. */
  async save(claims: DbClaims, spaceId: string, input: SavedLoginInput): Promise<SavedLoginView> {
    const site = typeof input.site === 'string' ? loginSite(input.site) : null;
    if (site === null) throw invalid('site', 'Enter the address of the sign-in page, for example https://account.example.com.');
    const username = text(input.username, 'username', 'the username, email or phone number', SAVED_LOGIN_USERNAME_MAX);
    // Not trimmed: a space can be part of a password. A line break never is, and comes from a bad paste.
    const password = input.password;
    if (typeof password !== 'string' || password === '') throw invalid('password', 'Enter the password.');
    if (password.length > SAVED_LOGIN_PASSWORD_MAX || /[\r\n\0]/.test(password)) throw invalid('password', 'That is not a password this can save.');
    const label = typeof input.label === 'string' && input.label.trim() !== '' ? text(input.label, 'label', 'a name', SAVED_LOGIN_LABEL_MAX) : null;
    const visibility = input.visibility ?? null;
    if (visibility !== null && visibility !== 'private' && visibility !== 'space') throw invalid('visibility', 'Choose who can use it.');
    const typedKey = typeof input.codeKey === 'string' ? input.codeKey.trim() : '';
    const codeKey = typedKey === '' ? null : parseCodeKey(typedKey);
    if (typedKey !== '' && codeKey === null) {
      throw invalid('codeKey', 'That is not an authenticator setup key. It is the long key the site shows when you turn on two-step sign-in, not a 6-digit code.');
    }

    const keyId = this.keys.activeKeyId;
    const key = await this.keys.keyFor(keyId);
    for (let attempt = 1; ; attempt += 1) {
      const row = await this.db.rpc<{ spaceId: string; ownerAccountId: string; loginId: string | null }>(
        claims, 'prepare_saved_login', [spaceId, site, username]);
      const loginId = row.loginId ?? randomUUID();
      const binding = { loginId, keyId, spaceId: row.spaceId, ownerAccountId: row.ownerAccountId, site };
      const sealed = sealSecret(key, password, { ...binding, part: 'password' });
      const sealedKey = codeKey === null ? null : sealSecret(key, codeKey, { ...binding, part: 'code-key' });
      try {
        return forReader(await this.db.rpc<SavedLoginView>(claims, 'save_saved_login', [
          loginId, row.spaceId, site, username, label, visibility, keyId, sealed.ciphertext, sealed.nonce,
          sealedKey?.ciphertext ?? null, sealedKey?.nonce ?? null,
        ]));
      } catch (error) {
        // The same login saved twice at once (a double tap): the other one is there now, so save over it.
        if (attempt > 1 || !(error instanceof CollabError) || error.details?.sqlstate !== '23505') throw error;
      }
    }
  }

  async update(claims: DbClaims, loginId: string,
    change: { label?: string | null; visibility?: SavedLoginVisibility | null; forgetCodeKey?: boolean }): Promise<SavedLoginView> {
    const label = change.label === undefined || change.label === null ? null : text(change.label, 'label', 'a name', SAVED_LOGIN_LABEL_MAX);
    const visibility = change.visibility ?? null;
    if (visibility !== null && visibility !== 'private' && visibility !== 'space') throw invalid('visibility', 'Choose who can use it.');
    return forReader(await this.db.rpc<SavedLoginView>(claims, 'update_saved_login',
      [loginId, label, visibility, change.forgetCodeKey === true]));
  }

  async remove(claims: DbClaims, loginId: string): Promise<void> {
    await this.db.rpc(claims, 'delete_saved_login', [loginId]);
  }

  /** The logins this agent may use on `site` for whoever asked last, best guess first. */
  async find(claims: DbClaims, spaceId: string, site: string, place: AgentPlace): Promise<{ askedBy: Asker; logins: UsableLogin[] }> {
    const found = await this.db.rpc<{ askedBy: Asker; logins: UsableLogin[] }>(claims, 'find_saved_logins', [spaceId, site, place.workSessionId ?? null]);
    return { askedBy: found.askedBy, logins: found.logins.map(row => ({ ...row, username: maskUsername(row.username) })) };
  }

  /** False once someone outside the space was the last to ask the session for something: a browser signed in for its person closes. */
  async mayContinue(claims: DbClaims, workSessionId: string): Promise<boolean> {
    const [row] = await this.db.query<{ ok: boolean }>(claims, "select internal.saved_login_asker($1) <> 'outsider' as ok", [workSessionId]);
    return row?.ok === true;
  }

  /** The person answered a link this session's agent sent, which is them asking. */
  async answered(claims: DbClaims, spaceId: string, workSessionId: string): Promise<void> {
    await this.db.rpc(claims, 'answer_saved_login_link', [spaceId, workSessionId]);
  }

  /** Opens one login for one sign-in on `site`, and records the use. */
  async open(claims: DbClaims, spaceId: string, loginId: string, site: string, place: AgentPlace): Promise<OpenedLogin> {
    const row = await this.db.rpc<SealedRow & { useId: string; username: string; hasCodeKey: boolean }>(claims, 'use_saved_login',
      [spaceId, loginId, site, place.workSessionId ?? null, place.chatId ?? null]);
    return { useId: row.useId, username: row.username, password: await this.unseal(row, 'password'), hasCodeKey: row.hasCodeKey };
  }

  /** The two-step code for a sign-in in progress. The key it is made from stays here. */
  async code(claims: DbClaims, spaceId: string, useId: string, place: AgentPlace): Promise<string> {
    const row = await this.db.rpc<SealedRow>(claims, 'use_saved_login_code_key', [spaceId, useId, place.workSessionId ?? null]);
    return currentCode(await this.unseal(row, 'code-key'));
  }

  async finish(claims: DbClaims, spaceId: string, useId: string, outcome: Exclude<SavedLoginOutcome, 'filled'>, place: AgentPlace): Promise<void> {
    await this.db.rpc(claims, 'finish_saved_login_use', [spaceId, useId, outcome, place.workSessionId ?? null]);
  }

  private async unseal(row: SealedRow, part: 'password' | 'code-key'): Promise<string> {
    try {
      return openSecret(await this.keys.keyFor(row.keyId),
        { ciphertext: Buffer.from(row.ciphertext, 'base64'), nonce: Buffer.from(row.nonce, 'base64') },
        { part, loginId: row.loginId, keyId: row.keyId, spaceId: row.spaceId, ownerAccountId: row.ownerAccountId, site: row.site });
    } catch {
      // The row was changed outside this server, or the node key was: say neither to the agent.
      throw new CollabError('invariant_violation', 'This saved login can no longer be opened. Ask the person to save it again.');
    }
  }
}

/** The owner sees the username in full; another member sees enough to tell two logins apart. */
const forReader = (login: SavedLoginView): SavedLoginView =>
  login.mine ? login : { ...login, username: maskUsername(login.username) };
