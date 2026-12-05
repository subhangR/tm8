/** Fixture-only bridge capability. Call only after the authenticated inbound transaction commits. */
import { randomUUID } from 'node:crypto';
import {
  gatedActionDigest, seatAgentEnabled, validateGatedActionFields,
  type SeatBridgePort, type SeatScreenshot, type SeatMessage, type BridgeAskView,
} from '@tm8/contract';
import type { BridgeAsks, OpenAskInput } from '../asks/service.js';
import { postBridgeNotice, type BridgeDeliveryResult } from '../outbox.js';
import type { Db } from '../../db/types.js';

export interface SeatBridgeBinding {
  identityId: string;
  bridgeId: string;
  taskId: string;
  /** Named linked member, established by existing authenticated inbound/bridge access checks. */
  approverMemberId: string;
}
export interface SeatEvidencePublisher {
  /** Must authorize bridge/task, resolve only opaque sanitized evidence, enforce MIME/size,
   * and enqueue through the existing checked, ordered outbox. Never accept a path or URL. */
  publish(input: SeatBridgeBinding & { screenshot: SeatScreenshot; idempotencyKey: string }): Promise<BridgeDeliveryResult>;
}
export interface SeatOwnerDmTransport {
  /** Independently verify an authenticated owner DM, never a group or sender-string binding. */
  authorize(binding: SeatBridgeBinding): Promise<boolean>;
  /** Checked queued DM delivery to that verified owner; no ordinary bridge fallback. */
  send(input: SeatBridgeBinding & { messages: SeatMessage[]; idempotencyKey: string }): Promise<BridgeDeliveryResult>;
}
export interface SeatBridgeSessionDeps {
  env(): Readonly<Record<string, string | undefined>>;
  /** Revalidate current linked-member binding before each new effect. Missing binding refuses activation. */
  authorize(binding: SeatBridgeBinding): Promise<boolean>;
  binding: SeatBridgeBinding;
  asks: Pick<BridgeAsks, 'open' | 'get' | 'cancel'>;
  db: Db;
  /** Inject OneTimeValueStore.discardTask; never collect private input through this adapter. */
  discardTask(taskId: string): unknown | Promise<unknown>;
  evidence?: SeatEvidencePublisher;
  privateDm?: SeatOwnerDmTransport;
  notice?: typeof postBridgeNotice;
  now?: () => number;
  waitMs?: number;
  pollMs?: number;
}
export interface SeatBridgeSession extends SeatBridgePort {
  sendPrivate?(messages: SeatMessage[]): Promise<void>;
  /** Call in the controller's finally block on success, failure, expiry or cancellation. */
  close(): Promise<void>;
}

