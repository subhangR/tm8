// I5 — the unified `<context_index>` (design 01a0d348 §2, §4.1), shipped dark.

import { describe, expect, it } from 'vitest';
import {
  BYTE_BUDGETS,
  composePrompt,
  contextEntryBytes,
  INDEX_DERIVED_HEADER_CHARS,
  serializeContextEntry,
  serializeContextIndex,
  TASK_CONTEXT_RESERVE_V2,
  untrustedData,
  utf8Bytes,
} from '@tm8/prompt';
import type { SelectionHeader } from '@tm8/contract';
import { applyDispatcherTeammates, fitLaunchContextIndex, indexDroppedOf, collapseMemories, contextIndexCandidates, contextBudgetsFrom, contextFloorsFrom, contextIndexCaps, contextIndexForResume, contextIndexSwitch, DISPATCHER_ROSTER_READ_MAX } from '../src/spawn/context-index.js';
import { replayedSelection } from '../src/spawn/SpawnService.js';
import { composeManifest, resolveLaunchConfig } from '../src/spawn/manifest.js';
import type { ResolvedSkillRow } from '../src/spawn/skills.js';
import type { ContextVia, SpawnContext, SpawnRequest, TaskContext } from '../src/spawn/types.js';

const HOME = '/home/test';
const request: SpawnRequest = { spaceId: 'space', teamMemberId: 'persona' };
const member: SpawnContext['teamMember'] = {
  id: 'persona', name: 'Persona', role: '', identity: '', memories: [], model: null, agentTool: 'claude-code',
  mode: 'worker', permissionMode: null, avatar: null, capabilities: {}, commandPermissions: {},
};
const task = (extra: Partial<TaskContext> = {}): TaskContext => ({
  id: 'task-1', version: 1, title: 'Build it', description: 'Do the thing.', priority: 'medium', status: 'open',
  acceptanceCriteria: [], ...extra,
});
const ctx = (extra: Partial<SpawnContext> = {}): SpawnContext => ({
  spaceId: 'space', project: { id: 'project', name: 'repo', workingDir: '/repo', trust: 'trusted' },
  tasks: [task()], teamMember: member, ...extra,
});
const skillRow = (i: number, extra: Partial<ResolvedSkillRow> = {}): ResolvedSkillRow => ({
  entityId: `s${i}`, name: `skill-${i}`, depth: 0, description: `does thing ${i} `.repeat(8), ...extra,
});
const docHeader = (id: string, summary = 'a summary '.repeat(40)): SelectionHeader => ({
  entityId: id, kind: 'doc', name: `Doc ${id}`, whenToUse: `open ${id} when designing`, summary, keywords: [],
  source: 'derived', stale: false, bytes: 4096, loadPointer: `tm8 entity context ${id}`,
});

function compose(context: SpawnContext, opts: { on?: boolean; replay?: string[]; installed?: string[]; request?: SpawnRequest } = {}) {
  const manifest = composeManifest({
    sessionId: 'session', request: opts.request ?? request, context, launch: resolveLaunchConfig(request, context, {}),
    workdir: { mode: 'project', path: '/repo' }, baseUrl: 'http://localhost', homeDir: HOME,
    agentConfigDir: `${HOME}/.claude`, now: new Date('2026-09-24T00:00:00Z'),
    command: (plugins) => `claude plugins=${plugins.join(',')}`,
    ...(opts.on ? { contextIndex: { source: 'env' as const } } : {}),
    ...(opts.replay ? { replayEffectivePlugins: opts.replay } : {}),
    ...(opts.installed ? { harness: { installedPlugins: opts.installed } } : {}),
  });
  const prompt = composePrompt(manifest, { sessionId: 'session', baseUrl: 'http://localhost' });
  return { manifest, prompt };
}

/**
 * The same manifest re-rendered as a stored pre-stamp (v1) launch: new
 * launches are v2, but the v1 snapshot (`<linked>`, linked-names) still renders
 * every manifest written before the stamp existed.
 */
function storedV1(manifest: ReturnType<typeof compose>['manifest']) {
  return composePrompt({ ...manifest, promptVersion: '1' }, { sessionId: 'session', baseUrl: 'http://localhost' });
}

describe('the switch (launch card v3: always on)', () => {
  it('is on for every launch; TM8_CONTEXT_INDEX and a profile\'s contextIndex:false have no effect', () => {
    const on = { on: true, source: 'default' };
    expect(contextIndexSwitch({}, null)).toEqual(on);
    expect(contextIndexSwitch({}, { draft: { contextIndex: false } })).toEqual(on);
    expect(contextIndexSwitch({}, { draft: { contextIndex: true } })).toEqual(on);
    expect(contextIndexSwitch({ TM8_CONTEXT_INDEX: 'off' }, null)).toEqual(on);
    expect(contextIndexSwitch({ TM8_CONTEXT_INDEX: '0' }, { draft: { contextIndex: false } })).toEqual(on);
  });

  it('a resume renders it too: the recorded source, else default; the env never turns it off', () => {
    expect(contextIndexForResume({}, 'profile')).toEqual({ source: 'profile' });
    expect(contextIndexForResume({}, null)).toEqual({ source: 'default' });
    expect(contextIndexForResume({ TM8_CONTEXT_INDEX: 'off' }, 'env')).toEqual({ source: 'env' });
  });

  it('off: the manifest carries no index and the prompt keeps <skills>', () => {
    const { manifest, prompt } = compose(ctx({ skillEquips: [skillRow(1)] }));
    expect(manifest.contextIndex).toBeUndefined();
    expect(manifest.context?.index).toBeUndefined();
    expect(prompt.system).toContain('<skills>');
    expect(prompt.system).not.toContain('<context_index');
  });
});

describe('on: one index for skills, references and teammates', () => {
  const linked = [
    { entityId: 'doc-1', kind: 'doc', link: 'relates_to', title: 'Doc one' },
    { entityId: 'mate-1', kind: 'team_member', link: 'relates_to', title: 'Mate' },
    { entityId: 'persona', kind: 'team_member', link: 'relates_to', title: 'Self' },
    { entityId: 'ws-1', kind: 'work_session', link: 'relates_to', title: null },
  ];
  const context = ctx({
    tasks: [task({ linked, linkedTotal: linked.length, attachments: [{ fileEntityId: 'file-1', name: 'spec.pdf', mime: 'application/pdf' }] })],
    skillEquips: [skillRow(1)],
    headers: [docHeader('doc-1')],
  });

  it('renders the groups with headers inside untrusted_data and load pointers from loadPointerFor', () => {
    const { manifest, prompt } = compose(context, { on: true });
    expect(prompt.system).toContain(serializeContextIndex(manifest.contextIndex!));
    expect(prompt.system).not.toContain('<skills>');
    const names = manifest.contextIndex!.groups.filter((g) => g.entries.length > 0).map((g) => [g.name, g.entries.map((e) => e.id)]);
    expect(names).toEqual([
      ['references', ['doc-1', 'ws-1']],
      ['teammates', ['mate-1']],
      ['skills', ['s1']],
    ]);
    // The default pointer is said once, in the instruction (D5 ii), not on each line.
    expect(prompt.system).toContain('<entry id="doc-1" kind="doc"');
    expect(prompt.system).toContain('<entry id="s1" kind="skill"');
    expect(prompt.system).not.toContain('load="tm8 entity context doc-1"');
    expect(manifest.context?.index).toMatchObject({ source: 'env' });
    expect(manifest.context?.index?.caps).toContainEqual({ groups: ['references', 'teammates'], cap: BYTE_BUDGETS.referenceIndex });
    // Files are never index entries: the task's own file is in <attachments>.
    expect(prompt.system).not.toContain('<entry id="file-1"');
    expect(prompt.task).toContain('<file entity_id="file-1" mime="application/pdf" />');
  });

  it('records each entry at the bytes the prompt renders, and the index bytes exactly', () => {
    const { manifest } = compose(context, { on: true });
    const rendered = new Map(manifest.contextIndex!.groups.flatMap((g) => g.entries.map((e) => [e.id, contextEntryBytes(e)])));
    for (const entry of manifest.context!.entries!.filter((e) => e.group !== 'memories' && e.kind !== 'file')) {
      expect(entry.bytes).toBe(rendered.get(entry.entityId));
    }
    expect(manifest.context!.index!.bytes).toBe(utf8Bytes(serializeContextIndex(manifest.contextIndex!)) + 1);
  });
});

