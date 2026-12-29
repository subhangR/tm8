/** WHAT AN AGENT GETS TO READ, as one list out of the server's three groups: files first, each with how it came there. */
import { describe, expect, it } from 'vitest';
import type { EntityId } from '@tm8/contract';
import { NO_SELECTION_EDITS, readyDefaults, unconfirmedDefaults, type LaunchContextRow } from '../domain/launch-selection';
import { LAUNCH_DEFAULTS } from '../views/launch-fixtures';
import { addToEdits, readsOf, typeOf } from './what-it-reads';

const defaults = { memories: readyDefaults(LAUNCH_DEFAULTS.memories), skills: readyDefaults(LAUNCH_DEFAULTS.skills), references: readyDefaults(LAUNCH_DEFAULTS.references) };
const id = (value: string) => value as EntityId;
const row = (name: string, kind: string): LaunchContextRow => ({ id: id(name), kind, title: name, text: null, derived: false, via: null });
const NONE = { memories: [], skills: [], references: [] };
const list = (over: Partial<Parameters<typeof readsOf>[0]> = {}) => readsOf({ defaults, edits: NO_SELECTION_EDITS, added: NONE, ...over }).map((one) => [one.id, one.type, one.ticked, one.from]);

describe('the list', () => {
  it('has what the teammate and the task bring along, files first', () => {
    expect(list()).toEqual([
      ['ent-file-log', 'file', true, 'attached to the task'], ['ent-mem-tokens', 'memory', true, 'the teammate’s'], ['ent-sk-review', 'skill', true, 'the teammate’s'], ['ent-doc-spec', 'doc', true, 'linked to the task'],
    ]);
  });

  it('keeps what was ticked away, and says of what was added that you did', () => {
    const edits = { ...NO_SELECTION_EDITS, references: { removed: [id('ent-doc-spec')], added: [id('t-2')] } };
    expect(list({ edits, added: { ...NONE, references: [row('t-2', 'task')] } }).slice(3)).toEqual([['t-2', 'task', true, 'you added it'], ['ent-doc-spec', 'doc', false, 'linked to the task']]);
  });

  it('says of what Jev chose or left out that it did, and why; a row that somebody ticked again after it is theirs', () => {
    const edits = { ...NO_SELECTION_EDITS, memories: { removed: [id('ent-mem-tokens')], added: [] }, references: { removed: [], added: [id('t-2'), id('t-3')] } };
    const jev = {
      carried: { memories: { added: [], removed: [id('ent-mem-tokens')] }, references: { added: [id('t-2')], removed: [] } }, picked: { references: [id('t-2'), id('t-3'), id('t-4')] }, why: { 't-2': 'it is the same bug' },
    };
    const got = list({ edits, added: { ...NONE, references: ['t-2', 't-3', 't-4'].map((name) => row(name, 'task')) }, jev });
    expect(got.filter(([name]) => ['ent-mem-tokens', 't-2', 't-3', 't-4'].includes(String(name)))).toEqual([
      ['ent-mem-tokens', 'memory', false, 'Jev left it out'], ['t-2', 'task', true, 'Jev chose it: it is the same bug'], ['t-3', 'task', true, 'you added it'], ['t-4', 'task', false, 'Jev chose it'],
    ]);
  });

  it('calls a type that it does not know a doc', () => {
    expect([typeOf('references', 'file'), typeOf('references', 'weird'), typeOf('memories', 'anything'), typeOf('skills', 'anything')]).toEqual(['file', 'doc', 'memory', 'skill']);
  });
});

describe('adding several at once', () => {
  const groupOf = (one: LaunchContextRow) => (one.kind === 'memory' ? 'memories' as const : 'references' as const);
  const edits = { ...NO_SELECTION_EDITS, references: { removed: [id('ent-doc-spec')], added: [] } };

  it('is one edit for each group, and ticks again what was taken away', () => {
    const out = addToEdits(defaults, edits, [row('ent-doc-spec', 'doc'), row('d-2', 'doc'), row('m-2', 'memory')], groupOf);
    expect([out.references?.edit, out.memories?.edit, out.references?.rows.map((one) => one.id)]).toEqual([{ removed: [], added: ['d-2'] }, { removed: [], added: ['m-2'] }, ['d-2']]);
  });

  it('also while the server has not confirmed yet what is brought along', () => {
    const confirming = { ...defaults, references: unconfirmedDefaults(LAUNCH_DEFAULTS.references, 'pending') };
    expect(addToEdits(confirming, edits, [row('ent-doc-spec', 'doc')], groupOf).references?.edit).toEqual({ removed: [], added: [] });
  });
});
