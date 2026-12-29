/** The word list: every row gives its reason, no word it hands out is one it retires, and the finder finds. */
import { describe, expect, it } from 'vitest';
import { allKinds, getKind } from './registry';
import { AGENT_STATE_WORDS, AGENT_TYPE, retiredWordsIn, typeWords, WORD_TABLE, WORDS } from './words';

describe('the word list', () => {
  it('every row says what it replaces and why', () => {
    for (const row of WORD_TABLE) {
      expect(row.was.length, row.use).toBeGreaterThan(0);
      expect(row.why.length, row.use).toBeGreaterThan(10);
    }
  });

  it('hands out no word that it retires', () => {
    const handedOut = [
      ...WORD_TABLE.map((row) => row.use),
      ...Object.values(WORDS).flatMap((word) => (typeof word === 'string' ? [word] : Object.values(word))),
      ...Object.values(AGENT_STATE_WORDS).map((state) => state.word),
    ];
    expect(handedOut.flatMap((word) => retiredWordsIn(word).map((old) => `${word} → ${old}`))).toEqual([]);
  });

  it.each([
    ['New session', 'session'],
    ['Launch', 'Launch'],
    ['Spawning a worker', 'Spawning'],
    ['3 worktrees', 'worktrees'],
    ['Space credentials', 'credentials'],
    ['Node admin', 'Node'],
    ['More kinds', 'kinds'],
    ['stale — node restarted', 'stale'],
    ['record: running', 'record:'],
    ['Search entities, views and actions', 'entities'],
    ['fullAccess', 'fullAccess'],
    ['Coordinator · Forge', 'Coordinator'],
    ['Dispatch', 'Dispatch'],
    ['Scratch', 'Scratch'],
  ])('finds the retired word in “%s”', (text, word) => {
    expect(retiredWordsIn(text).map((found) => found.toLowerCase())).toContain(word.toLowerCase());
  });

  it.each(['Forge is working', 'Start an agent', 'All agents', 'Its own copy of the project', 'Notes', 'Release 4'])(
    'leaves plain words alone: “%s”',
    (text) => expect(retiredWordsIn(text)).toEqual([]),
  );
});

describe('what an agent is asked to do', () => {
  it('has one word for each thing, and no two are the same', () => {
    const ways = Object.values(WORDS.ways);
    expect(ways).toEqual(['Do the work', 'Make a plan', 'Talk it through', 'Split the work', 'Pass it on']);
    expect(new Set(ways).size).toBe(ways.length);
  });
});

describe('the names of types', () => {
  it('an agent is an agent, a login a login, and a worktree a copy of a project', () => {
    expect(typeWords(getKind(AGENT_TYPE))).toEqual({ one: 'Agent', many: 'Agents' });
    expect(typeWords(getKind('credential'))).toEqual({ one: 'Login', many: 'Logins' });
    expect(typeWords(getKind('worktree'))).toEqual({ one: 'Project copy', many: 'Project copies' });
  });

  it('no type is called by a retired word', () => {
    const names = allKinds().flatMap((config) => [...Object.values(typeWords(config)), config.palette?.createLabel ?? '']);
    expect(names.filter((name) => retiredWordsIn(name).length > 0)).toEqual([]);
  });
});

describe('the states of an agent', () => {
  it('are five, and Checking while tm8 does not know', () => {
    expect(Object.values(AGENT_STATE_WORDS).map((state) => state.word)).toEqual([
      'Working', 'Needs you', 'Idle', 'Done', 'Did not finish', 'Checking',
    ]);
  });
});
