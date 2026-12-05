import { describe, expect, it } from 'vitest';
import { createBrowserConversations, type BrowserConversationContext, type BrowserConversationFlow } from '../../src/bridges/browser-conversations.js';
const flags = () => ({ TM8_BROWSE_CHAT: '1', TM8_WHATSAPP_SEAT_AGENT: '1', TM8_BROWSE_MODE: 'fixture', TM8_BRIDGE_ASKS: '1' });
function setup() {
  const starts: string[] = [], replies: string[] = [];
  const flows: Array<BrowserConversationFlow & { cancelled: number }> = [];
  const contexts = new Map<string, BrowserConversationContext>();
  const context = (id: string, session = 'session-1', member = 'member-1') => {
    const c: BrowserConversationContext = { messageId: id, provider: 'whatsapp', bridgeId: 'bridge-1', sessionId: session, taskId: `task-${session}`, memberId: member, identityId: 'identity-1', senderExternalId: member, conversationId: 'conversation-1', text: 'get a window seat on booking ZYX123' };
    contexts.set(id, c); return c;
  };
  const env = flags(); let allowed = true, now = 100;
  const d = { env, resolve: async (id: string) => contexts.get(id) ?? null, authorize: async () => allowed,
    providers: [{ matches: (text: string) => /window seat/.test(text), create: async (c: BrowserConversationContext) => {
      const f: BrowserConversationFlow & { cancelled: number } = { state: 'collecting', cancelled: 0,
        async start(t) { starts.push(`${c.sessionId}:${t}`); }, async handleUser(t) { replies.push(`${c.memberId}:${t}`); }, async resume() {}, async cancel() { f.cancelled++; } };
      flows.push(f); return f;
    } }], now: () => now };
  return { d, context, contexts, starts, replies, flows, setAllowed: (v: boolean) => { allowed = v; }, setTime: (v: number) => { now = v; } };
}
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
describe('WhatsApp browser conversation admission', () => {
  it('is off unless every fixture flag is explicitly set', () => {
    for (const key of Object.keys(flags())) { const f = setup(); delete (f.d.env as Record<string,string>)[key]; expect(createBrowserConversations(f.d)).toBeNull(); }
  });
  it('accepts different dynamically bound WhatsApp sessions without hardcoded ids', async () => {
    const f = setup(); const r = createBrowserConversations(f.d)!;
    try { f.context('m1','alpha'); f.context('m2','beta'); expect(await r.accept('m1')).toBe(true); expect(await r.accept('m2')).toBe(true); await flush(); expect(f.starts.map(s => s.split(':')[0])).toEqual(['alpha','beta']); }
    finally { await r.close(); }
  });
  it('uses only committed resolver context and refuses mismatched message identity', async () => {
    const f = setup(); const r = createBrowserConversations(f.d)!;
    try { expect(await r.accept('unknown')).toBe(false); const c=f.context('m1'); c.messageId='wrong'; expect(await r.accept('m1')).toBe(false); expect(f.flows).toHaveLength(0); }
    finally { await r.close(); }
  });
  it('refuses unlinked or revoked users before creating any browser', async () => {
    const f=setup(); f.setAllowed(false); f.context('m1'); const r=createBrowserConversations(f.d)!;
    try { expect(await r.accept('m1')).toBe(false); expect(f.flows).toHaveLength(0); } finally { await r.close(); }
  });
  it('deduplicates admission and does not restart work', async () => {
    const f=setup(); f.context('m1'); const r=createBrowserConversations(f.d)!;
    try { expect(await r.accept('m1')).toBe(true); expect(await r.accept('m1')).toBe(true); await flush(); expect(f.starts).toHaveLength(1); } finally { await r.close(); }
  });
  it('answers only the same bound actor/task/session flow', async () => {
    const f=setup(); f.context('m1'); const r=createBrowserConversations(f.d)!;
    try { await r.accept('m1'); const reply=f.context('m2'); reply.text='Finch'; expect(await r.accept('m2')).toBe(true); const foreign=f.context('m3','session-1','member-2'); foreign.text='Finch'; expect(await r.accept('m3')).toBe(false); await flush(); expect(f.replies).toEqual(['member-1:Finch']); } finally { await r.close(); }
  });
  it('does not await long browser work in HTTP admission', async () => {
    const f=setup(); f.context('m1'); let release!: () => void; const waiting=new Promise<void>(r => {release=r;});
    const create=f.d.providers[0]!.create; f.d.providers[0]!.create=async c=>{ const flow=await create(c); flow.start=async()=>waiting; return flow; };
    const r=createBrowserConversations(f.d)!;
    try { expect(await r.accept('m1')).toBe(true); const cancel=f.context('m2'); cancel.text='cancel'; expect(await r.accept('m2')).toBe(true); await flush(); expect(f.flows[0]!.cancelled).toBe(1); } finally {release(); await r.close();}
  });
  it('cleans expired sessions and refuses future work when flags disable', async () => {
    const f=setup(); f.context('m1'); const r=createBrowserConversations(f.d)!;
    try { await r.accept('m1'); f.setTime(20*60_000+101); const next=f.context('m2'); next.text='Finch'; await r.accept('m2'); expect(f.flows[0]!.cancelled).toBe(1); f.d.env.TM8_BROWSE_CHAT='0'; expect(await r.accept('m3')).toBe(false); } finally { await r.close(); }
  });
});
