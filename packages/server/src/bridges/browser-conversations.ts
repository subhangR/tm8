/**
 * Browser tasks for any authorized WhatsApp session, admitted only after inbound commit.
 * No bridge/session ids are hardcoded. Context comes from a trusted resolver, never a frame/model.
 * The host supplies the reviewed runtime and authentication capabilities; absent dependencies stay off.
 */
import { seatAgentEnabled } from '@tm8/contract';
import type { SeatHandoffCompletion } from '@tm8/contract';
export interface BrowserConversationContext {
  messageId: string; provider: 'whatsapp'; bridgeId: string; sessionId: string;
  taskId: string; memberId: string; identityId: string;
  senderExternalId: string; conversationId: string; text: string;
}
export interface BrowserConversationFlow {
  readonly state: string;
  start(text: string): Promise<void>;
  handleUser(text: string): Promise<void>;
  resume(completion: SeatHandoffCompletion): Promise<void>;
  cancel(): Promise<void>;
}
export interface BrowserConversationProvider {
  /** Understand a supported browser request. Page/assistant messages are never passed here. */
  matches(text: string): boolean;
  /** Must bind bridge/member/task/session, use checked transport and disposable runtime. */
  create(context: BrowserConversationContext): Promise<BrowserConversationFlow | null>;
}
export interface BridgeBrowserConversations {
  /** Short admission await only; browser work/asks continue outside the inbound HTTP request. */
  accept(messageId: string): Promise<boolean>;
  close(): Promise<void>;
  /** Trusted private-UI callback only, never called from a WhatsApp text turn. */
  resume(context: BrowserConversationContext, completion: SeatHandoffCompletion): Promise<void>;
}
export interface BrowserConversationDeps {
  env: Readonly<Record<string, string | undefined>>;
  /** Resolves stored inbound person text, verified linked sender, current task/session and bridge membership. */
  resolve(messageId: string): Promise<BrowserConversationContext | null>;
  /** Rechecks session, member, bridge, task and revocation before each new turn/callback. */
  authorize(context: BrowserConversationContext): Promise<boolean>;
  providers: readonly BrowserConversationProvider[];
  now?: () => number;
  onError?: (event: { taskId: string; sessionId: string }) => void;
}
const terminal = new Set(['completed','cancelled','unknown','failed','expired']);
const safeId = (s: string) => typeof s === 'string' && /^[a-zA-Z0-9_:@.-]{1,160}$/.test(s);
const key = (c: BrowserConversationContext) => JSON.stringify([c.bridgeId,c.sessionId,c.taskId,c.memberId,c.senderExternalId,c.conversationId]);
export function createBrowserConversations(d: BrowserConversationDeps): BridgeBrowserConversations | null {
  if (!seatAgentEnabled(d.env) || !d.providers.length) return null;
  const entries = new Map<string, { context: BrowserConversationContext; flow: BrowserConversationFlow; expiresAt: number; work: Promise<void> }>();
  const starting = new Set<string>();
  const seen = new Map<string, number>();
  const admissions = new Set<string>();
  let closed = false;
  const now = d.now ?? Date.now;
  async function sweep() {
    const time = now();
    for (const [id, expiry] of seen) if (expiry <= time) seen.delete(id);
    for (const [id, entry] of entries) if (entry.expiresAt <= time || !seatAgentEnabled(d.env)) {
      entries.delete(id); await entry.flow.cancel();
    }
  }
  const timer = setInterval(() => { void sweep().catch(() => {}); }, 30_000);
  timer.unref();
  function run(id: string, entry: { context: BrowserConversationContext; flow: BrowserConversationFlow; expiresAt: number; work: Promise<void> }, work: () => Promise<void>) {
    entry.work = entry.work.then(work).catch(async () => {
      d.onError?.({ taskId: entry.context.taskId, sessionId: entry.context.sessionId });
      await entry.flow.cancel().catch(() => {});
    }).finally(() => { if (terminal.has(entry.flow.state) && entries.get(id) === entry) entries.delete(id); });
  }
  return {
    async accept(messageId) {
      if (closed || !seatAgentEnabled(d.env) || !safeId(messageId)) return false;
      if (admissions.has(messageId) || seen.has(messageId)) return true;
      admissions.add(messageId);
      try {
        await sweep();
        const c = await d.resolve(messageId);
        if (closed || !seatAgentEnabled(d.env) || !c || c.messageId !== messageId || c.provider !== 'whatsapp'
          || ![c.bridgeId,c.sessionId,c.taskId,c.memberId,c.identityId,c.senderExternalId,c.conversationId].every(safeId)
          || typeof c.text !== 'string' || !c.text.trim() || c.text.length > 4000 || !await d.authorize(c)) return false;
        if (closed || !seatAgentEnabled(d.env)) return false;
        const id = key(c);
        let entry = entries.get(id);
        if (entry) {
          if (seen.size >= 10_000) return false;
          seen.set(messageId, now() + 20 * 60_000);
          // Cancellation must interrupt a pending lookup/ask rather than wait behind it.
          if (/^(cancel|stop|no)$/i.test(c.text.trim())) { void entry.flow.cancel(); return true; }
          const current = entry;
          run(id, current, async () => {
            if (!closed && seatAgentEnabled(d.env) && await d.authorize(c)) await current.flow.handleUser(c.text);
            else await current.flow.cancel();
          });
          return true;
        }
        const provider = d.providers.find(p => p.matches(c.text));
        if (!provider || entries.size >= 100 || seen.size >= 10_000 || starting.has(id)) return false;
        starting.add(id);
        try {
          const flow = await provider.create(c);
          if (!flow) return false;
          if (closed || !seatAgentEnabled(d.env) || !await d.authorize(c)) { await flow.cancel(); return false; }
          entry = { context: c, flow, expiresAt: now() + 20 * 60_000, work: Promise.resolve() };
          entries.set(id, entry); seen.set(messageId, now() + 20 * 60_000);
          run(id, entry, () => flow.start(c.text));
          return true;
        } finally { starting.delete(id); }
      } finally { admissions.delete(messageId); }
    },
    async resume(context, completion) {
      const entry = entries.get(key(context));
      if (closed || !seatAgentEnabled(d.env) || !entry || entry.expiresAt <= now()
        || context.identityId !== entry.context.identityId || !await d.authorize(entry.context)) throw new Error('Invalid browser completion');
      await entry.flow.resume(completion);
      if (terminal.has(entry.flow.state)) entries.delete(key(context));
    },
    async close() {
      closed = true; clearInterval(timer);
      const pending = [...entries.values()]; entries.clear(); seen.clear();
      await Promise.all(pending.map(e => e.flow.cancel()));
    },
  };
}
