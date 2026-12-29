/**
 * THE ATTENTION COMMANDS (Attention v2, chapter 5): `markSeen`, `resolve(root,
 * note)` and `answer(request, note)` with the 8s Undo, `unresolve`, `withdraw`,
 * `reply`. The only writes a surface can make on attention, and the only file
 * besides the port that calls the attention verbs.
 *
 * Every command but `answer` settles the store IN PLACE first and reconciles
 * from the command's response (`result.entity` carries the root's recomputed
 * badge), so the chip, the counts and the row change on click rather than on
 * the echo. `answer` waits for the node: the person looks at that one question,
 * and what goes wrong is said beside it, with their words still there.
 *
 * AN ANSWER IS FOR WHAT THE PERSON READ (475). It names the requests, each in
 * the version that was on the screen. The node settles those that are still so
 * and says which stayed open; the toast says what of that is news (`news`).
 *
 * DEGRADING BEFORE S4. `markSeen`, `unresolve` and `withdraw` have server ops
 * only once S4 lands; until then `commands.attentionV2` has no such method and:
 * - markSeen dims the rows for this tab only;
 * - resolve also resolves each rolled-up child entity, since v1 `resolveEntity`
 *   settles only rows pinned on the entity it names;
 * - unresolve reopens the batch's rows one by one via `update(status: open)`;
 * - withdraw becomes `update(status: dismissed)`.
 * None of them throw: a failure puts the store's `error` up for the toast and
 * rolls the optimistic change back.
 */
import type {
  AttentionRequest,
  AttentionRequestMutationResult,
  EntityAttentionSummary,
  EntityId,
} from '@tm8/contract';
import type { Seam } from '../data/seam';
import { aboutServer, answeredThere, isCraftApproval, rootOf } from './attention-selectors';

/** The Undo window (chapter 3): the server refuses an unresolve after it. */
export const UNDO_WINDOW_MS = 8_000;

/** An answer that settled nothing: the node found none of the requests as they were read. */
const NOT_AS_READ = 'Nothing was sent: it changed, or somebody answered it first.';
const OLDER_NODE = 'This tm8 server is older than the app. It can only answer everything on this item at once: resolve it from the bell.';

/** What a Resolve has to say beyond that it landed: what stayed open, and what somebody settled before it came. */
function news(stayed: number, missed: number): string {
  return [
    stayed === 0 ? '' : stayed === 1 ? '1 request stayed open: it changed or came in after you started.' : `${stayed} requests stayed open: they changed or came in after you started.`,
    missed === 0 ? '' : `Your answer is not on ${missed === 1 ? '1 request: it was' : `${missed} requests: they were`} settled before.`,
  ].filter(Boolean).join(' ');
}

/**
 * What the store needs from the seam: the reads, the events and five writes. The rest is what Needs you reads of the
 * agents and does about them (`needs-you-store.tsx`), where the shell has it.
 */
export interface AttentionSeam extends Pick<Seam, 'attentionRequests' | 'onEvent' | 'onResync' | 'entity'>, Partial<Pick<Seam, 'transcript' | 'gitDiff' | 'connections'>> {
  commands: Pick<Seam['commands'], 'resolveAttention' | 'updateAttentionRequest' | 'postMessage' | 'attentionV2'>
    & Partial<Pick<Seam['commands'], 'workBoard' | 'resume' | 'terminate' | 'complete' | 'work' | 'completeSession' | 'spawn'>>;
}

/** The live Undo offer after a Resolve. */
export interface AttentionUndo {
  rootId: EntityId;
  batchId: string;
  /** Epoch ms after which the offer is gone (and the server would refuse). */
  expiresAt: number;
  /** The rows this Resolve settled, as they were, for the v1 fallback. */
  rows: readonly AttentionRequest[];
  /** What the person may think is settled by it and is not. Known once the node has replied. */
  news?: string;
}

