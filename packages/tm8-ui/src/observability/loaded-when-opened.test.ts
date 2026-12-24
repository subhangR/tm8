/**
 * THE DASHBOARD IS LOADED WHEN IT IS OPENED. Its charts and pages are more code than most screens, and most visits never
 * open it. So what the shell imports from this folder leads to none of them, except through a dynamic import.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const fileOf = (path: string) => [path, `${path}.ts`, `${path}.tsx`, join(path, 'index.ts'), join(path, 'index.tsx')].find((f) => /\.tsx?$/.test(f) && existsSync(f));

/** Every file of this folder that comes with `from`, by the imports that are not types and not dynamic. */
function comesWith(from: string, seen = new Set<string>()): Set<string> {
  if (seen.has(from)) return seen;
  seen.add(from);
  for (const [, path] of readFileSync(from, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?['"](\.[^'"]+)['"]/gm)) {
    const file = fileOf(join(dirname(from), path!));
    if (file?.startsWith(HERE)) comesWith(file, seen);
  }
  return seen;
}

it('the shell gets the readers, the names of the pages and the row of the graph, and no chart', () => {
  const files = [...comesWith(fileOf(HERE)!)].map((f) => relative(HERE, f)).sort();
  expect(files).toContain('reads.ts');
  expect(files.filter((f) => /^(charts|pages|panels)\/|^ObserveScreen|^PagesList|^words|^needs/.test(f))).toEqual([]);
  // Of Talk only what asks the server. Its screens come with the dashboard.
  expect(files.filter((f) => f.startsWith('talk/'))).toEqual(['talk/reads.ts']);
});
