/**
 * The words the S5b surfaces print about a request — one copy, so the tile
 * subtitle, the detail block, the session banner and the roll-up line can never
 * describe the same request two ways (chapter 4, mock tabs 3-5).
 *
 * Pure functions over the contract row: no store, no seam. The surfaces read the
 * rows from the module's selectors and hand them here.
 */
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { formatAge, shortHandle } from './attention-selectors';

/** `#a41f`: the last four hex digits. A v7 uuid's head is its timestamp, so
 *  sibling sessions started the same minute share it; the tail does not. */
export function shortSessionId(id: string): string {
  return shortHandle(id);
}

/** The module's one age format (`formatAge`), so every chip, block and banner
 *  prints the same `3h` for the same request. */
export function attentionAge(iso: string, now = Date.now()): string {
  return formatAge(iso, now);
}

/**
 * The session/chat tile's subtitle (F1): `waiting on you: <latest reason>`, or
 * `ended · waiting on you: …` once the asker is gone. The marker survives the
 * session ending; only resolve, withdraw or clear removes it.
 */
export function sessionWaitingLine(latestReason: string, ended: boolean): string {
  return `${ended ? 'ended · ' : ''}waiting on you: ${latestReason}`;
}

/**
 * Whether a request was pinned somewhere OTHER than the root it counts on —
 * a session's `working_on` task, a form's `attached_to` task (chapter 1).
 */
export function isRolledUp(request: AttentionRequest, root: EntityId): boolean {
  return request.entityId !== root;
}

/** How a rolled-up request's origin is named: a session by its short id, a
 *  form or other child by the title the host knows, else its short id. */
export function viaLabel(
  request: AttentionRequest,
  titleOf?: (id: string) => string | null | undefined,
): string {
  if (request.sourceWorkSessionId && request.entityId === request.sourceWorkSessionId) {
    return `session ${shortSessionId(request.entityId)}`;
  }
  return titleOf?.(request.entityId) ?? shortSessionId(request.entityId);
}

/**
 * The roll-up root's subtitle (mock tab 5):
 * `3 requests · 2 own, 1 via session #c09e`. Null when nothing is rolled up —
 * a root whose requests are all its own needs no breakdown; its chip says it.
 */
export function rollupLine(
  root: EntityId,
  requests: readonly AttentionRequest[],
  titleOf?: (id: string) => string | null | undefined,
): string | null {
  const via = requests.filter((r) => isRolledUp(r, root));
  if (via.length === 0) return null;
  const own = requests.length - via.length;
  const sources = [...new Set(via.map((r) => viaLabel(r, titleOf)))];
  const from = sources.length === 1 ? sources[0] : `${sources.length} sources`;
  const noun = requests.length === 1 ? 'request' : 'requests';
  return `${requests.length} ${noun} · ${own} own, ${via.length} via ${from}`;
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

/** The same in words, for the one note of a block. */
export function noteTarget(requests: readonly AttentionRequest[], rootNoun: string): string {
  const { sessions, item } = noteGoesTo(requests);
  return [
    sessions.length === 1 ? `sent to session ${shortSessionId(sessions[0]!)}` : sessions.length > 1 ? `sent to ${sessions.length} sessions` : null,
    item ? `posted on this ${rootNoun}` : null,
  ].filter(Boolean).join(' and ');
}

/** The session a request came from, as the block's jump line reads it. */
export function sourceLine(request: AttentionRequest): { id: EntityId | null; text: string } {
  const id = request.sourceWorkSessionId ?? null;
  if (!id) return { id: null, text: 'session unknown' };
  if (request.sourceSessionLive === false) return { id, text: `session ${shortSessionId(id)} ended` };
  return { id, text: `session ${shortSessionId(id)}` };
}