/** The store operations the commands drive. Implemented by the provider. */
export interface AttentionCommandContext {
  seam: AttentionSeam;
  /** Pending rows as the store currently shows them. */
  rowsOn(entityId: EntityId): readonly AttentionRequest[];
  rowById(requestId: string): AttentionRequest | undefined;
  /** Hide rows (and a root) optimistically, until `settleRows` and a later read. */
  hideRows(ids: readonly string[], rootId?: EntityId): void;
  showRows(ids: readonly string[], rootId?: EntityId): void;
  /**
   * The write behind these hidden rows has settled: the next list read that
   * STARTS after this point is the truth, and replaces the hide. This is what
   * keeps a hide from outliving the server (a partial failure, a reopen from
   * another surface).
   */
  settleRows(ids: readonly string[]): void;
  /**
   * Keeps what was written with each request it was for: it is there again when
   * the answer does not land, and after Undo. Without a note, what is kept
   * already is `sent` by now, or is not.
   */
  keepNote(rows: readonly AttentionRequest[], note: string | undefined, sent: boolean): void;
  markSeenLocally(ids: readonly string[]): void;
  /** Reconcile from a command response. */
  applyResult(result: AttentionRequestMutationResult): void;
  setUndo(undo: AttentionUndo | null): void;
  currentUndo(): AttentionUndo | null;
  setError(message: string | null): void;
  refresh(): void;
  now(): number;
  newId(): string;
}

export interface AttentionCommands {
  markSeen(entityId: EntityId): Promise<void>;
  /**
   * Settles on `root` what the person had in front of them: `read`, the rows as
   * they stood when the answer was begun (`useRead`). `aside` is what the surface
   * knows to be open there too and does not answer; only what stays open beyond
   * that is news. True when the server settled something. Never throws.
   */
  resolve(root: EntityId, note: string | undefined, read: readonly AttentionRequest[], aside?: readonly AttentionRequest[]): Promise<boolean>;
  /**
   * Answers one request by itself; what is open beside it waits on. Resolves
   * why that was not recorded, or null when it was. Never throws. The surface
   * says it beside the question. When that is gone by then (`isThere`), the
   * person has gone on, and the toast says it.
   */
  answer(request: AttentionRequest, note?: string, isThere?: () => boolean): Promise<string | null>;
  /**
   * Closes several questions without an answer, wherever each of them stands. They are one batch, so one Undo brings all of
   * them back. True when at least one was closed. Never throws: what stays open is shown again, and the toast says it.
   */
  closeAll(read: readonly AttentionRequest[]): Promise<boolean>;
  unresolve(batchId: string): Promise<void>;
  withdraw(requestId: string): Promise<void>;
  /** True when the message was posted. Never throws. */
  reply(sessionId: EntityId, body: string): Promise<boolean>;
}

function messageOf(error: unknown): string {
  return String((error as { message?: string })?.message ?? error);
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string })?.code;
}

/** What an answer sends: its batch, the note, and the requests it is for as they were read. */
function answerOf(batchId: string, note: string | undefined, read: readonly AttentionRequest[]) {
  const trimmed = note?.trim();
  return {
    resolutionBatchId: batchId,
    ...(trimmed ? { resolutionNote: trimmed } : {}),
    requests: read.map(({ id, version }) => ({ id, version })),
  };
}

/** A node from before 475 refuses the list of what was read, as a field it does not know. */
function knowsNoList(error: unknown): boolean {
  const issues = (error as { details?: { issues?: unknown } } | null)?.details?.issues;
  return codeOf(error) === 'invalid_input' && Array.isArray(issues)
    && issues.some((issue: { keys?: readonly string[] } | null) => issue?.keys?.includes('requests'));
}

