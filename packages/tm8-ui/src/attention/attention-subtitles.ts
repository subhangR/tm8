/** The words about a request that stand in one line, so a tile, a card and a banner say the same of it. Pure. */
import type { AttentionRequest, EntityId } from '@tm8/contract';

/** On the tile of an agent or a chat: what it asked. It stays there when the one that asked has ended. */
export function askedLine(latestReason: string, ended: boolean): string {
  return `${ended ? 'Asked before it ended' : 'Asks'}: ${latestReason}`;
}

/**
 * On the tile of a thing that others ask about, as a task whose agent has a question: how many wait, and from whom. Null when
 * all of it is asked on the thing itself; its chip says that.
 */
export function othersLine(root: EntityId, requests: readonly AttentionRequest[], titleOf?: (id: string) => string | null | undefined): string | null {
  const from = requests.filter((r) => r.entityId !== root);
  if (from.length === 0) return null;
  const sources = [...new Set(from.map((r) => r.entityId))];
  const name = sources.length === 1 ? titleOf?.(sources[0]!) ?? (from[0]!.sourceWorkSessionId === sources[0] ? 'its agent' : 'something under it') : `${sources.length} things under it`;
  return from.length === requests.length ? `${from.length === 1 ? 'Asked' : `${from.length} asked`} by ${name}` : `${from.length} of ${requests.length} asked by ${name}`;
}

/**
 * Whom a note on these requests reaches, as the node sends it (chapter 3, 475):
 * each session that asked and is still there, and the work item for the ones
 * whose session has ended or that nobody's session asked. What tm8 raised by
 * itself has no asker: the note is on the work item only if it is nowhere else.
 */
export function noteGoesTo(requests: readonly AttentionRequest[]): { sessions: readonly EntityId[]; item: boolean } {
  const asked = requests.filter((r) => r.origin !== 'system' || r.sourceWorkSessionId);
  const there = asked.filter((r) => r.sourceWorkSessionId && r.sourceSessionLive !== false);
  return { sessions: [...new Set(there.map((r) => r.sourceWorkSessionId!))], item: asked.length === 0 || there.length < asked.length };
}
