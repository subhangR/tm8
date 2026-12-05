/**
 * 446 — the per-credential Headroom opt-in, against a REAL PostgreSQL through
 * the REAL `Db`. What is under test is all Postgres: the column default, the
 * check constraint, column grants, and a `security definer` RPC scoped to the
 * caller's own account. Two principals, so "only mine changed" is provable.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { CollabError } from '@tm8/contract';

import { createDb } from '../../src/db/client.js';
import { sqlStateToCode } from '../../src/db/errors.js';
import type { Db, DbClaims } from '../../src/db/types.js';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 300_000 });

const ALICE = 'headroom-alice';
const BOB = 'headroom-bob';

let database: W1ScratchDatabase;
let db: Db;

function human(identityId: string): DbClaims {
  return { identityId, nodeAdmin: false, requestId: 'req-446', authKind: 'browser' };
}

async function refusal(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof CollabError) return error.code;
    return String((error as { code?: unknown }).code ?? error);
  }
  throw new Error('expected a refusal, the statement succeeded');
}

async function proxyUrl(identityId: string, provider = 'kimi'): Promise<string | null | undefined> {
  const rows = await db.query<{ headroom_proxy_url: string | null }>(
    human(identityId),
    `select headroom_proxy_url from public.account_agent_credentials where provider = $1`,
    [provider],
  );
  return rows[0]?.headroom_proxy_url;
}

const setHeadroom = (identityId: string, provider: string, url: string | null, claims?: DbClaims) =>
  db.rpc(claims ?? human(identityId), 'set_account_agent_credential_headroom', [provider, url]);

beforeAll(async () => {
  database = await createW1ScratchDatabase('headroom_446');
  database.apply(migrationFiles());
  await database.transaction(async (client) => {
    await client.query('set local role tm8_graph_owner');
    await client.query(
      `insert into public.user_profiles(identity_id, display_name) values ($1, 'Alice'), ($2, 'Bob')`,
      [ALICE, BOB],
    );
    await client.query(
      `insert into public.accounts(identity_id, username, display_name, is_node_admin, is_owner)
       values ($1, 'headroom-alice', 'Alice', false, true), ($2, 'headroom-bob', 'Bob', false, false)`,
      [ALICE, BOB],
    );
    await client.query(
      `insert into public.account_agent_credentials(account_id, provider)
       select a.id, p.provider
         from public.accounts a
        cross join (values ('kimi'), ('groq')) p(provider)
        where a.identity_id in ($1, $2)`,
      [ALICE, BOB],
    );
  });
  db = createDb(database.url, { max: 4 });
});

afterAll(async () => {
  await db?.end();
  await database?.destroy();
});

describe('446 — Headroom opt-in on account_agent_credentials', () => {
  it('is OFF (NULL) by default for every existing credential', async () => {
    expect(await proxyUrl(ALICE)).toBeNull();
    expect(await proxyUrl(BOB)).toBeNull();
    expect(await proxyUrl(ALICE, 'groq')).toBeNull();
  });

  it('the member sets their own; another member\'s credential is untouched', async () => {
    const result = await setHeadroom(ALICE, 'kimi', 'http://127.0.0.1:8787');
    expect(result).toMatchObject({ provider: 'kimi', headroomEnabled: true });
    expect(await proxyUrl(ALICE)).toBe('http://127.0.0.1:8787');
    expect(await proxyUrl(BOB)).toBeNull();
    expect(await proxyUrl(ALICE, 'groq')).toBeNull();
  });

  it('accepts https anywhere and http on [::1]; refuses http to a non-loopback host', async () => {
    await setHeadroom(ALICE, 'kimi', 'https://proxy.example');
    expect(await proxyUrl(ALICE)).toBe('https://proxy.example');
    await setHeadroom(ALICE, 'kimi', 'http://[::1]:8787');
    expect(await proxyUrl(ALICE)).toBe('http://[::1]:8787');

    for (const bad of ['http://10.0.0.5', 'http://proxy.example', 'http://u:p@127.0.0.1:8787', 'ftp://x']) {
      expect(await refusal(() => setHeadroom(ALICE, 'kimi', bad)), bad).toBe(sqlStateToCode('23514'));
    }
    expect(await proxyUrl(ALICE)).toBe('http://[::1]:8787');
  });

  it('refuses groq: codex has no environment header seam', async () => {
    expect(await refusal(() => setHeadroom(ALICE, 'groq', 'https://proxy.example'))).toBe(
      sqlStateToCode('22023'),
    );
  });

  it('refuses an agent principal: only an explicit member command writes it', async () => {
    const agent: DbClaims = { ...human(BOB), authKind: 'agent' };
    expect(await refusal(() => setHeadroom(BOB, 'kimi', 'https://proxy.example', agent))).toBe(
      sqlStateToCode('42501'),
    );
    expect(await proxyUrl(BOB)).toBeNull();
  });

  it('has no direct write path for tm8_app', async () => {
    const code = await refusal(() =>
      db.query(human(BOB), `update public.account_agent_credentials set headroom_proxy_url = 'https://x.example'`),
    );
    expect(code).toBe(sqlStateToCode('42501'));
  });

  it('clears back to OFF with NULL or blank', async () => {
    await setHeadroom(ALICE, 'kimi', '  ');
    expect(await proxyUrl(ALICE)).toBeNull();
    await setHeadroom(ALICE, 'kimi', 'https://proxy.example');
    await setHeadroom(ALICE, 'kimi', null);
    expect(await proxyUrl(ALICE)).toBeNull();
  });
});