describe('on: the trim records every drop (§2.3)', () => {
  it('references over their 8 KiB sub-cap lose summaries first, then whole entries — all recorded, every whenToUse whole', () => {
    // 150: past what even the handed-back title room can hold, so whole entries go too.
    const linked = Array.from({ length: 150 }, (_, i) => ({ entityId: `doc-${i}`, kind: 'doc', link: 'relates_to', title: `Doc ${i}` }));
    const { manifest, prompt } = compose(ctx({
      tasks: [task({ linked, linkedTotal: linked.length })],
      headers: linked.map((l) => docHeader(l.entityId)),
    }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'references')!;
    expect(group.omitted).toBeGreaterThan(0);
    const dropped = manifest.context!.dropped!.filter((d) => d.group === 'references' && d.reason === 'byte-budget');
    expect(dropped.filter((d) => d.level === 'entry')).toHaveLength(group.omitted);
    expect(dropped.filter((d) => d.level === 'summary').length)
      .toBe(group.entries.filter((e) => e.summaryDropped).length);
    expect(dropped.filter((d) => d.level === 'header')).toEqual([]);
    const states = manifest.context!.entries!.filter((e) => e.group === 'references').map((e) => e.state);
    expect(states).toContain('summary-dropped');
    expect(states).not.toContain('header-dropped');
    for (const e of group.entries) expect(prompt.system).toContain(`&quot;whenToUse&quot;:&quot;open ${e.id} when designing&quot;`);
    expect(prompt.system).toContain(`omitted="${group.omitted}" fetch="tm8 entity context task-1 --sections connections"`);
    expect(utf8Bytes(`${prompt.system}\n\n${prompt.task}`)).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
  });

  it('hands the task turn\'s title room back to the index: past the baseline\'s reservation, to within an entry of the ceiling', () => {
    // The baseline lists every linked title; the titles the index names leave
    // the task turn (≈ 4 KB for these). Fitted against the baseline alone, the
    // prompt would end that far under the ceiling; handed back, under two entries.
    const linked = Array.from({ length: 150 }, (_, i) => ({ entityId: `doc-${i}`, kind: 'doc', link: 'relates_to', title: `A longer linked document title, number ${i}` }));
    const { manifest, prompt } = compose(ctx({
      tasks: [task({ linked, linkedTotal: linked.length })],
      headers: linked.map((l) => docHeader(l.entityId)),
    }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'references')!;
    expect(group.omitted).toBeGreaterThan(0);
    const total = utf8Bytes(`${prompt.system}\n\n${prompt.task}`);
    expect(total).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
    const perEntry = utf8Bytes(serializeContextEntry(group.entries[0]!)) + 1;
    // Less the room held back for the v2 task context the spawn path embeds.
    expect(BYTE_BUDGETS.combinedInitialInjection - TASK_CONTEXT_RESERVE_V2 - total).toBeLessThan(perEntry * 2);
    expect(prompt.task).not.toContain('A longer linked document title, number 0');
  });

  it('a v2 launch never inlines the task body, and the index leaves the task context its room', () => {
    // v1's review #832 (an index buying room by moving an inline body out) has
    // no v2 analogue: the body arrives in the DTO the spawn path embeds, and the
    // fit holds TASK_CONTEXT_RESERVE_V2 back for it.
    const linked = Array.from({ length: 60 }, (_, i) => ({ entityId: `doc-${i}`, kind: 'doc', link: 'relates_to', title: `A long linked document title, number ${i} ${'t'.repeat(60)}` }));
    for (const size of [5000, 12000, 20000]) {
      const context = ctx({ tasks: [task({ description: 'd'.repeat(size), linked, linkedTotal: linked.length })], headers: linked.map((l) => docHeader(l.entityId)) });
      const { manifest, prompt } = compose(context, { on: true });
      expect(manifest.promptVersion).toBe('2');
      expect(prompt.task, `description ${size}`).not.toContain('d'.repeat(100));
      const total = utf8Bytes(`${prompt.system}\n\n${prompt.task}`);
      expect(total + TASK_CONTEXT_RESERVE_V2, `description ${size}`).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
    }
  });

  it('skills take what remains: a whole-entry skill drop is byte-budget in every record', () => {
    const rows = Array.from({ length: 400 }, (_, i) => skillRow(i));
    const { manifest, prompt } = compose(ctx({ skillEquips: rows }), { on: true });
    const skills = manifest.contextIndex!.groups.find((g) => g.name === 'skills')!;
    expect(skills.omitted).toBeGreaterThan(0);
    expect(manifest.skills).toHaveLength(skills.entries.length);
    expect(manifest.droppedSkills).toHaveLength(skills.omitted);
    expect(manifest.effectiveSkills!.skipped.filter((s) => s.reason === 'byte-budget')).toHaveLength(skills.omitted);
    const drops = manifest.context!.dropped!.filter((d) => d.group === 'skills' && d.reason === 'byte-budget');
    expect(drops.filter((d) => d.level === 'entry')).toHaveLength(skills.omitted);
    expect(drops.filter((d) => d.level === 'summary')).toHaveLength(skills.entries.filter((e) => e.summaryDropped).length);
    expect(utf8Bytes(`${prompt.system}\n\n${prompt.task}`)).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
  });
});

describe('on: I6 selected references (the #759 seam)', () => {
  const linked = [
    { entityId: 'doc-kept', kind: 'doc', link: 'relates_to', title: 'Kept' },
    { entityId: 'mate-1', kind: 'team_member', link: 'relates_to', title: 'Mate' },
    { entityId: 'ws-1', kind: 'work_session', link: 'relates_to', title: null },
  ];
  const selected = (references: NonNullable<SpawnContext['references']>, extra: Partial<SpawnContext> = {}) => ctx({
    tasks: [task({
      linked: [...linked, { entityId: 'doc-unticked', kind: 'doc', link: 'relates_to', title: 'Unticked' }],
      linkedTotal: linked.length + 1,
      attachments: [{ fileEntityId: 'file-unticked', name: 'a.txt', mime: 'text/plain' }],
    })],
    references,
    contextAudit: {
      selectedGroups: ['references'],
      memoryVia: [],
      dropped: [
        { entityId: 'doc-unticked', kind: 'doc', group: 'references', reason: 'not-selected' },
        { entityId: 'file-unticked', kind: 'file', group: 'references', reason: 'not-selected' },
      ],
    },
    ...extra,
  });

  it('renders the exact selected set in its order, not the defaults, and a rendered selection-only id is no longer not-rendered', () => {
    const { manifest, prompt } = compose(selected([
      { entityId: 'art-pick', kind: 'artifact', title: 'Picked', via: 'selection' },
      { entityId: 'doc-kept', kind: 'doc', title: 'Kept', via: 'linked', link: 'relates_to' },
    ], { headers: [docHeader('art-pick')] }), { on: true });
    const groups = new Map(manifest.contextIndex!.groups.map((g) => [g.name, g.entries]));
    // Selected references lead, in the selected order; a linked row of a kind
    // selection cannot name (the work session) still comes from the task.
    expect(groups.get('references')!.map((e) => [e.id, e.via])).toEqual([
      ['art-pick', 'selection'],
      ['doc-kept', 'linked'],
      ['ws-1', 'linked'],
    ]);
    expect(groups.get('teammates')!.map((e) => e.id)).toEqual(['mate-1']);
    expect(prompt.system).toContain('<entry id="art-pick" kind="artifact"');
    expect(prompt.system).not.toContain('doc-unticked');
    const refs = manifest.context!.entries!.filter((e) => e.group === 'references').map((e) => [e.entityId, e.via]);
    expect(refs).toEqual([['art-pick', 'selection'], ['doc-kept', 'linked'], ['ws-1', 'linked']]);
    expect(manifest.context!.dropped).toEqual([
      { entityId: 'doc-unticked', kind: 'doc', group: 'references', reason: 'not-selected' },
      { entityId: 'file-unticked', kind: 'file', group: 'references', reason: 'not-selected' },
    ]);
  });

  it('a selected reference the trim drops is byte-budget only, never also not-rendered', () => {
    // 150: past what the ceiling holds even with the default load pointer left off the lines (D5 ii).
    const picks = Array.from({ length: 150 }, (_, i) => ({ entityId: `art-${i}`, kind: 'artifact', title: `Art ${i}`, via: 'selection' as const }));
    const { manifest } = compose(selected(picks, { headers: picks.map((p) => docHeader(p.entityId)) }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'references')!;
    expect(group.omitted).toBeGreaterThan(0);
    const drops = manifest.context!.dropped!;
    expect(drops.filter((d) => d.reason === 'not-rendered')).toEqual([]);
    const keys = drops.filter((d) => d.level === 'entry').map((d) => `${d.group}:${d.entityId}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(drops.filter((d) => d.group === 'references' && d.reason === 'byte-budget' && d.level === 'entry')).toHaveLength(group.omitted);
  });
});

describe('carry-overs from #741', () => {
  it('(b) a skill skipped as missing is recorded in context.dropped', () => {
    const { manifest } = compose(ctx({ skillEquips: [skillRow(1, { missing: true } as Partial<ResolvedSkillRow>)] }));
    expect(manifest.effectiveSkills!.skipped).toEqual([expect.objectContaining({ entityId: 's1', reason: 'missing' })]);
    expect(manifest.context!.dropped).toContainEqual({ entityId: 's1', kind: 'skill', group: 'skills', reason: 'missing' });
  });

  it('(a) a resume replays the launch\'s effective-skill plugins instead of re-deriving them', () => {
    const { manifest } = compose(ctx(), { replay: ['sales'], installed: ['marketing@synced', 'sales@synced'] });
    expect(manifest.launch.command).toBe('claude plugins=sales');
    expect(manifest.launch.harness?.plugins?.allowed).toEqual([{ id: 'sales@synced', source: 'effective-skill', granularity: 'plugin' }]);
  });
});

describe('I5a follow-ups (a) (b) (d): no repeated titles, unread declared, derived text cut short', () => {
  const linked = [
    { entityId: 'doc-1', kind: 'doc', link: 'relates_to', title: 'Doc one' },
    { entityId: 'doc-2', kind: 'doc', link: 'relates_to', title: 'Doc two' },
  ];
  const long = 'derived text '.repeat(40); // 520 chars
  const context = ctx({
    tasks: [task({ linked, linkedTotal: 46 })],
    headers: [
      docHeader('doc-1', long),
      { ...docHeader('doc-2', long), source: 'authored', whenToUse: 'w'.repeat(300), clipped: ['keywords', 'whenToUse'] },
    ],
  });

  it('(d) cuts a DERIVED summary to INDEX_DERIVED_HEADER_CHARS and declares it; a whenToUse and authored text are untouched', () => {
    const { manifest, prompt } = compose(context, { on: true });
    const refs = manifest.contextIndex!.groups.find((g) => g.name === 'references')!;
    const derived = refs.entries.find((e) => e.id === 'doc-1')!;
    expect(Array.from(derived.header!.summary!)).toHaveLength(INDEX_DERIVED_HEADER_CHARS);
    expect(derived.header!.summary!.endsWith('…')).toBe(true);
    expect(derived.clipped).toEqual(['summary']);
    const authored = refs.entries.find((e) => e.id === 'doc-2')!;
    expect(authored.header!.summary).toBe(long);
    expect(authored.header!.whenToUse).toBe('w'.repeat(300));
    // An authored clip already declared by resolveHeaders is carried, not
    // re-cut; `keywords` is not text the index shows, so it is not named.
    expect(authored.clipped).toEqual(['whenToUse']);
    expect(prompt.system).toContain('clipped="summary"');
    expect(prompt.system).toContain('clipped="whenToUse"');
    expect(prompt.system).not.toContain('keywords');
  });

  it('(d) redacts a credential BEFORE the cut, so a cut through one never ships its prefix', () => {
    // The token starts inside the 200 kept characters and ends past them: cut
    // first, `sk-` plus 12 characters is too short for the pattern.
    const secret = `${'a'.repeat(183)} sk-${'Z'.repeat(40)} tail`;
    const { manifest, prompt } = compose(ctx({
      tasks: [task({ linked: [linked[0]!], linkedTotal: 1 })],
      headers: [{ ...docHeader('doc-1', secret), whenToUse: secret }],
    }), { on: true });
    const entry = manifest.contextIndex!.groups.find((g) => g.name === 'references')!.entries[0]!;
    expect(entry.header!.summary).toBe(`${'a'.repeat(183)} [credential-red…`);
    // A whenToUse is never cut (task 01a0da5a): it arrives whole, redacted.
    expect(entry.header!.whenToUse!.startsWith(`${'a'.repeat(183)} [credential-redacted`)).toBe(true);
    expect(entry.header!.whenToUse!.endsWith(' tail')).toBe(true);
    expect(entry.clipped).toEqual(['summary']);
    expect(prompt.system).not.toContain('sk-Z');
  });

  it('(b) links past the spawn read are the references group\'s omitted count, with the command that lists them', () => {
    const { manifest, prompt } = compose(context, { on: true });
    const refs = manifest.contextIndex!.groups.find((g) => g.name === 'references')!;
    expect(refs.omitted).toBe(44);
    expect(refs.fetch).toBe('tm8 entity context task-1 --sections connections');
    expect(prompt.system).toContain('<group name="references" count="2" omitted="44" fetch="tm8 entity context task-1 --sections connections">');
    // The audit keeps recording the same number.
    expect(manifest.context!.groups.references).toMatchObject({ unread: 44 });
  });

  it('(b) a selected reference set replaces the default links, so nothing unread is declared', () => {
    const selected = ctx({
      ...context,
      references: [{ entityId: 'doc-1', kind: 'doc', title: 'Doc one', via: 'selection' }],
    });
    const { manifest } = compose(selected, { on: true });
    expect(manifest.contextIndex!.groups.find((g) => g.name === 'references')!.omitted).toBe(0);
  });

  it('(a) the v1 snapshot drops only the titles the index names; <linked> keeps every id and the unread count', () => {
    const prompt = storedV1(compose(context, { on: true }).manifest);
    expect(prompt.task).toContain('<entity id="doc-1" kind="doc" link="relates_to" />');
    expect(prompt.task).toContain('<entity id="doc-2" kind="doc" link="relates_to" />');
    expect(prompt.task).toContain('omitted="44"');
    expect(prompt.task).not.toContain('type="linked-names"');
  });

  it('(a) off: the snapshot is byte-identical to before (titles in linked-names)', () => {
    const { manifest } = compose(context);
    const prompt = storedV1(manifest);
    expect(manifest.contextIndex).toBeUndefined();
    expect(prompt.task).toContain(untrustedData({
      type: 'linked-names',
      body: JSON.stringify([{ entityId: 'doc-1', name: 'Doc one' }, { entityId: 'doc-2', name: 'Doc two' }]),
    }));
  });
});

describe('I5b: memory collapse (§10 Q1)', () => {
  const statement = (tag: string, n: number, extra = ''): string => `${tag} claim ${n} ${'m'.repeat(1500)}${extra}`;
  // 12 memories × ~1.5 KB ≈ 18 KB against the 12 KiB default.
  const withMemories = (texts: string[], via: ContextVia[], extra: Partial<SpawnContext> = {}) =>
    ctx({
      teamMember: { ...member, memories: texts, memoryIds: texts.map((_, i) => `mem-${i}`) },
      contextAudit: { selected: false, memoryVia: via, dropped: [] },
      ...extra,
    });

  it('collapses in the stated order with no rank: teammate > task > requested, unverified first, oldest first', () => {
    const texts = [
      statement('t', 0, ' [verified]'), statement('t', 1), statement('t', 2),
      statement('k', 3), statement('k', 4),
      statement('r', 5), statement('r', 6), statement('r', 7), statement('r', 8), statement('r', 9), statement('r', 10), statement('r', 11),
    ];
    const via = ['teammate', 'teammate', 'teammate', 'task', 'task', ...Array(7).fill('requested')] as ContextVia[];
    const collapse = collapseMemories({ texts, ids: texts.map((_, i) => `mem-${i}`), via, legacy: [], cap: BYTE_BUDGETS.memoryInjection });
    expect(collapse.rank).toBe('none');
    // Unverified teammate memories oldest first, then the verified one, then task ones.
    expect(collapse.collapsed.slice(0, 4)).toEqual([1, 2, 0, 3]);
    expect(collapse.used).toBeLessThanOrEqual(BYTE_BUDGETS.memoryInjection);
    expect(collapse.borrowed).toBe(0);
  });

  it('collapses what came down from a parent teammate before the teammate’s own', () => {
    const texts = Array.from({ length: 10 }, (_, i) => statement('i', i));
    const via = [...Array(5).fill('teammate'), ...Array(5).fill('inherited')] as ContextVia[];
    const collapse = collapseMemories({ texts, ids: texts.map((_, i) => `mem-${i}`), via, legacy: [], cap: BYTE_BUDGETS.memoryInjection });
    expect(collapse.collapsed.length).toBeGreaterThan(0);
    expect(collapse.collapsed.every((i) => via[i] === 'inherited')).toBe(true);
  });

  it('with a Jev rank: lowest score first, and a critical memory never collapses', () => {
    const texts = Array.from({ length: 12 }, (_, i) => statement('j', i));
    const ids = texts.map((_, i) => `mem-${i}`);
    const scores = ids.map((id, i) => ({ entityId: id, score: i === 0 ? 0.5 : 2.6, critical: i !== 0 }));
    const collapse = collapseMemories({ texts, ids, via: ids.map(() => 'selection' as const), legacy: [], scores, cap: BYTE_BUDGETS.memoryInjection });
    expect(collapse.rank).toBe('jev');
    expect(collapse.collapsed).toEqual([0]);
    // Eleven critical memories do not fit 12 KiB: they borrow, and it is recorded.
    expect(collapse.borrowed).toBe(collapse.used - BYTE_BUDGETS.memoryInjection);
    expect(collapse.borrowed).toBeGreaterThan(0);
  });

  it('every memory is an index entry (launch card v3), never a whole <memory>; the legacy text-only remainder stays', () => {
    const texts = Array.from({ length: 3 }, (_, i) => statement('t', i, i === 1 ? ' [disputed]' : ''));
    const context = ctx({
      teamMember: { ...member, memories: [...texts, 'a legacy note with no id'], memoryIds: texts.map((_, i) => `mem-${i}`) },
      contextAudit: { selected: false, memoryVia: texts.map(() => 'teammate' as const), dropped: [] },
    });
    const { manifest, prompt } = compose(context, { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'memories')!;
    expect(group.entries.map((e) => e.id)).toEqual(['mem-0', 'mem-1', 'mem-2']);
    expect(group.entries.every((e) => e.load === `tm8 entity context ${e.id}` && e.excerpt === true)).toBe(true);
    expect(group.entries[1]!.tag).toBe('disputed');
    // The prefix rule holds: no id'd memory is text any more.
    expect(manifest.context!.memoryIds).toEqual([]);
    expect(manifest.agent.memory).toEqual(['a legacy note with no id']);
    // Only the excerpt ships; the whole statement is behind the load pointer.
    expect(prompt.system).not.toContain('m'.repeat(300));
    expect(prompt.system).toContain('a legacy note with no id');
    expect(prompt.system).toContain('<group name="memories" count="3"');
    expect(manifest.context!.dropped!.filter((d) => d.group === 'memories')).toEqual([]);
    expect(manifest.context!.entries!.filter((e) => e.group === 'memories').map((e) => e.state)).toEqual(['collapsed', 'collapsed', 'collapsed']);
  });

  it('never refuses over memories: critical ones that overflow are index entries trimmed like any other', () => {
    const texts = Array.from({ length: 12 }, (_, i) => `c${i} ${'z'.repeat(3000)}`);
    const ids = texts.map((_, i) => `mem-${i}`);
    const context = withMemories(texts, ids.map(() => 'selection' as const), {
      memoryScores: ids.map((entityId) => ({ entityId, score: 3, critical: true })),
    });
    const { manifest, prompt } = compose(context, { on: true });
    expect(manifest.contextIndex!.groups.find((g) => g.name === 'memories')!.entries.length).toBeGreaterThan(0);
    expect(utf8Bytes(`${prompt.system}\n\n${prompt.task}`)).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
  });

  it('off: memories are never collapsed and nothing about them is recorded', () => {
    const texts = Array.from({ length: 6 }, (_, i) => statement('t', i));
    const { manifest } = compose(withMemories(texts, texts.map(() => 'teammate' as const)));
    expect(manifest.agent.memory).toHaveLength(6);
    expect(manifest.context!.budgets).toBeUndefined();
    expect(manifest.context!.dropped!.filter((d) => d.level === 'body')).toEqual([]);
  });

  it('a profile\'s contextBudgets replace the node defaults', () => {
    expect(contextBudgetsFrom({ draft: { contextBudgets: { memories: 4096, references: -1, skills: 2.5 } } })).toEqual({ memories: 4096 });
    expect(contextIndexCaps('worker', { references: 2048, teammates: 1024, skills: 4096 })).toEqual([
      { groups: ['memories'], cap: BYTE_BUDGETS.memoryInjection },
      { groups: ['references'], cap: 2048 },
      { groups: ['teammates'], cap: 1024 },
      { groups: ['skills'], cap: 4096 },
      // The space's tools: a node default no profile budget replaces (Tools v2 PR-E).
      { groups: ['tools'], cap: BYTE_BUDGETS.toolIndex },
    ]);
    expect(contextIndexCaps('dispatcher')[2]).toEqual({ groups: ['teammates'], cap: BYTE_BUDGETS.rosterIndex });
  });

  it('a profile\'s contextFloors are read the same way, 0..3 only', () => {
    expect(contextFloorsFrom({ draft: { contextFloors: { memories: 1, skills: 3.5, references: -1, teammates: 0.5 } } })).toEqual({ memories: 1, teammates: 0.5 });
    expect(contextFloorsFrom(null)).toEqual({});
  });
});

describe('I7: the launch sheet\'s per-launch budget override (§10 Q5.4)', () => {
  const texts = Array.from({ length: 6 }, (_, i) => `claim ${i} ${'m'.repeat(1500)}`);
  const context = () => ctx({
    teamMember: { ...member, memories: texts, memoryIds: texts.map((_, i) => `mem-${i}`) },
    contextAudit: { selected: false, memoryVia: texts.map(() => 'teammate' as const), dropped: [] },
  });

  it('replaces the profile\'s budget for this launch, and is recorded where resume and the audit read it', () => {
    // The memories group's cap is the default…
    expect(compose(context(), { on: true }).manifest.context!.index!.caps).toContainEqual({ groups: ['memories'], cap: BYTE_BUDGETS.memoryInjection });
    // …and the override under a 4 KiB one.
    const { manifest } = compose(context(), { on: true, request: { ...request, contextBudgets: { memories: 4096 } } });
    expect(manifest.context!.index!.caps).toContainEqual({ groups: ['memories'], cap: 4096 });
    expect(manifest.context!.budgets).toMatchObject({ launch: { memories: 4096 } });
    expect(manifest.context!.budgets!.warning).toBeUndefined();
    expect(manifest.launch.contextBudgets).toEqual({ memories: 4096 });
  });

  it('is lenient: budgets that cannot fit the prompt are warned and recorded, never refused', () => {
    const { manifest, prompt } = compose(context(), { on: true, request: { ...request, contextBudgets: { memories: 30_000 } } });
    expect(manifest.context!.budgets!.warning).toMatchObject({ code: 'context_budgets_over_ceiling', promised: 30_000 + BYTE_BUDGETS.referenceIndex });
    expect(utf8Bytes(`${prompt.system}\n\n${prompt.task}`)).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
  });

  it('with the index off it changes nothing but is still recorded', () => {
    const { manifest } = compose(context(), { request: { ...request, contextBudgets: { memories: 1024 } } });
    expect(manifest.agent.memory).toHaveLength(6);
    expect(manifest.context!.budgets).toEqual({ launch: { memories: 1024 } });
  });

  it('a resume replays it; a malformed record is dropped alone, never the selection with it', () => {
    expect(replayedSelection({ contextBudgets: { skills: 2048 } } as never)).toEqual({ contextBudgets: { skills: 2048 } });
    expect(replayedSelection({ contextBudgets: { skills: 'lots' }, selection: { memoryIds: [] } } as never)).toEqual({ selection: { memoryIds: [] } });
  });
});

describe('entries × dropped (index on): an id is shown with a summary or body drop, never with any other', () => {
  it('holds for a summary-dropped reference and an entry-dropped skill in one launch, memories as entries', () => {
    const texts = Array.from({ length: 12 }, (_, i) => `claim ${i} ${'m'.repeat(1500)}`);
    const linked = Array.from({ length: 40 }, (_, i) => ({ entityId: `doc-${i}`, kind: 'doc', link: 'relates_to', title: `Doc ${i}` }));
    const { manifest } = compose(ctx({
      teamMember: { ...member, memories: texts, memoryIds: texts.map((_, i) => `mem-${i}`) },
      contextAudit: { selected: false, memoryVia: texts.map(() => 'teammate' as const), dropped: [] },
      tasks: [task({ linked, linkedTotal: linked.length })],
      headers: linked.map((l) => docHeader(l.entityId)),
      skillEquips: Array.from({ length: 300 }, (_, i) => skillRow(i)),
    }), { on: true });
    const entries = manifest.context!.entries!;
    const dropped = manifest.context!.dropped!;
    const shown = new Set(entries.map((e) => `${e.group}:${e.entityId}`));
    const key = (d: { group: string; entityId: string }): string => `${d.group}:${d.entityId}`;

    // Each case is present in this launch.
    expect(entries.some((e) => e.group === 'memories')).toBe(true);
    const summaryRef = dropped.find((d) => d.group === 'references' && d.level === 'summary');
    expect(summaryRef && shown.has(key(summaryRef))).toBe(true);
    const entrySkill = dropped.find((d) => d.group === 'skills' && d.level === 'entry');
    expect(entrySkill && !shown.has(key(entrySkill))).toBe(true);

    // The invariant, over every drop.
    for (const drop of dropped) {
      if (shown.has(key(drop))) expect(['summary', 'body']).toContain(drop.level);
    }
    // No id is dropped twice at the same level.
    const seen = new Set(dropped.map((d) => `${key(d)}:${d.reason}:${d.level ?? ''}`));
    expect(seen.size).toBe(dropped.length);
  });
});

describe('I8: a dispatcher\'s roster is its teammates group (design 01a0d348 §8 I8, headers T6)', () => {
  const dispatcherRequest: SpawnRequest = { spaceId: 'space', teamMemberId: 'persona', mode: 'dispatcher' };
  const dispatcher: SpawnContext['teamMember'] = { ...member, name: 'Dispatcher', mode: 'dispatcher' };
  const mate = (i: number) => ({ entityId: `tm-${i}`, name: `Mate ${i}`, mode: i % 2 ? 'worker' : null, model: `model-${i}` });
  const mateHeader = (i: number, source: SelectionHeader['source'] = 'derived'): SelectionHeader => ({
    entityId: `tm-${i}`, kind: 'team_member', name: `Mate ${i}`, whenToUse: `role ${i}: backend reviewer`,
    summary: `persona ${i} `.repeat(60), keywords: [], source, stale: false, bytes: 2048, loadPointer: `tm8 entity context tm-${i}`,
  });
  const roster = (n: number, total = n): SpawnContext['roster'] => ({ members: Array.from({ length: n }, (_, i) => mate(i)), total });
  const dctx = (extra: Partial<SpawnContext> = {}): SpawnContext => ctx({ tasks: [], teamMember: dispatcher, ...extra });

  function composeDispatcher(context: SpawnContext, opts: { on?: boolean; snapshot?: Record<string, unknown> } = {}) {
    const manifest = composeManifest({
      sessionId: 'session', request: dispatcherRequest, context, launch: resolveLaunchConfig(dispatcherRequest, context, {}),
      workdir: { mode: 'project', path: '/repo' }, baseUrl: 'http://localhost', homeDir: HOME,
      agentConfigDir: `${HOME}/.claude`, now: new Date('2026-09-24T00:00:00Z'),
      command: (plugins) => `claude plugins=${plugins.join(',')}`,
      ...(opts.snapshot
        ? { interactionProfile: { profileId: 'p', profileVersion: 1, templateKey: 'tm8.chat.core', templateVersion: 1, source: 'space_default' as const, resolvedHash: 'h', pinRevision: 1, snapshot: opts.snapshot } }
        : {}),
      ...(opts.on ? { contextIndex: { source: 'env' as const } } : {}),
    });
    return { manifest, prompt: composePrompt(manifest, { sessionId: 'session', baseUrl: 'http://localhost' }) };
  }

  it('on: renders every roster teammate as a teammates entry — mode and model as control attributes, header text only inside untrusted_data', () => {
    const { manifest, prompt } = composeDispatcher(dctx({
      roster: { members: [...roster(3)!.members, { entityId: 'persona', name: 'Dispatcher', mode: 'dispatcher', model: null }], total: 4 },
      headers: [0, 1, 2].map((i) => mateHeader(i)),
    }), { on: true });
    expect(manifest.mode).toBe('dispatcher');
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!;
    // The dispatcher itself is never on its own roster.
    expect(group.entries.map((e) => e.id)).toEqual(['tm-0', 'tm-1', 'tm-2']);
    expect(group.entries.every((e) => e.via === 'roster' && e.kind === 'team_member' && e.load === `tm8 entity context ${e.id}`)).toBe(true);
    expect(group.fetch).toBe('tm8 entity query --kind team_member');
    const line = prompt.system.split('\n').find((l) => l.includes('id="tm-1"'))!;
    expect(line).toContain('mode="worker" model="model-1"');
    // A null mode is not rendered, never rendered empty.
    expect(prompt.system.split('\n').find((l) => l.includes('id="tm-0"'))).not.toContain('mode=');
    // The name and the header are untrusted text: inside the entry-header block, never an attribute.
    expect(line).not.toContain('Mate 1');
    expect(prompt.system).toContain(untrustedData({ type: 'entry-header', encoding: 'escaped-json', body: JSON.stringify({
      name: 'Mate 1', whenToUse: 'role 1: backend reviewer', summary: `${'persona 1 '.repeat(60).slice(0, INDEX_DERIVED_HEADER_CHARS - 1)}…`,
    }) }));
    expect(manifest.context!.entries!.filter((e) => e.group === 'teammates').map((e) => [e.entityId, e.via])).toEqual([
      ['tm-0', 'roster'], ['tm-1', 'roster'], ['tm-2', 'roster'],
    ]);
  });

  // D1 (task 01a0da5a, doc 01a0da65, PR #832): a sub-cap governs an entry's
  // DETAIL only. Over rosterIndex a roster sheds summaries, never a whenToUse;
  // each teammate's floor (line, name, role) borrows from the 32 KiB ceiling,
  // and whole entries go only when the ceiling itself is short.
  it('on: a roster over rosterIndex sheds summaries first and keeps every whenToUse (D1) — every drop recorded, the rest declared', () => {
    const n = DISPATCHER_ROSTER_READ_MAX;
    const { manifest, prompt } = composeDispatcher(dctx({ roster: roster(n, n + 7), headers: Array.from({ length: n }, (_, i) => mateHeader(i)) }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!;
    const drops = manifest.context!.dropped!.filter((d) => d.group === 'teammates');
    const summaryDrops = drops.filter((d) => d.level === 'summary');
    const entryDrops = drops.filter((d) => d.level === 'entry');
    expect(summaryDrops.length).toBeGreaterThan(0);
    expect(drops.filter((d) => d.level === 'header')).toEqual([]);
    expect(drops.every((d) => d.reason === 'byte-budget' && d.kind === 'team_member')).toBe(true);
    // Every teammate shown carries its role whole: the floor is never cut on its own.
    expect(group.entries.length).toBeGreaterThan(0);
    for (const e of group.entries) {
      expect(e.headerDropped).not.toBe(true);
      expect(prompt.system).toContain(`&quot;whenToUse&quot;:&quot;role ${e.id.slice(3)}: backend reviewer&quot;`);
    }
    expect(summaryDrops.length).toBe(group.entries.filter((e) => e.summaryDropped).length);
    // Conserved: every roster row read is shown or dropped whole, and the rows past the read are counted.
    expect(group.entries.length + entryDrops.length).toBe(n);
    expect(group.omitted).toBe(entryDrops.length + 7);
    expect(manifest.context!.groups!.teammates).toEqual({ mode: 'default', reason: 'not-selectable', unread: 7 });
    // The prompt stays under the ceiling, and declares the omission with the command that lists it.
    expect(utf8Bytes(`${prompt.system}\n\n${prompt.task}`)).toBeLessThanOrEqual(BYTE_BUDGETS.combinedInitialInjection);
    expect(prompt.system).toContain(`<group name="teammates" count="${group.entries.length}" omitted="${group.omitted}" fetch="tm8 entity query --kind team_member">`);
    expect(manifest.context!.index).toMatchObject({ caps: expect.arrayContaining([{ groups: ['teammates'], cap: BYTE_BUDGETS.rosterIndex }]) });
  });

  it('on: the profile\'s contextBudgets.teammates replaces rosterIndex: a tighter cap sheds more summaries, not teammates (D1)', () => {
    // 12: past a 2 KiB cap, but with room for summaries under the node's rosterIndex.
    const context = dctx({ roster: roster(12), headers: Array.from({ length: 12 }, (_, i) => mateHeader(i)) });
    const node = composeDispatcher(context, { on: true }).manifest;
    const tight = composeDispatcher(context, { on: true, snapshot: { draft: { contextBudgets: { teammates: 2048 } } } }).manifest;
    const mates = (m: typeof node) => m.contextIndex!.groups.find((g) => g.name === 'teammates')!.entries;
    const summaries = (m: typeof node) => mates(m).filter((e) => !e.summaryDropped).length;
    expect(summaries(node)).toBeGreaterThan(0);
    expect(summaries(tight)).toBeLessThan(summaries(node));
    // The ceiling has room, so the floor borrows past the 2 KiB cap: every teammate stays listed.
    expect(mates(tight)).toHaveLength(12);
    expect(mates(node)).toHaveLength(12);
    expect(tight.context!.index).toMatchObject({ caps: expect.arrayContaining([{ groups: ['teammates'], cap: 2048 }]), profileBudgets: ['teammates'] });
  });

  it('off: the dispatcher prompt and manifest are byte-identical with or without a roster in the context', () => {
    const bare = composeDispatcher(dctx());
    // Rows past the read too, so the manifest's `unread` count is off-gated as well.
    const withRoster = composeDispatcher(dctx({ roster: roster(26, 26 + 7), headers: Array.from({ length: 26 }, (_, i) => mateHeader(i)) }));
    expect(withRoster.prompt.system).toBe(bare.prompt.system);
    expect(withRoster.prompt.task).toBe(bare.prompt.task);
    expect(JSON.stringify(withRoster.manifest)).toBe(JSON.stringify(bare.manifest));
    expect(withRoster.prompt.system).not.toContain('<context_index');
    expect(withRoster.prompt.system).not.toContain('tm-0');
  });

  it('on, worker: the roster group keeps its linked-teammate shape (no roster, no roster fetch)', () => {
    const { manifest } = compose(ctx({
      tasks: [task({ linked: [{ entityId: 'tm-9', kind: 'team_member', link: 'relates_to', title: 'Mate 9' }], linkedTotal: 1 })],
    }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!;
    expect(group.entries.map((e) => [e.id, e.via])).toEqual([['tm-9', 'linked']]);
    expect(group.fetch).toBe('tm8 entity context task-1 --sections connections');
    expect(manifest.context!.groups!.teammates).toEqual({ mode: 'default', reason: 'not-selectable' });
  });
});

describe('launch card v3: files ride in <attachments>, and <linked> follows the picks', () => {
  const linked = [
    { entityId: 'doc-1', kind: 'doc', link: 'relates_to', title: 'Doc one' },
    { entityId: 'doc-2', kind: 'doc', link: 'relates_to', title: 'Doc two' },
    { entityId: 'persona', kind: 'team_member', link: 'relates_to', title: 'Self' },
  ];
  const attachments = [
    { fileEntityId: 'file-own-1', name: 'kept.pdf', mime: 'application/pdf' },
    { fileEntityId: 'file-own-2', name: 'unticked.log', mime: 'text/plain' },
  ];
  const picked = ctx({
    tasks: [task({ linked, linkedTotal: linked.length, attachments })],
    headers: [docHeader('doc-1'), docHeader('doc-2')],
    references: [
      { entityId: 'doc-1', kind: 'doc', title: 'Doc one', via: 'linked', link: 'relates_to' },
      { entityId: 'file-own-1', kind: 'file', title: 'kept.pdf', via: 'attached', link: 'attached_to', mime: 'application/pdf' },
      { entityId: 'file-picked', kind: 'file', title: 'picked.png', via: 'selection', mime: 'image/png' },
    ],
  });

  it('picked files and ticked task files are in <attachments> with the download command; an unticked task file is left out', () => {
    const { manifest, prompt } = compose(picked, { on: true });
    expect(prompt.task).toContain('<attachments count="2" fetch_with="tm8 file download &lt;file-entity-id&gt; --output &lt;path&gt;">');
    expect(prompt.task).toContain('<file entity_id="file-own-1" mime="application/pdf" />');
    expect(prompt.task).toContain('<file entity_id="file-picked" mime="image/png" />');
    expect(prompt.task).not.toContain('file-own-2');
    // Files are never index entries.
    const indexed = manifest.contextIndex!.groups.flatMap((g) => g.entries.map((e) => e.id));
    expect(indexed.filter((id) => id.startsWith('file-'))).toEqual([]);
    expect(manifest.context!.entries!.filter((e) => e.kind === 'file').map((e) => [e.entityId, e.via])).toEqual([
      ['file-own-1', 'attached'],
      ['file-picked', 'selection'],
    ]);
  });

  it('<linked> follows the picks: an unticked link leaves it; a ticked one keeps its id, named once (in the index)', () => {
    const { manifest, prompt } = compose(picked, { on: true });
    expect(manifest.contextIndex!.groups.find((g) => g.name === 'references')!.entries.map((e) => e.id)).toEqual(['doc-1']);
    expect(prompt.task).toContain('<entity id="doc-1" kind="doc" link="relates_to" />');
    expect(prompt.task).not.toContain('Doc one');
    expect(prompt.task).not.toContain('doc-2');
    // What no other section carries stays: the teammate's own link.
    expect(prompt.task).toContain('<entity id="persona" kind="team_member" link="relates_to" />');
    // A stored v1 manifest renders the same picks.
    expect(storedV1(manifest).task).toContain('<entity id="doc-1" kind="doc" link="relates_to" />');
  });

  it('a file is in exactly one section, and a fitted link is named once', () => {
    const { prompt } = compose(picked, { on: true });
    const all = `${prompt.system}\n${prompt.task}`;
    for (const id of ['file-own-1', 'file-picked']) {
      expect([...all.matchAll(/<file entity_id="([^"]+)"/g)].filter((m) => m[1] === id)).toHaveLength(1);
      expect(all).not.toContain(`<entry id="${id}"`);
      expect(all).not.toContain(`<entity id="${id}"`);
    }
    // Named by the index (its header name), never again in linked-names.
    expect(all.split('Doc doc-1').length - 1).toBe(1);
    expect(prompt.task).not.toContain('&quot;entityId&quot;:&quot;doc-1&quot;');
  });

  it('a ticked link the index drops for the budget keeps its <linked> identity line and its name', () => {
    // Twelve links whose whenToUse (never cut) is ~4 KB each: far past the 32 KB ceiling.
    const many = Array.from({ length: 12 }, (_, i) => ({ entityId: `doc-${i}`, kind: 'doc', link: 'relates_to', title: `Doc ${i}` }));
    const { manifest, prompt } = compose(ctx({
      tasks: [task({ linked: many, linkedTotal: many.length })],
      headers: many.map((l) => ({ ...docHeader(l.entityId), whenToUse: `open ${l.entityId} ${'w'.repeat(4000)}` })),
      references: many.map((l) => ({ entityId: l.entityId, kind: 'doc', title: l.title, via: 'linked' as const, link: 'relates_to' })),
    }), { on: true });
    const v1 = storedV1(manifest);
    // v2 renders the same <linked> identity line and name for a dropped link.
    expect(prompt.task).toContain('<linked task="task-1"');
    const fitted = new Set(manifest.contextIndex!.groups.find((g) => g.name === 'references')!.entries.map((e) => e.id));
    const dropped = manifest.context!.dropped!.filter((d) => d.group === 'references' && d.level === 'entry').map((d) => d.entityId);
    expect(dropped.length).toBeGreaterThan(0);
    const gone = dropped.find((id) => Number(id.slice(4)) < 16)!;
    expect(gone).toBeDefined();
    expect(fitted.has(gone)).toBe(false);
    // Its identity line and its name stay in the snapshot; a fitted one is named only by the index.
    expect(v1.task).toContain(`<entity id="${gone}" kind="doc" link="relates_to" />`);
    const named = (id: string): string => `&quot;entityId&quot;:&quot;${id}&quot;`;
    expect(v1.task).toContain(named(gone));
    const kept = [...fitted][0]!;
    expect(v1.task).not.toContain(named(kept));
    {
      const turn = prompt.task;
      expect(turn).toContain(`<entity id="${gone}" kind="doc" link="relates_to" />`);
      expect(turn).toContain(named(gone));
      expect(turn).not.toContain(named(kept));
    }
    // The references group also says how many it left out and how to list them.
    expect(prompt.system).toContain('fetch="tm8 entity context');
  });

  it('without a reference selection every task file is attached, once, and no link is repeated in <linked>', () => {
    const { manifest, prompt } = compose(ctx({ tasks: [task({ linked, attachments }), task({ id: 'task-2', attachments: [attachments[0]!] })], headers: [docHeader('doc-1')] }), { on: true });
    expect(prompt.task.match(/<file entity_id="file-own-1"/g)).toHaveLength(1);
    expect(prompt.task).toContain('<file entity_id="file-own-2"');
    expect(storedV1(manifest).task).toContain('<entity id="doc-1" kind="doc" link="relates_to" />');
    expect(prompt.task.match(/<entity id="doc-1" kind="doc" link="relates_to" \/>/g)).toHaveLength(1);
  });
});

describe('fitLaunchContextIndex: the pure budget step launch.preview calls', () => {
  it('every group keeps its first entry (minEntries 1); teammates give way first; drops are indexDropped', () => {
    const entry = (group: string, i: number) => ({
      id: `${group}-${i}`, kind: group === 'teammates' ? 'team_member' : 'doc', via: 'linked' as const,
      load: `tm8 entity context ${group}-${i}`, header: { name: `${group} ${i}`, whenToUse: 'w'.repeat(200) },
    });
    const candidates = (['memories', 'references', 'teammates', 'skills'] as const).map((name) => ({
      name, entries: [0, 1].map((i) => entry(name, i)), omitted: 0,
    }));
    const all = fitLaunchContextIndex({ candidates, mode: 'worker', budgets: {}, available: 1_000_000 });
    expect(indexDroppedOf(all)).toEqual([]);
    const room = (keep: Record<string, number>): number => utf8Bytes(serializeContextIndex({
      groups: candidates.map((g) => ({ ...g, entries: g.entries.slice(0, keep[g.name]), omitted: 2 - keep[g.name]! })),
    })) + 1;
    const kept = (available: number) => Object.fromEntries(
      fitLaunchContextIndex({ candidates, mode: 'worker', budgets: {}, available }).index.groups.map((g) => [g.name, g.entries.length]),
    );
    // Room for one of each: every group keeps its first.
    expect(kept(room({ memories: 1, references: 1, teammates: 1, skills: 1 }))).toEqual({ memories: 1, references: 1, teammates: 1, skills: 1 });
    // One short of the minimums: teammates give way first.
    expect(kept(room({ memories: 1, references: 1, teammates: 0, skills: 1 }))).toEqual({ memories: 1, references: 1, teammates: 0, skills: 1 });
    const tight = fitLaunchContextIndex({ candidates, mode: 'worker', budgets: {}, available: room({ memories: 1, references: 1, teammates: 0, skills: 1 }) });
    expect(indexDroppedOf(tight).map((d) => d.group)).toContain('teammates');
  });
});

describe('Decision 7: selection.teammateIds is the worker\'s teammates group (launch card v3)', () => {
  const picked = (id: string) => ({ entityId: id, name: `Mate ${id}`, mode: 'worker', model: 'claude-sonnet-5' });
  const linked = [{ entityId: 'tm-9', kind: 'team_member', link: 'relates_to', title: 'Mate 9' }];

  it('on: the selected teammates are the whole group, in order, via selection with the roster\'s columns; linked teammates give way', () => {
    const { manifest, prompt } = compose(ctx({
      tasks: [task({ linked, linkedTotal: 1 })],
      teammates: [picked('tm-2'), picked('tm-1')],
    }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!;
    expect(group.entries.map((e) => [e.id, e.via])).toEqual([['tm-2', 'selection'], ['tm-1', 'selection']]);
    expect(prompt.system.split('\n').find((l) => l.includes('id="tm-1"'))).toContain('mode="worker" model="claude-sonnet-5"');
    expect(manifest.context!.groups!.teammates).toEqual({ mode: 'selected' });
    expect(manifest.context!.entries!.filter((e) => e.group === 'teammates').map((e) => [e.entityId, e.via, e.rank])).toEqual([
      ['tm-2', 'selection', 1], ['tm-1', 'selection', 2],
    ]);
  });

  it('on: the launch teammate is never an entry of its own group', () => {
    const { manifest } = compose(ctx({ teammates: [picked('persona'), picked('tm-1')] }), { on: true });
    const group = manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!;
    expect(group.entries.map((e) => e.id)).toEqual(['tm-1']);
  });

  it('an empty selection empties the group: exact set, nothing linked', () => {
    const { manifest } = compose(ctx({ tasks: [task({ linked, linkedTotal: 1 })], teammates: [] }), { on: true });
    expect(manifest.contextIndex!.groups.find((g) => g.name === 'teammates')!.entries).toEqual([]);
    expect(manifest.context!.groups!.teammates).toEqual({ mode: 'selected' });
  });

  it('contextIndexCandidates: in dispatcher mode the selection never replaces the roster or the linked teammates', () => {
    const context = ctx({
      tasks: [task({ linked, linkedTotal: 1 })],
      teammates: [picked('tm-1')],
      roster: { members: [picked('tm-5')], total: 1 },
    });
    const teammatesOf = (mode: string) =>
      contextIndexCandidates({ context, skills: [], mode }).find((g) => g.name === 'teammates')!.entries.map((e) => [e.id, e.via]);
    expect(teammatesOf('dispatcher')).toEqual([['tm-9', 'linked'], ['tm-5', 'roster']]);
    expect(teammatesOf('worker')).toEqual([['tm-1', 'selection']]);
  });

  it('a dispatcher ignores the selection: its roster stays, and the launch record says how many were ignored', () => {
    const context = ctx({
      teammates: [picked('tm-1'), picked('tm-2')],
      contextAudit: {
        selectedGroups: [], memoryVia: [],
        dropped: [
          { entityId: 'tm-9', kind: 'team_member', group: 'teammates', reason: 'not-selected' },
          { entityId: 'd-1', kind: 'doc', group: 'references', reason: 'not-selected' },
        ],
      },
    });
    applyDispatcherTeammates(context, 'worker');
    expect(context.teammates).toHaveLength(2);
    applyDispatcherTeammates(context, 'dispatcher');
    expect(context.teammates).toBeUndefined();
    expect(context.contextAudit!.dropped.map((d) => d.entityId)).toEqual(['d-1']);
    const { manifest } = compose({ ...context, roster: { members: [picked('tm-5')], total: 1 } }, { on: true });
    expect(manifest.context!.groups!.teammates).toEqual({ mode: 'default', reason: 'dispatcher-roster', ignored: 2 });
  });
});
