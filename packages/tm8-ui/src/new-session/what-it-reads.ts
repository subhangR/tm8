import type { EntityId, SpawnSelectionGroup } from '@tm8/contract';
import { isTicked, type LaunchContextRow, type LaunchGroupEdit, type LaunchSelectionDefaults, type LaunchSelectionEdits } from '../domain/launch-selection';

/**
 * WHAT AN AGENT GETS TO READ, as one list. The server keeps memories, skills and everything else apart; a person sees one
 * list, files first, and each row says how it came there: the teammate or the task brings it along, somebody added it, or
 * Jev chose it or left it out.
 *
 * A row that was ticked away stays, one press from coming back. What Jev did is told from what a person did by its own
 * ledger (`carried`): a row that somebody ticks again after it is theirs.
 */
export type ReadType = 'file' | 'memory' | 'skill' | 'task' | 'doc' | 'artifact' | 'drawing';
const ORDER: readonly ReadType[] = ['file', 'memory', 'skill', 'task', 'doc', 'artifact', 'drawing'];
const GROUPS: readonly SpawnSelectionGroup[] = ['memories', 'skills', 'references'];

/** What it is called. A reference of a type that is not known here is a doc. */
export function typeOf(group: SpawnSelectionGroup, kind: string): ReadType {
  if (group !== 'references') return group === 'memories' ? 'memory' : 'skill';
  return ORDER.find((type) => type === kind) ?? 'doc';
}
/** Files first. */
export const byType = (a: { type: ReadType }, b: { type: ReadType }): number => ORDER.indexOf(a.type) - ORDER.indexOf(b.type);

export interface ReadRow {
  id: EntityId;
  kind: string;
  type: ReadType;
  title: string;
  group: SpawnSelectionGroup;
  ticked: boolean;
  /** How it came here, in words. */
  from: string | null;
}

/** What Jev changed and still stands, everything it added, ticked or not, and its reasons. */
export interface JevReads {
  carried: Partial<Record<SpawnSelectionGroup, { added: readonly EntityId[]; removed: readonly EntityId[] }>>;
  picked?: Partial<Record<SpawnSelectionGroup, readonly EntityId[]>>;
  why: Readonly<Record<string, string>>;
}

const VIA: Readonly<Record<string, string>> = { teammate: 'the teammate’s', inherited: 'inherited', task: 'the task’s', linked: 'linked to the task', attached: 'attached to the task' };

export function readsOf({ defaults, edits, added, jev }: {
  defaults: LaunchSelectionDefaults; edits: LaunchSelectionEdits; added: Readonly<Record<SpawnSelectionGroup, readonly LaunchContextRow[]>>; jev?: JevReads;
}): ReadRow[] {
  const byJev = (words: string, id: string) => [words, jev?.why[id]].filter(Boolean).join(': ');
  return GROUPS.flatMap((group) => {
    const known = defaults[group];
    const edit = edits[group];
    const brought = known.status === 'ready' ? known.rows : [];
    const seen = new Set<string>(brought.map((row) => row.id));
    const row = ({ id, kind, title }: Pick<LaunchContextRow, 'id' | 'kind' | 'title'>, ticked: boolean, from: string | null): ReadRow => ({ id, kind, type: typeOf(group, kind), title, group, ticked, from });
    const picked = jev?.picked?.[group] ?? [];
    return [
      ...brought.map((one) => {
        const ticked = isTicked(known, edit, one.id);
        return row(one, ticked, !ticked && jev?.carried[group]?.removed.includes(one.id) ? byJev('Jev left it out', one.id) : one.via ? VIA[one.via] ?? one.via : null);
      }),
      ...[...new Set([...edit.added, ...picked])].filter((id) => !seen.has(id)).flatMap((id) => {
        const one = added[group].find((candidate) => candidate.id === id);
        const ticked = edit.added.includes(id);
        const jevs = ticked ? jev?.carried[group]?.added.includes(id) : true;
        return one ? [row(one, ticked, jevs ? byJev('Jev chose it', id) : 'you added it')] : [];
      }),
    ];
  }).sort(byType);
}

/**
 * ADDS SEVERAL AT ONCE, as one edit for each group: ticks that are computed one by one from the same edits would keep only
 * the last. What somebody took away is ticked again; anything else is added in the order it was chosen.
 */
export function addToEdits(
  defaults: LaunchSelectionDefaults, edits: LaunchSelectionEdits, picks: readonly LaunchContextRow[], groupOf: (row: LaunchContextRow) => SpawnSelectionGroup,
): Partial<Record<SpawnSelectionGroup, { edit: LaunchGroupEdit; rows: LaunchContextRow[] }>> {
  const out: Partial<Record<SpawnSelectionGroup, { edit: LaunchGroupEdit; rows: LaunchContextRow[] }>> = {};
  for (const row of picks) {
    const group = groupOf(row);
    const known = defaults[group];
    const current = out[group] ?? { edit: { removed: [...edits[group].removed], added: [...edits[group].added] }, rows: [] };
    if (known.status === 'ready' && known.rows.some((r) => r.id === row.id)) {
      current.edit = { ...current.edit, removed: current.edit.removed.filter((id) => id !== row.id) };
    } else if (!current.edit.added.includes(row.id)) {
      current.edit = { ...current.edit, added: [...current.edit.added, row.id] };
      current.rows.push(row);
    }
    out[group] = current;
  }
  return out;
}