export async function createSeatBridgeSession(deps: SeatBridgeSessionDeps): Promise<SeatBridgeSession | null> {
  const binding = Object.freeze({ ...deps.binding });
  if (!seatAgentEnabled(deps.env()) || ![binding.identityId, binding.bridgeId, binding.taskId, binding.approverMemberId].every(v => typeof v === 'string' && v.trim())
    || !deps.asks || !deps.db || typeof deps.discardTask !== 'function' || typeof deps.authorize !== 'function'
    || !await deps.authorize(binding)) return null;
  const now = deps.now ?? Date.now;
  const waitMs = deps.waitMs ?? 900_000;
  const pollMs = deps.pollMs ?? 250;
  if (!Number.isFinite(waitMs) || waitMs <= 0 || waitMs > 900_000
    || !Number.isFinite(pollMs) || pollMs <= 0 || pollMs > 1000) return null;
  const nonce = randomUUID();
  let sequence = 0;
  let closed = false;
  let busy = false;
  let opening: Promise<BridgeAskView> | undefined;
  const asks = new Set<string>();
  const abort = new AbortController();
  const key = () => `seat:${binding.taskId}:${nonce}:${++sequence}`;
  async function allowed() {
    return !closed && seatAgentEnabled(deps.env()) && await deps.authorize(binding) && !closed
      && seatAgentEnabled(deps.env());
  }
  let closing: Promise<void> | undefined;
  async function close() {
    closed = true;
    abort.abort();
    if (closing) return closing;
    closing = (async () => {
      // An open already in flight must be registered before cancellation completes.
      try { await opening; } catch { /* original caller receives the open failure */ }
      const results = await Promise.allSettled([...asks].map(async id => {
        await deps.asks.cancel(binding.identityId, id);
        asks.delete(id);
      }));
      await deps.discardTask(binding.taskId);
      if (results.some(r => r.status === 'rejected')) throw new Error('Seat ask cleanup failed');
    })();
    try { await closing; } catch (error) { closing = undefined; throw error; }
  }
  function pause(ms: number): Promise<void> {
    return new Promise(resolve => {
      if (abort.signal.aborted) return resolve();
      const done = () => { clearTimeout(timer); abort.signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, ms);
      abort.signal.addEventListener('abort', done, { once: true });
    });
  }
  async function ask(input: OpenAskInput['ask']): Promise<BridgeAskView | null> {
    if (busy) throw new Error('Seat decision already pending');
    busy = true;
    let id: string | undefined;
    let answered = false;
    try {
      if (!await allowed()) { await close(); return null; }
      const deadline = now() + waitMs;
      opening = deps.asks.open(binding.identityId, { bridgeId: binding.bridgeId, taskId: binding.taskId, approverMemberId: binding.approverMemberId, ttlSeconds: Math.max(60, Math.ceil(waitMs / 1000)), ask: input })
        .then(view => { asks.add(view.id); return view; });
      let view = await opening;
      opening = undefined;
      id = view.id;
      while (await allowed()) {
        if (view.id !== id || view.bridgeId !== binding.bridgeId || view.taskId !== binding.taskId || view.kind !== input.kind)
          throw new Error('Seat ask binding mismatch');
        if (view.delivery === 'refused' || !Number.isFinite(Date.parse(view.expiresAt))
          || now() >= Math.min(deadline, Date.parse(view.expiresAt))) return null;
        if (view.status !== 'open') {
          answered = view.status === 'answered';
          return answered ? view : null;
        }
        await pause(Math.min(pollMs, Math.max(0, deadline - now())));
        if (closed) return null;
        view = await deps.asks.get(binding.identityId, id);
      }
      await close();
      return null;
    } finally {
      opening = undefined;
      busy = false;
      // Keep approved asks tracked until session close to revoke any unspent grant.
      if (!answered) await close();
    }
  }
  return {
    ...(deps.privateDm ? {
      async sendPrivate(messages: SeatMessage[]) {
        const transport = deps.privateDm!;
        // This capability carries private handoff text only. Evidence uses the separate publisher.
        const snapshot = messages.map(message => {
          if (message.kind !== 'text') throw new Error('Private seat delivery requires text');
          return { ...message };
        });
        if (!await allowed() || !await transport.authorize(binding) || closed || !seatAgentEnabled(deps.env())) {
          await close();
          throw new Error('Verified owner DM unavailable');
        }
        if ((await transport.send({ ...binding, messages: snapshot, idempotencyKey: key() })).status === 'refused')
          throw new Error('Private seat delivery refused');
      },
    } : {}),
    async send(messages) {
      for (const message of messages) {
        if (!await allowed()) { await close(); throw new Error('Seat bridge disabled or closed'); }
        const idempotencyKey = key();
        if (message.kind === 'text') {
          const result = await (deps.notice ?? postBridgeNotice)(deps.db, {
            bridgeId: binding.bridgeId, text: message.text, idempotencyKey,
          });
          if (result.delivery.status === 'refused') throw new Error('Seat notice delivery refused');
        } else {
          const shot = message.screenshot;
          // A conservative opaque id grammar deliberately excludes paths, URLs and traversal.
          if (shot.sanitized !== true || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(shot.evidenceId))
            throw new Error('Unsafe seat evidence');
          if (!deps.evidence) {
            const result = await (deps.notice ?? postBridgeNotice)(deps.db, {
              bridgeId: binding.bridgeId, text: 'The screenshot is unavailable. Please use the text choices.', idempotencyKey,
            });
            if (result.delivery.status === 'refused') throw new Error('Seat notice delivery refused');
          } else if ((await deps.evidence.publish({ ...binding, screenshot: { ...shot }, idempotencyKey })).status === 'refused') {
            throw new Error('Seat evidence delivery refused');
          }
        }
      }
    },
    async choose(prompt, options) {
      if (options.length < 1 || options.length > 9) throw new Error('Seat choice requires 1..9 options; paginate larger lists');
      const snapshot = options.map(o => ({ ...o }));
      // Existing bridge asks require at least two choices, even for one available seat.
      const displayed = snapshot.length === 1
        ? [...snapshot, { id: `cancel-${randomUUID()}`, label: 'Do not change the seat', detail: 'Cancel this request' }]
        : snapshot;
      const view = await ask({ kind: 'choice', prompt, options: displayed });
      if (view?.optionId && snapshot.some(o => o.id === view.optionId) && await allowed()) return view.optionId;
      await close();
      return null;
    },
    async approve(action) {
      // Snapshot before any await: displayed and hashed review must stay identical.
      const snapshot = { ...action, summaryLines: [...action.summaryLines] };
      if (snapshot.taskId !== binding.taskId || validateGatedActionFields(snapshot).length
        || snapshot.amountMinor === undefined || snapshot.currency === undefined
        || (snapshot.amountMinor > 0 && snapshot.kind !== 'pay')) throw new Error('Invalid seat approval action');
      const digest = gatedActionDigest(snapshot);
      const view = await ask({ kind: 'approval', action: snapshot, actionDigest: digest });
      const grant = view?.grant;
      if (grant && !view.tokenSpent && grant.id === view.id && grant.actionDigest === digest
        && Date.parse(grant.expiresAt) > now() && await allowed()) return { ...grant };
      await close();
      return null;
    },
    cancel: close,
    close,
  };
}
