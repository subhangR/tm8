import { describe, expect, it } from 'vitest';

import { filesMeet } from '../src/index.js';

describe('filesMeet: whether two tasks can change the same file', () => {
  it('is true when one path is the other, or a folder around it, from either side', () => {
    const meet = (a: string, b: string) => {
      expect(filesMeet([b], [a])).toBe(filesMeet([a], [b]));
      return filesMeet([a], [b]);
    };
    expect(meet('db/schema.sql', 'db/schema.sql')).toBe(true);
    expect(meet('packages/server/src/telemetry', 'packages/server/src/telemetry/recorders/disk.ts')).toBe(true);
    expect(meet('packages/server/src/telemetry/recorders', 'packages/server/src/telemetry/totals')).toBe(false);
    /* By folders, not by letters. */
    expect(meet('packages/server', 'packages/server-tools')).toBe(false);
  });

  it('reads `/`, `/*` and `/**` at the end as the folder', () => {
    const written = ['db/migrations', 'db/migrations/', 'db/migrations/*', 'db/migrations/**', './db/migrations'];
    for (const one of written) {
      for (const other of written) expect(filesMeet([one], [other]), `${one} and ${other}`).toBe(true);
      expect(filesMeet([one], ['db/migrations/482_runs.sql']), one).toBe(true);
      expect(filesMeet([one], ['db/test/run.mjs']), one).toBe(false);
    }
  });

  it('takes a pattern for the folder it stands in, and the root for everything: rather one after the other than a conflict', () => {
    expect(filesMeet(['packages/*/src/index.ts'], ['packages/server/src/index.ts'])).toBe(true);
    expect(filesMeet(['db/*.sql'], ['db/schema.sql'])).toBe(true);
    expect(filesMeet(['db/*.sql'], ['docs/schema.md'])).toBe(false);
    for (const all of ['.', './', '/', '*', '**']) expect(filesMeet([all], ['docs/schema.md']), all).toBe(true);
    expect(filesMeet(['packages/server/../cli'], ['packages/cli/src/run.ts'])).toBe(true);
    expect(filesMeet(['packages/server/../cli'], ['packages/server/src/main.ts'])).toBe(false);
  });

  it('looks at every path of both, and a task that changes nothing meets nobody', () => {
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/cli/src/run.ts'])).toBe(true);
    expect(filesMeet(['docs/', 'packages/cli/src'], ['db/', 'packages/mcp'])).toBe(false);
    expect(filesMeet([], ['docs/'])).toBe(false);
    expect(filesMeet(['docs/'], [])).toBe(false);
    expect(filesMeet([], [])).toBe(false);
  });
});
