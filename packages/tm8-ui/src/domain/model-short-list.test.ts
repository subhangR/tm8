/**
 * THE RULE OF THE SHORT LIST AND OF THE NAMES.
 *
 * Nobody keeps either by hand, so nothing here is pinned on tm8's list of today:
 * the list and the history are built in the test, and the test stays as it is
 * when a model is added.
 */
import { describe, expect, it } from 'vitest';
import { LAUNCH_MODEL_CATALOG } from '@tm8/contract';
import { modelName, modelNames, SHORT_LIST_MAX, shortModelList, usedLast } from './model-catalog';

/** Three makers, in a list order that says nothing about age. */
const LIST = [
  { model: 'oak-1', provider: 'oak' }, { model: 'oak-2', provider: 'oak' }, { model: 'oak-3', provider: 'oak' },
  { model: 'elm-9', provider: 'elm' }, { model: 'elm-8', provider: 'elm' },
  { model: 'fir-1', provider: 'fir' }, { model: 'fir-2', provider: 'fir' },
];
const ids = (rows: ReturnType<typeof shortModelList>) => rows.map((row) => row.model);
const why = (rows: ReturnType<typeof shortModelList>) => rows.map((row) => row.why);

describe('the short list: five steps, in their order', () => {
  const everything = {
    models: LIST,
    inUse: 'oak-2',
    used: ['oak-2', 'elm-8'],
    defaults: [{ model: 'fir-2', of: 'Forge' }],
    usedHere: ['elm-8', 'oak-3', 'fir-2'],
  };

  it('in use, used last, the default, used here, then the first row of each maker', () => {
    const rows = shortModelList(everything);
    expect(ids(rows)).toEqual(['oak-2', 'elm-8', 'fir-2', 'oak-3', 'oak-1', 'elm-9']);
    expect(why(rows)).toEqual(['in use', 'used', 'default', 'used here', 'listed first', 'listed first']);
    expect(rows[2]!.defaultOf).toBe('Forge');
  });

  it('never holds more than six, whatever was used', () => {
    expect(SHORT_LIST_MAX).toBe(6);
    const rows = shortModelList({ ...everything, used: LIST.map((entry) => entry.model) });
    expect(rows).toHaveLength(6);
  });

  it('follows what this person used last, with nothing else changed', () => {
    expect(ids(shortModelList({ ...everything, used: ['elm-8', 'oak-3'] })).slice(0, 3)).toEqual(['oak-2', 'elm-8', 'oak-3']);
    expect(ids(shortModelList({ ...everything, used: ['oak-3', 'elm-8'] })).slice(0, 3)).toEqual(['oak-2', 'oak-3', 'elm-8']);
  });

  it('follows the default, and a long history does not push it out', () => {
    const used = ['oak-1', 'oak-3', 'elm-9', 'elm-8', 'fir-1'];
    expect(ids(shortModelList({ ...everything, used }))).toEqual(['oak-2', 'oak-1', 'oak-3', 'elm-9', 'elm-8', 'fir-2']);
    const other = shortModelList({ ...everything, used, defaults: [{ model: 'fir-2', of: 'Forge' }, { model: 'fir-1', of: 'this space' }] });
    expect(ids(other)).toEqual(['oak-2', 'oak-1', 'oak-3', 'elm-9', 'fir-2', 'fir-1']);
  });

  it('says whose default a row is, wherever it stands', () => {
    const defaults = [{ model: 'oak-2', of: 'Forge' }];
    expect(shortModelList({ models: LIST, inUse: 'oak-2', defaults })[0]).toEqual({ model: 'oak-2', why: 'in use', defaultOf: 'Forge' });
    expect(shortModelList({ models: LIST, used: ['oak-2'], defaults })[0]).toEqual({ model: 'oak-2', why: 'used', defaultOf: 'Forge' });
  });

  it('for a new space it is the first row of each maker, in the list’s own order', () => {
    expect(ids(shortModelList({ models: LIST }))).toEqual(['oak-1', 'elm-9', 'fir-1']);
    expect(ids(shortModelList({ models: [...LIST].reverse() }))).toEqual(['fir-2', 'elm-8', 'oak-3']);
  });

  it('leaves out what this person cannot run, but never the model in use', () => {
    const rows = shortModelList({ ...everything, canRun: (model) => model.startsWith('elm') });
    expect(ids(rows)).toEqual(['oak-2', 'elm-8', 'elm-9']);
  });

  it('keeps a model in use that tm8’s list no longer has, and never offers one', () => {
    const rows = shortModelList({ models: LIST, inUse: 'gone-1', used: ['gone-1', 'gone-2'], defaults: [{ model: 'gone-3', of: 'Forge' }], usedHere: ['gone-4'] });
    expect(ids(rows)).toEqual(['gone-1', 'oak-1', 'elm-9', 'fir-1']);
  });
});

