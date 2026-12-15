/**
 * `MCP_CATALOG` (what Connect Apps offers) and `internal.mcp_catalog` (the
 * identity the database enforces for a connector carrying a `catalogId`) are
 * two lists that must say the same thing. An entry missing from SQL cannot be
 * added at all; one whose URL differs would be refused, or worse, let a
 * connector wear a provider's name while pointing elsewhere.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { MCP_CATALOG } from '@tm8/contract';
import { createW1ScratchDatabase, migrationFiles, type W1ScratchDatabase } from './w1-pg.js';

vi.setConfig({ testTimeout: 180000, hookTimeout: 300000 });

let scratch: W1ScratchDatabase;
beforeAll(async () => {
  scratch = await createW1ScratchDatabase('mcp_catalog_parity');
  scratch.apply(migrationFiles());
});
afterAll(async () => { await scratch?.destroy(); });

it('every catalog entry is the database catalog entry, URL and first-party flag included', async () => {
  const entries = MCP_CATALOG.filter(entry => entry.definition);
  expect(entries.length).toBe(MCP_CATALOG.length);
  for (const entry of entries) {
    const rows = await scratch.query<{ url: string; first_party: boolean }>('select url, first_party from internal.mcp_catalog($1)', [entry.id]);
    expect(rows, entry.id).toEqual([{ url: entry.definition!.url, first_party: entry.kind === 'first_party' }]);
  }
});

it('the database names no entry the catalog does not offer', async () => {
  const ids = new Set(MCP_CATALOG.map(entry => entry.id));
  const source = await scratch.query<{ src: string }>("select pg_get_functiondef('internal.mcp_catalog(text)'::regprocedure) as src");
  const named = [...source[0]!.src.matchAll(/\('([a-z0-9][a-z0-9._-]*)', 'https:/g)].map(match => match[1]!);
  expect(named.length).toBeGreaterThan(0);
  expect(named.filter(id => !ids.has(id))).toEqual([]);
  expect(new Set(named).size).toBe(named.length);
});