export function createAttentionCommands(ctx: AttentionCommandContext): AttentionCommands {
  const v2 = () => ctx.seam.commands.attentionV2;
  /** The answer is for all that is open on the item. A craft's approval is not its to settle. */
  const forAll = (root: EntityId, ids: readonly string[]) => ctx.rowsOn(root).every((row) => ids.includes(row.id) || isCraftApproval(row));
  /**
   * Sends an answer. A node from before 475 settles everything on the item with
   * any answer. It gets one as before, without the list, only when the person
   * had all of that in front of them.
   */
  const send = async (entityId: EntityId, clientMutationId: string, answer: ReturnType<typeof answerOf>, all: boolean) => {
    try {
      return await ctx.seam.commands.resolveAttention(entityId, { clientMutationId, ...answer });
    } catch (error) {
      if (!knowsNoList(error)) throw error;
      if (!all) throw new Error(OLDER_NODE);
      const { requests: _list, ...everything } = answer;
      return ctx.seam.commands.resolveAttention(entityId, { clientMutationId, ...everything });
    }
  };
  /**
   * Resolves still in flight, by batch: true when the server recorded it.
   * Undo is offered BEFORE the reply (chapter 3), so an Undo pressed early must
   * wait for the resolve it undoes; otherwise it reopens nothing (v2: the batch
   * does not exist yet; v1: the version it sends is one ahead) and the resolve
   * then lands after it, silently.
   */
  const inflight = new Map<string, Promise<boolean>>();

  return {
    async markSeen(entityId) {
      const ids = ctx.rowsOn(entityId).filter((row) => row.seenByMe !== true).map((row) => row.id);
      if (ids.length === 0) return;
      ctx.markSeenLocally(ids);
      const markSeen = v2()?.markSeen;
      if (!markSeen) return;
      try {
        await markSeen(entityId, { clientMutationId: `attention-seen:${ctx.newId()}` });
      } catch {
        // Seen is a dimming hint for one person. A failed write is not worth
        // an error toast, and the local dim is still true for this tab.
      }
    },

    async resolve(root, note, read, aside = []) {
      const rows = read.filter((row) => !answeredThere(row));
      if (rows.length === 0) return false;
      /* The surface has said what Resolve leaves. */
      const known = [...aside, ...read.filter(answeredThere)];
      const batchId = ctx.newId();
      const ids = rows.map((row) => row.id);
      const all = forAll(root, ids);
      ctx.keepNote(rows, note, true);
      ctx.hideRows(ids, ctx.rowsOn(root).every((row) => ids.includes(row.id)) ? root : undefined);
      ctx.setError(null);
      const undo: AttentionUndo = { rootId: root, batchId, expiresAt: ctx.now() + UNDO_WINDOW_MS, rows };
      ctx.setUndo(undo);
      const input = answerOf(batchId, note, rows);
      const run = (async () => {
        let settledChildren = 0;
        try {
          // v1 `resolveEntity` settles only rows pinned on the named entity, so
          // before S4 each rolled-up child is resolved by name. Children first,
          // the root last, so the root's response carries the final badge.
          // (The presence of `unresolve` stands for "S4 is here": S4 ships all
          // three verbs and the roll-up resolve together.)
          if (!v2()?.unresolve) {
            const children = [...new Set(rows.map((row) => row.entityId))].filter((id) => id !== root);
            for (const child of children) {
              ctx.applyResult(await send(child, `attention-resolve:${batchId}:${child}`, input, all));
              settledChildren += 1;
            }
          }
          const result = await send(root, `attention-resolve:${batchId}`, input, all);
          ctx.applyResult(result);
          const offered = ctx.currentUndo()?.batchId === batchId;
          if (result.affectedCount === 0 && settledChildren === 0) {
            ctx.showRows(ids, root);
            if (offered) ctx.setUndo(null);
            ctx.setError(NOT_AS_READ);
            return false;
          }
          if (result.leftOpen) {
            const left = result.leftOpen;
            const changed = rows.filter((row) => left.includes(row.id));
            ctx.keepNote(changed, undefined, false);
            const said = news(
              left.filter((id) => !known.some((row) => row.id === id)).length,
              settledChildren > 0 ? 0 : rows.length - changed.length - result.affectedCount,
            );
            if (said && offered) ctx.setUndo({ ...undo, news: said });
            else if (said) ctx.setError(said);
          }
          return true;
        } catch (error) {
          // Show everything again; the read after `settleRows` hides whatever
          // the children's resolves did settle.
          ctx.showRows(ids, root);
          if (ctx.currentUndo()?.batchId === batchId) ctx.setUndo(null);
          ctx.setError(settledChildren > 0
            ? `Resolved only part of this: ${messageOf(error)}`
            : `Couldn't resolve: ${messageOf(error)}`);
          return false;
        }
      })();
      inflight.set(batchId, run);
      const landed = await run;
      inflight.delete(batchId);
      if (!landed) ctx.keepNote(rows, undefined, false);
      ctx.settleRows(ids);
      ctx.refresh();
      return landed;
    },

    async answer(request, note, isThere = () => true) {
      const batchId = ctx.newId();
      const root = rootOf(request);
      const expiresAt = ctx.now() + UNDO_WINDOW_MS;
      ctx.setError(null);
      const notRecorded = (why: string) => {
        ctx.refresh();
        if (!isThere()) ctx.setError(`“${request.reason.length > 80 ? `${request.reason.slice(0, 80)}…` : request.reason}”: ${why}`);
        return why;
      };
      try {
        const result = await send(root, `attention-answer:${batchId}`, answerOf(batchId, note, [request]), forAll(root, [request.id]));
        if (result.affectedCount === 0) return notRecorded(NOT_AS_READ);
        ctx.keepNote([request], note, true);
        ctx.hideRows([request.id]);
        ctx.applyResult(result);
        if (!aboutServer(request)) ctx.setUndo({ rootId: root, batchId, expiresAt, rows: [request] });
        ctx.settleRows([request.id]);
        ctx.refresh();
        return null;
      } catch (error) {
        if (messageOf(error) === OLDER_NODE) return notRecorded(OLDER_NODE);
        return notRecorded(codeOf(error) === 'upstream_unavailable'
          ? 'tm8 did not reply, so your answer may have been sent. If this still waits in a moment, send it again.'
          : 'Your answer was not recorded. Try again.');
      }
    },

    async closeAll(read) {
      const rows = read.filter((row) => !answeredThere(row));
      if (rows.length === 0) return false;
      const batchId = ctx.newId();
      ctx.setError(null);
      ctx.hideRows(rows.map((row) => row.id));
      const undo: AttentionUndo = { rootId: rootOf(rows[0]!), batchId, expiresAt: ctx.now() + UNDO_WINDOW_MS, rows };
      ctx.setUndo(undo);
      const run = (async () => {
        const open: AttentionRequest[] = [];
        for (const entityId of [...new Set(rows.map((row) => row.entityId))]) {
          const here = rows.filter((row) => row.entityId === entityId);
          try {
            const result = await send(entityId, `attention-close:${batchId}:${entityId}`, answerOf(batchId, undefined, here), forAll(entityId, here.map((row) => row.id)));
            ctx.applyResult(result);
            open.push(...(result.affectedCount === 0 ? here : here.filter((row) => result.leftOpen?.includes(row.id))));
          } catch {
            open.push(...here);
          }
        }
        if (open.length === 0) return true;
        ctx.showRows(open.map((row) => row.id));
        const closed = rows.filter((row) => !open.includes(row));
        if (ctx.currentUndo()?.batchId === batchId) ctx.setUndo(closed.length > 0 ? { ...undo, rows: closed, news: `${open.length} still ${open.length === 1 ? 'waits' : 'wait'}.` } : null);
        if (closed.length === 0) ctx.setError('They could not be closed. Try again.');
        return closed.length > 0;
      })();
      inflight.set(batchId, run);
      const landed = await run;
      inflight.delete(batchId);
      ctx.settleRows(rows.map((row) => row.id));
      ctx.refresh();
      return landed;
    },

    async unresolve(batchId) {
      const undo = ctx.currentUndo();
      if (!undo || undo.batchId !== batchId) return;
      ctx.setUndo(null);
      const ids = undo.rows.map((row) => row.id);
      ctx.showRows(ids, undo.rootId);
      // An Undo pressed while its Resolve is in flight waits for it. A resolve
      // that failed left nothing to undo (and has said so).
      const pending = inflight.get(batchId);
      if (pending && !(await pending)) return;
      const reopened = new Set<string>();
      try {
        const unresolve = v2()?.unresolve;
        if (unresolve) {
          ctx.applyResult(await unresolve(batchId, { clientMutationId: `attention-unresolve:${batchId}` }));
          for (const id of ids) reopened.add(id);
        } else {
          // v1 limits, fixed by S4's batch unresolve: only the rows this tab
          // knew about are reopened (v1 resolve also settles any row that
          // arrived after the last read), and a reopened row keeps its note.
          // A resolve bumps each row's version by exactly one (050), which is
          // the version the reopen must send.
          for (const row of undo.rows) {
            try {
              ctx.applyResult(await ctx.seam.commands.updateAttentionRequest(row.id, {
                clientMutationId: `attention-unresolve:${batchId}:${row.id}`,
                expectedVersion: row.version + 1,
                status: 'open',
              }));
            } catch (error) {
              // The resolve has landed, so a conflict now means someone else
              // moved this row since: leave it where they put it, and let the
              // next read show it.
              if (codeOf(error) !== 'version_conflict') throw error;
            }
            reopened.add(row.id);
          }
        }
      } catch (error) {
        // Re-hide only what was NOT reopened, and only until the next read.
        // Never the ROOT: a root hide has no read to end it, so a request
        // raised on it later would stay invisible. The rows are enough (they
        // drop out of counts and the queue), and the resolve's own response
        // already left the root's badge clear.
        const failed = ids.filter((id) => !reopened.has(id));
        ctx.hideRows(failed);
        ctx.settleRows(failed);
        ctx.setError(`Couldn't undo: ${messageOf(error)}`);
      }
      /* It is not sent any more, and the person's again. */
      ctx.keepNote(undo.rows.filter((row) => reopened.has(row.id)), undefined, false);
      ctx.refresh();
    },

    async withdraw(requestId) {
      const row = ctx.rowById(requestId);
      if (!row) return;
      ctx.hideRows([requestId]);
      try {
        const withdraw = v2()?.withdraw;
        ctx.applyResult(withdraw
          ? await withdraw(requestId, {
            clientMutationId: `attention-withdraw:${requestId}`,
            expectedVersion: row.version,
          })
          : await ctx.seam.commands.updateAttentionRequest(requestId, {
            clientMutationId: `attention-withdraw:${requestId}:${row.version}`,
            expectedVersion: row.version,
            status: 'dismissed',
          }));
      } catch (error) {
        ctx.showRows([requestId]);
        ctx.setError(`Couldn't withdraw: ${messageOf(error)}`);
      }
      ctx.settleRows([requestId]);
      ctx.refresh();
    },

    async reply(sessionId, body) {
      const text = body.trim();
      if (!text) return false;
      // Clear first, like resolve: a retry must not keep showing the last
      // attempt's failure while it runs.
      ctx.setError(null);
      try {
        await ctx.seam.commands.postMessage({
          clientMutationId: `attention-reply:${ctx.newId()}`,
          anchorIds: [sessionId],
          body: text,
        });
        return true;
      } catch (error) {
        ctx.setError(`Couldn't send the reply: ${messageOf(error)}`);
        return false;
      }
    },
  };
}

/** The badge a command response or an upsert reports for its entity. */
export function badgeOf(entity: { badges?: { attention?: EntityAttentionSummary | null } | null }): EntityAttentionSummary | null {
  return entity.badges?.attention ?? null;
}