describe('used last', () => {
  it('puts chats and picks into one order by their moment, each model once', () => {
    expect(usedLast([
      { model: 'a', at: '2026-12-01T10:00:00.000Z' },
      { model: 'b', at: Date.parse('2026-12-03T10:00:00.000Z') },
      { model: 'a', at: '2026-12-02T10:00:00.000Z' },
      { model: 'c', at: null },
      { model: 'd', at: 'not a time' },
    ])).toEqual(['b', 'a', 'c', 'd']);
  });
});

describe('names, never identifiers', () => {
  it.each([
    ['claude-opus-7-1', 'Claude Opus 7.1'],
    ['claude-haiku-9-1-20271001', 'Claude Haiku 9.1'],
    ['claude-opus-7[1m]', 'Claude Opus 7 (1M)'],
    ['gpt-7.1-sol', 'GPT 7.1 Sol'],
    ['some-lab/glm-5-air', 'GLM 5 Air'],
    ['mistral_large_3', 'Mistral Large 3'],
  ])('%s is %s when nobody gave it a name', (id, name) => {
    expect(modelName(id)).toBe(name);
    // The real server hands the identifier over as the label.
    expect(modelName(id, id)).toBe(name);
  });

  it('keeps a name somebody gave, and the name tm8’s list has for a retired model', () => {
    expect(modelName('private-a', 'Our own model')).toBe('Our own model');
    expect(modelName('private-a', 'GPT-6')).toBe('GPT-6');
    expect(modelName('gpt-5.6-sol')).toBe('OpenAI GPT 5.6');
    expect(modelName('oak-7[1m]', 'Oak 7')).toBe('Oak 7 (1M)');
  });

  /* tm8's list has two rows of one name ("OpenAI GPT 5.6": the retired `gpt-5.6-sol` was labelled without its
     variant). The list is to be repaired, not this code: here they only have to come out different. */
  it('gives every model of tm8’s list a name of its own, and none is an identifier', () => {
    const all = modelNames(LAUNCH_MODEL_CATALOG);
    expect(new Set(all.values()).size).toBe(LAUNCH_MODEL_CATALOG.length);
    for (const [id, name] of all) expect(name).not.toBe(id);
  });

  it('tells equal names apart by the maker, then the tool, then a number', () => {
    const same = { label: 'Fast one' };
    expect([...modelNames([
      { model: 'a-1', maker: 'Oak', ...same }, { model: 'b-1', maker: 'Elm', ...same },
    ]).values()]).toEqual(['Fast one · Oak', 'Fast one · Elm']);
    expect([...modelNames([
      { model: 'a-1', maker: 'Oak', tool: 'Codex', ...same }, { model: 'b-1', maker: 'Oak', tool: 'Claude Code', ...same },
    ]).values()]).toEqual(['Fast one · Codex', 'Fast one · Claude Code']);
    expect([...modelNames([{ model: 'a-1', ...same }, { model: 'b-1', ...same }]).values()]).toEqual(['Fast one', 'Fast one (2)']);
  });
});
