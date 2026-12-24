// A program can leave its own group and take it away. Then the host knows less about that program, and that is all.
// What the kernel does with a group: service.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { Group } from '../src/groups.js';

it('a group that cannot be read costs nobody anything', () => {
  const folder = mkdtempSync(join(tmpdir(), 'tm8-group-')), group = new Group(folder);
  writeFileSync(join(folder, 'memory.events'), 'low 0\noom 1\noom_kill 2\n');
  expect(group.memoryKills()).toBe(2);
  rmSync(folder, { recursive: true });
  expect([group.memoryKills(), group.inside()]).toEqual([null, 'nobody knows what']);
  group.kill();
  expect(group.remove()).toBe(true);
});
