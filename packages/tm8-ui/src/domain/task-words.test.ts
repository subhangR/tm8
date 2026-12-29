/**
 * ONE STATE OF A TASK HAS ONE WORD, wherever it is written. It had five for a task at work: "Working", "working",
 * "In Progress", "In progress" and "at work". Whoever writes a sixth finds out here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EntitySummary } from '@tm8/contract';
import { STATUS_COLUMNS } from '../board/board-model';
import { CATEGORY_SPECS } from '../board-v2/board-model';
import { taskQueued } from '../fixtures';
import { phoneRowOf } from '../mobile-lists/phone-row';
import { peerStatus } from './peer-state';
import { getKind } from './registry';
import { TASK_GROUP_WORDS, TASK_STATE_WORDS, taskStateWord } from './words';

const at = (status: string) => ({ ...taskQueued, state: { ...taskQueued.state, status } }) as EntitySummary;
const task = getKind('task');

describe('where a task stands', () => {
  it.each(Object.keys(TASK_STATE_WORDS))('%s has the same word in the lists, on the phone, among the links and on the board', (status) => {
    const { word } = taskStateWord(status);
    const filter = task.list.filters?.find(({ id }) => id === 'status')?.options.find(({ id }) => id === status)?.label;
    expect([phoneRowOf(at(status)).pill?.label, peerStatus(at(status))?.label, task.panel.statusPill?.labels?.[status], filter, STATUS_COLUMNS.find(({ key }) => key === status)?.label])
      .toEqual([word, word, word, word, word]);
  });

  it('and its four groups in the tabs of the lists and in the columns of the board', () => {
    const groups = Object.entries(TASK_GROUP_WORDS);
    expect(CATEGORY_SPECS.map(({ key, label }) => [key, label])).toEqual(groups);
    expect(groups.map(([id]) => task.list.categories?.find((tab) => tab.id === id)?.label)).toEqual(groups.map(([, word]) => word));
  });

  it('a space’s own state is said by its own name, without underscores, and none at all is to do', () => {
    expect(taskStateWord('waiting_for_print')).toEqual({ word: 'Waiting for print', tone: 'quiet' });
    expect(taskStateWord(undefined).word).toBe('To do');
  });

  /** The same words about something else: a helper of an agent, a step of a start, an agent in Observe. */
  const OTHER_THINGS = ['agents-board/AgentProgress.tsx', 'observability/talk/words.ts', 'panels/bodies/SessionLaunching.tsx'];
  it('no screen writes its own', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..');
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'fixtures' ? [] : files(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$|-dev\.tsx$/.test(entry.name) ? [path] : [];
    });
    const own = files(src).filter((path) => /['"`>](?:in progress|to do|picked up|at work)['"`<]/i.test(readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
    expect(own.map((path) => relative(src, path)).filter((path) => !OTHER_THINGS.includes(path))).toEqual(['domain/words.ts']);
  });
});
