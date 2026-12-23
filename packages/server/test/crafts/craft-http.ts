/**
 * The whole facade over authenticated HTTP, for the suites of crafts and of their runs. Three callers: the owner at a screen,
 * the owner's agent in a session, and a tool that the owner ran.
 */
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';

import { createDb } from '../../src/db/index.js';
import type { Db } from '../../src/db/types.js';
import { registerFacadeHandlers } from '../../src/facade/index.js';
import { HandlerRegistry } from '../../src/facade/registry.js';
import { createSessionIdentityResolver } from '../../src/http/identity-resolver.js';
import { createFacadeServer, type FacadeServer } from '../../src/http/server.js';
import { formatToken, generateSecret, hashToken } from '../../src/identity/crypto.js';
import type { CraftSpace } from '../db/craft-space.js';
import type { W1ScratchDatabase } from '../db/w1-pg.js';

export type As = 'person' | 'agent' | 'tool';
export interface Answered { status: number; json: any }

export class CraftHttp {
  private constructor(readonly db: Db, private readonly tokens: Record<As, string>, private readonly serve: () => Promise<{ server: FacadeServer; base: string }>, private open: { server: FacadeServer; base: string }) {}

  static async listen(database: W1ScratchDatabase, space: CraftSpace): Promise<CraftHttp> {
    const db = createDb(database.url);
    const account = randomUUID();
    const tokens = { person: '', agent: '', tool: '' };
    await database.transaction(async (c) => {
      await c.query('set local role tm8_graph_owner');
      await c.query(`insert into public.accounts(id,identity_id,username,display_name) values($1,'craft-owner','craft-owner','Olive')`, [account]);
      const session = async (kind: string, teammate: string | null, work: string | null): Promise<string> => {
        const [id, secret] = [randomUUID(), generateSecret()];
        await c.query(
          `insert into public.auth_sessions(id,account_id,kind,acting_as_team_member_id,work_session_id,space_id,token_hash,expires_at)
           values($1,$2,$3,$4,$5,$6,$7,now() + interval '1 hour')`, [id, account, kind, teammate, work, space.spaceId, hashToken(secret)]);
        return formatToken(id, secret);
      };
      const work = randomUUID();
      await c.query(`insert into public.entities(id,space_id,kind,position,created_by) values($1,$2,'work_session',0,$3)`, [work, space.spaceId, space.ownerId]);
      await c.query(`insert into public.work_sessions(entity_id,title,node_id,workdir_mode,status) values($1,'A session','n','scratch','running')`, [work]);
      tokens.person = await session('browser', null, null);
      tokens.agent = await session('agent', space.agentId, work);
    });
    // A tool the owner runs gets the owner's own kind of token (323), through the doors every run of a tool goes through.
    const olive = { identityId: 'craft-owner', authKind: 'browser', sessionSpaceId: space.spaceId };
    const tool = await db.rpc<{ entity: { id: string } }>(olive, 'create_tool_entity', [space.spaceId, {
      name: 'answer', description: 'Answers', help: 'None', runtime: 'bash', source: 'true', tm8Access: 'write', timeoutSeconds: 900, inputs: [],
    }, null, randomUUID()]);
    const run = await db.rpc<{ entity: { id: string } }>(olive, 'start_tool_session', [
      space.spaceId, tool.entity.id, await space.version(tool.entity.id), {}, false, 'n', '/tmp', 100, null, randomUUID()]);
    const secret = generateSecret();
    const issued = await db.rpc<{ id: string }>(olive, 'issue_tool_session_human_session', [
      run.entity.id, hashToken(secret), new Date(Date.now() + 3_600_000).toISOString(), 'write', null]);
    tokens.tool = formatToken(issued.id, secret);

    const owner = async () => ({ identityId: 'craft-owner', accountId: account, username: 'craft-owner', isNodeAdmin: false, isOwner: false });
    const config = { host: '127.0.0.1', port: 0, uiDir: undefined, maxBodyBytes: 1024 * 1024, databaseUrl: database.url, disableAutoOwner: true };
    const serve = async () => {
      const registry = new HandlerRegistry();
      registerFacadeHandlers(registry, { db, config, owner });
      const server = createFacadeServer({ config, registry, identityResolver: createSessionIdentityResolver({ db, owner }) });
      return { server, base: (await server.listen()).url };
    };
    return new CraftHttp(db, tokens, serve, await serve());
  }

  /** The same server, started once more: it reads its environment then. */
  async restart(): Promise<void> {
    await this.open.server.close();
    this.open = await this.serve();
  }

  async close(): Promise<void> {
    await this.open.server.close();
    await this.db.end();
  }

  async call(method: string, path: string, body?: Record<string, unknown>, as: As = 'person'): Promise<Answered> {
    const response = await fetch(`${this.open.base}${path}`, {
      method,
      headers: { authorization: `Bearer ${this.tokens[as]}`, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify({ clientMutationId: randomUUID(), ...body }) } : {}),
    });
    return { status: response.status, json: await response.json() };
  }
}

export const ok = (result: Answered): any => {
  expect([200, 201], JSON.stringify(result.json)).toContain(result.status);
  return result.json.data;
};
export const refused = (result: Answered, status: number, code: string): { message: string; details?: Record<string, any> } => {
  expect([result.status, result.json.error?.code], JSON.stringify(result.json)).toEqual([status, code]);
  return result.json.error;
};
