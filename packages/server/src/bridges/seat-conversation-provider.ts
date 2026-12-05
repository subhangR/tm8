/** Concrete C0 -> bridge asks -> guarded disposable browser composition. Default off, fixture-only. */
import { randomUUID } from 'node:crypto';
import { SeatChangeFlow, parseSeatRequest } from '@tm8/browse-chat';
import { createSeatFixtureBrowser, type SeatFixtureOptions, SEAT_ORIGIN } from '@tm8/browse/seat-change';
import { seatAgentEnabled, type SeatHandoffPort } from '@tm8/contract';
import type { Db } from '../db/types.js';
import { OneTimeValueStore } from '../one-time-values/store.js';
import type { BridgeAsks } from './asks/service.js';
import { postBridgeNotice } from './outbox.js';
import { createSeatBridgeSession, type SeatEvidencePublisher, type SeatOwnerDmTransport } from './seat-agent/index.js';
import { createBrowserConversations, type BrowserConversationContext, type BrowserConversationDeps, type BridgeBrowserConversations } from './browser-conversations.js';
export interface SeatConversationProviderDeps extends Pick<BrowserConversationDeps, 'env' | 'resolve' | 'authorize' | 'now' | 'onError'> {
  db: Db;
  asks: BridgeAsks;
  /** Trusted provisioner: remote isolated browser lease only. No endpoint from chat/model. */
  runtime(context: BrowserConversationContext): Promise<Omit<SeatFixtureOptions, 'verifier' | 'env'> & { browserSessionId: string }>;
  values?: OneTimeValueStore;
  evidence?: SeatEvidencePublisher;
  privateDm?: SeatOwnerDmTransport;
  /** Reviewed authenticated private capture capability; absent stops challenges honestly. */
  handoff?: (context: BrowserConversationContext, browserSessionId: string) => { port: SeatHandoffPort; origin: string };
}
export function createSeatAgentConversations(d: SeatConversationProviderDeps): BridgeBrowserConversations | null {
  if (!seatAgentEnabled(d.env)) return null;
  const values = d.values ?? new OneTimeValueStore();
  return createBrowserConversations({ ...d, providers: [{
    matches: text => parseSeatRequest(text) !== null,
    async create(context) {
      const bound = () => d.authorize(context);
      if (!seatAgentEnabled(d.env) || !await bound()) return null;
      const runtime = await d.runtime(context);
      if (runtime.driver.kind !== 'remote-cdp' || runtime.scope.ownerId !== context.memberId
        || runtime.scope.taskId !== context.taskId || runtime.scope.sessionId !== context.sessionId
        || !runtime.browserSessionId || !seatAgentEnabled(d.env) || !await bound()) return null;
      const browser = await createSeatFixtureBrowser({ ...runtime, verifier: d.asks, env: d.env as NodeJS.ProcessEnv });
      let bridge;
      try {
        bridge = await createSeatBridgeSession({ env: () => d.env, db: d.db, asks: d.asks,
          binding: { identityId: context.identityId, bridgeId: context.bridgeId, taskId: context.taskId, approverMemberId: context.memberId },
          authorize: bound, discardTask: id => values.discardTask(id), evidence: d.evidence, privateDm: d.privateDm,
        });
        if (!bridge) { await browser.close(); return null; }
        const privateCapture = d.handoff?.(context, runtime.browserSessionId);
        return new SeatChangeFlow({ env: d.env, ownerId: context.memberId, taskId: context.taskId,
          browserSessionId: runtime.browserSessionId, origin: SEAT_ORIGIN, browser, bridge, approvalVerifier: d.asks,
          ...(privateCapture ? { handoff: privateCapture.port, handoffOrigin: privateCapture.origin } : {}),
          now: d.now, discardTaskValues: () => { values.discardTask(context.taskId); },
          terminalNotice: async text => {
            if (!seatAgentEnabled(d.env) || !await bound()) return;
            const notice = await postBridgeNotice(d.db, { bridgeId: context.bridgeId, text,
              replyToMessageId: context.messageId, idempotencyKey: `seat:${context.taskId}:terminal:${randomUUID()}` });
            if (notice.delivery.status === 'refused') throw new Error('Seat terminal notice refused');
          },
        });
      } catch (error) {
        await Promise.allSettled([browser.close(), bridge?.close()]);
        values.discardTask(context.taskId); throw error;
      }
    },
  }] });
}
