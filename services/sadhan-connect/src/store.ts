import { createHash } from 'node:crypto';
import { mkdirSync, openSync, closeSync, lstatSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EncryptJWT, jwtDecrypt } from 'jose';

/** ChatGPT registers once for everybody who uses the plugin and reuses that client, so it must outlive the usual thirty days. */
const CHATGPT_CLIENT_TTL = 10 * 365 * 86400;
const isChatGpt = (client: Payload) => Array.isArray(client.redirect_uris) && client.redirect_uris.length > 0 &&
  client.redirect_uris.every(uri => URL.canParse(String(uri)) && new URL(String(uri)).origin === 'https://chatgpt.com');

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
type Payload = Record<string, unknown>;
interface Row { key: string; ciphertext: string; consumed: number | null }
type Stored = Row & { model: string };

/** OAuth state lives in a dedicated database, never in tm8's graph tables.
 * Even opaque token IDs are hashed; payloads (including upstream sessions)
 * are encrypted using the operator's independent JWE key. */
export class Store {
  /** Called with each connection that was revoked or expired, after its records are gone. */
  onEnded: (connection: Payload) => Promise<void> = async () => {};
  private readonly db: DatabaseSync;
  constructor(path: string, private readonly key: Uint8Array) {
    if (key.length !== 32) throw new Error('Storage key must contain 32 bytes');
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      try { closeSync(openSync(path, 'wx', 0o600)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      const file = lstatSync(path);
      if (!file.isFile() || (file.mode & 0o077) !== 0) throw new Error('Database must be a private regular file (0600)');
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS records (
        model TEXT NOT NULL, key TEXT NOT NULL, ciphertext TEXT NOT NULL,
        expires INTEGER NOT NULL, consumed INTEGER, grant_id TEXT, uid TEXT,
        PRIMARY KEY (model, key));
      CREATE INDEX IF NOT EXISTS records_grant ON records(grant_id);
      CREATE INDEX IF NOT EXISTS records_uid ON records(model, uid);
      CREATE INDEX IF NOT EXISTS records_expiry ON records(expires);`);
  }
  async put(model: string, id: string, data: Payload, ttl = 30 * 86400): Promise<void> {
    const key = digest(id);
    const expires = Math.floor(Date.now() / 1000) + ttl;
    const ciphertext = await new EncryptJWT({ data }).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setSubject(`${model}:${key}`).setExpirationTime(expires).encrypt(this.key);
    this.db.prepare(`INSERT INTO records(model,key,ciphertext,expires,grant_id,uid)
      VALUES(?,?,?,?,?,?) ON CONFLICT(model,key) DO UPDATE SET ciphertext=excluded.ciphertext,
      expires=excluded.expires,grant_id=excluded.grant_id,uid=excluded.uid`).run(
      model, key, ciphertext, expires,
      typeof data.grantId === 'string' ? digest(data.grantId) : null,
      typeof data.uid === 'string' ? digest(data.uid) : null);
  }
  private async decode<T>(model: string, row: Row | undefined): Promise<T | undefined> {
    if (!row) return undefined;
    const { payload } = await jwtDecrypt(row.ciphertext, this.key, { subject: `${model}:${row.key}` });
    return { ...(payload.data as Payload), ...(row.consumed ? { consumed: row.consumed } : {}) } as T;
  }
  async get<T = Payload>(model: string, id: string): Promise<T | undefined> {
    const row = this.db.prepare('SELECT * FROM records WHERE model=? AND key=? AND expires>?')
      .get(model, digest(id), Math.floor(Date.now() / 1000)) as unknown as Row | undefined;
    return this.decode<T>(model, row);
  }
  async byUid(model: string, uid: string): Promise<Payload | undefined> {
    return this.decode(model, this.db.prepare('SELECT * FROM records WHERE model=? AND uid=? AND expires>?')
      .get(model, digest(uid), Math.floor(Date.now() / 1000)) as unknown as Row | undefined);
  }
  async take<T = Payload>(model: string, id: string): Promise<T | undefined> {
    const row = this.db.prepare('DELETE FROM records WHERE model=? AND key=? AND expires>? RETURNING *')
      .get(model, digest(id), Math.floor(Date.now() / 1000)) as unknown as Row | undefined;
    return this.decode<T>(model, row);
  }
  remove(model: string, id: string): void { this.db.prepare('DELETE FROM records WHERE model=? AND key=?').run(model, digest(id)); }
  consume(model: string, id: string): void {
    this.db.prepare('UPDATE records SET consumed=? WHERE model=? AND key=? AND consumed IS NULL')
      .run(Math.floor(Date.now() / 1000), model, digest(id));
  }
  async revokeGrant(id: string): Promise<void> {
    await this.ended(this.db.prepare("DELETE FROM records WHERE grant_id=? RETURNING *").all(digest(id)) as unknown as Stored[]);
  }
  async sweep(): Promise<void> {
    await this.ended(this.db.prepare('DELETE FROM records WHERE expires<=? RETURNING *').all(Math.floor(Date.now() / 1000)) as unknown as Stored[]);
  }
  private async ended(rows: Stored[]): Promise<void> {
    for (const row of rows) {
      if (row.model !== 'Connection') continue;
      // Access is already gone here. A failure upstream must not stop the others.
      try {
        const { payload } = await jwtDecrypt(row.ciphertext, this.key, { subject: `Connection:${row.key}`, currentDate: new Date(0) });
        await this.onEnded(payload.data as Payload);
      } catch { /* The Sadhan session then ends at its own expiry. */ }
    }
  }
  close(): void { this.db.close(); }
  adapter() {
    const store = this;
    return class {
      constructor(private readonly model: string) {}
      async upsert(id: string, payload: Payload, expiresIn?: number) {
        await store.put(this.model, id, payload, this.model === 'Client' && isChatGpt(payload) ? CHATGPT_CLIENT_TTL : expiresIn);
      }
      async find(id: string) { return store.get(this.model, id); }
      async findByUid(uid: string) { return store.byUid(this.model, uid); }
      async findByUserCode(_code: string) { return undefined; } // device flow is disabled
      async destroy(id: string) { store.remove(this.model, id); }
      async consume(id: string) { store.consume(this.model, id); }
      async revokeByGrantId(id: string) { await store.revokeGrant(id); }
    };
  }
}
