/**
 * Ask reminders (migration 448; spec doc 01a2453d-8cd1, task 01a24537-8743).
 *
 * A bridge that opted in (`policy.askReminders`) reminds its group, without
 * anyone asking, of what was asked there, or promised there by an agent, and is
 * still not done. One digest per group per run, through the outbox (so quiet
 * hours, mute, rate limits and delivery retries apply as for any notice).
 *
 * What is tracked, deterministically (no model call), from the newest
 * `FOLD_WINDOW` log messages:
 *
 *   - an ASK: an inbound message that is a question or a request (Bridges S's
 *     `isAsk`, plus imperative requests such as "delete it and clear space");
 *   - a COMMITMENT: an agent's outbound message that promises future work
 *     ("I'll switch it on after the deploy");
 *   - a TASK the group asked for (`readOnWhat`), until it closes.
 *
 * The key difference from the resume report's fold: a reply does not close a
 * request. "On it 👍" moves it to `acknowledged`, and it is still reminded. It
 * closes when a reply in its thread carries completion evidence (✅, "done",
 * "deployed", a PR link…), when its author says done / never mind, or by
 * /done n. A plain question (no request in it) is closed by any answer.
 *
 * The ledger (public.bridge_items) only moves a state forward, so a re-fold
 * never reopens something a person closed.
 *
 * Bodies are untrusted group text: quoted back into the SAME group only, cut
 * short, and nothing turns one into an instruction.
 */
import { createHash } from 'node:crypto';
import type { Db, DbClaims, Querier } from '../db/types.js';
import type { BridgeNoticeInput } from './commands/ports.js';
import { bridgesWorkerClaims } from './outbox.js';
import { isAsk, readLogTail, readOnWhat, type LogMessage, type OnWhat } from './summary.js';

export const FOLD_WINDOW = 300;
/** The group spoke this recently: do not interrupt a live conversation. */
export const ACTIVITY_GUARD_MS = 2 * 60_000;
/** The watchdog ticks every 30 s; the reminder sweep runs at most this often. */
export const SWEEP_EVERY_MS = 60_000;
const EXCERPT = 160;
const MINUTE = 60_000;

export interface AskReminderSettings {
  readonly timezone: string;
  readonly remindAfterMin: number;
  readonly remindEveryMin: number;
  readonly commitmentsAfterMin: number;
  /** Legacy accepted setting; never a stopping limit. */
  readonly maxReminders: number;
  /** Reconfirmation age in days; never an expiry. */
  readonly maxAgeDays: number;
  readonly digestMaxItems: number;
}

export const DEFAULT_SETTINGS: Omit<AskReminderSettings, 'timezone'> = {
  remindAfterMin: 240, remindEveryMin: 1440, commitmentsAfterMin: 120, maxReminders: 3, maxAgeDays: 30, digestMaxItems: 6,
};

export function settingsOf(raw: unknown): AskReminderSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<AskReminderSettings>;
  if (typeof r.timezone !== 'string' || r.timezone === '') return null;
  const n = (k: keyof typeof DEFAULT_SETTINGS) => (typeof r[k] === 'number' ? r[k] as number : DEFAULT_SETTINGS[k]);
  return {
    timezone: r.timezone, remindAfterMin: n('remindAfterMin'), remindEveryMin: n('remindEveryMin'),
    commitmentsAfterMin: n('commitmentsAfterMin'), maxReminders: n('maxReminders'), maxAgeDays: n('maxAgeDays'),
    digestMaxItems: n('digestMaxItems'),
  };
}

// ------------------------------------------------------------------ the fold

export type ItemKind = 'ask' | 'commitment' | 'task';
export type FoldState = 'open' | 'acknowledged' | 'done' | 'dropped';

export interface FoldedItem {
  readonly sourceKey: string;
  readonly kind: ItemKind;
  readonly messageId: string | null;
  readonly taskId: string | null;
  readonly authorName: string;
  readonly excerpt: string;
  readonly state: FoldState;
  readonly askedAt: string;
}

const COMMAND = /^\s*[/!]\S/;
const VERBS = 'make|build|create|fix|check|set|switch|turn|enable|disable|deploy|send|delete|remove|clean|clear|write|develop|add|update|test|look|find|book|order|remind|merge|restart|run|start|stop|move|share|prepare|draft|review|go|think|implement|ship|publish|upload|install|configure|verify|confirm';
/** Imperative requests the question regex misses ("delete it and clear space", "write the spec and deploy"). */
const REQUEST = new RegExp([
  String.raw`\b(can|could|would|will) (you|someone|anyone|u)\b`,
  String.raw`\b(please|pls|plz|kindly)\b`,
  String.raw`\bneeds? (to|someone)\b`,
  String.raw`\b(i|we) (need|want)\b`,
  String.raw`^\s*(${VERBS})\b`,
  String.raw`\b(and|then|also) (${VERBS}) (it|this|that|the|them|all|a|an|up|on|off|out|my|our)\b`,
  String.raw`\b(remind|follow up|follow-up)\b`,
].join('|'), 'i');
/** A promise of future work in an agent's own message. */
const COMMITMENT = /\b(i'll|i will|i’ll|i am going to|i'm going to|i’m going to|will (do|send|check|switch|turn|enable|confirm|report|tell|post|build|fix|deploy|update|let you know|follow up|share))\b/i;
const EVIDENCE = /✅|\b(done|completed?|finished|deployed|merged|fixed|shipped|resolved|enabled|switched on|turned on|is live|went live|delivered|sent)\b|github\.com\/\S+\/pull\/\d+/i;
const NOT_DONE = /\b(not|isn't|isnt|hasn't|hasnt|haven't|havent|aren't|wasn't|never|yet to be|until)\s+(yet\s+)?(been\s+)?(done|completed?|finished|deployed|merged|fixed|shipped|resolved|enabled|live|delivered|sent)\b|❌|⛔/i;
const SELF_DONE = /\b(done|fixed|resolved|sorted|thanks|thank you|got it|works now|working now)\b/i;
const SELF_DROP = /\b(never ?mind|nvm|no longer needed|not needed|ignore (it|that)|cancel (it|that))\b/i;
const LINK = /\b(?:(?:https?|ftp):\/\/|www\.)\S+?(?=[.,;:!?)]*(?:\s|$))/gi;

export function isRequest(body: string): boolean {
  return REQUEST.test(body.replace(LINK, ' '));
}
export function isCommitment(body: string): boolean {
  return COMMITMENT.test(body.replace(LINK, ' '));
}
export function hasEvidence(body: string): boolean {
  return EVIDENCE.test(body) && !NOT_DONE.test(body);
}

function excerpt(body: string): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  return flat.length <= EXCERPT ? flat : `${flat.slice(0, EXCERPT - 1)}…`;
}

interface Working {
  item: FoldedItem & { state: FoldState };
  authorKey: string;
  /** A request needs completion evidence; a plain question is closed by any answer. */
  request: boolean;
  /** For a commitment: the message it replied to (a later evidence reply there closes it). */
  parentId: string | null;
}

/**
 * Fold a log window (oldest first) into items. Pure. `bridgeId` is the
 * author key of the bridge's own notices, which neither open nor close items.
 */
export function foldItems(bridgeId: string, log: readonly LogMessage[]): FoldedItem[] {
  const items: Working[] = [];
  const byId = new Map<string, Working>();
  const set = (w: Working, state: FoldState) => { w.item = { ...w.item, state }; };
  for (const m of log) {
    if (m.authorKey === bridgeId) continue;
    const body = m.body ?? '';
    // Close or acknowledge what this message replies to.
    const threaded = [m.parentId, m.rootId].filter((x): x is string => !!x);
    const targets = new Set<Working>();
    for (const id of threaded) { const w = byId.get(id); if (w) targets.add(w); }
    // A commitment is also closed by evidence posted in the same thread it was made in.
    if (m.direction === 'out' && hasEvidence(body)) {
      for (const w of items) {
        if (w.item.kind === 'commitment' && w.authorKey === m.authorKey && w.parentId && threaded.includes(w.parentId)) targets.add(w);
      }
    }
    for (const w of targets) {
      if (w.item.state === 'done' || w.item.state === 'dropped') continue;
      if (m.authorKey === w.authorKey && w.item.kind !== 'commitment') {
        if (SELF_DROP.test(body)) set(w, 'dropped');
        else if (SELF_DONE.test(body)) set(w, 'done');
        continue;
      }
      if (hasEvidence(body) || (!w.request && w.item.kind === 'ask')) set(w, 'done');
      else if (w.item.kind === 'ask') set(w, 'acknowledged');
    }
    if (COMMAND.test(body)) continue;
    let kind: ItemKind | null = null;
    let request = false;
    if (m.direction === 'out') {
      if (isCommitment(body)) kind = 'commitment';
    } else if (m.direction === 'in' || m.direction === null) {
      request = isRequest(body);
      if (request || isAsk(body)) kind = 'ask';
    }
    if (!kind) continue;
    const w: Working = {
      item: { sourceKey: `msg:${m.id}`, kind, messageId: m.id, taskId: null, authorName: m.authorName || 'unknown',
        excerpt: excerpt(body) || '(no text)', state: 'open', askedAt: m.createdAt },
      authorKey: m.authorKey, request: kind === 'commitment' ? true : request, parentId: m.parentId,
    };
    items.push(w);
    byId.set(m.id, w);
  }
  return items.map(w => w.item);
}

export function taskItems(tasks: readonly OnWhat[], now: Date): FoldedItem[] {
  return tasks.map(t => ({
    sourceKey: `task:${t.taskId}`, kind: 'task' as const, messageId: null, taskId: t.taskId,
    authorName: t.assignees.slice(0, 2).join(', '),
    excerpt: `${t.title.replace(/\s+/g, ' ').slice(0, 140)} (${t.status.replace('_', ' ')})`,
    state: t.status === 'pulled' ? 'open' as const : 'acknowledged' as const,
    askedAt: now.toISOString(),
  }));
}

// ------------------------------------------------------------------ selecting and rendering

export interface LiveItem {
  readonly id: string;
  readonly no: number;
  readonly kind: ItemKind;
  readonly authorName: string;
  readonly excerpt: string;
  readonly state: 'open' | 'acknowledged';
  readonly askedAt: string;
  readonly remindedAt: string | null;
  readonly remindCount: number;
  readonly reconfirmedAt?: string | null;
  readonly silenced: boolean;
  readonly snoozedUntil: string | null;
}

/** The items a digest names now, oldest first. Pure. */
export function selectDue(items: readonly LiveItem[], s: AskReminderSettings, now: Date): LiveItem[] {
  const t = now.getTime();
  return items.filter((i) => {
    if (i.silenced) return false;
    if (i.snoozedUntil && Date.parse(i.snoozedUntil) > t) return false;
    if (i.remindedAt === null) {
      // A snooze that ended counts as "due now".
      if (i.snoozedUntil) return true;
      const after = (i.kind === 'commitment' ? s.commitmentsAfterMin : s.remindAfterMin) * MINUTE;
      return t - Date.parse(i.askedAt) >= after;
    }
    return t - Date.parse(i.remindedAt) >= s.remindEveryMin * MINUTE;
  });
}

function ago(at: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(at)) / MINUTE));
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function cut(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

const ORDER: Record<ItemKind, number> = { task: 0, commitment: 1, ask: 2 };

export function itemLine(i: LiveItem, now: Date): string {
  const quoted = `"${cut(i.excerpt, 100)}"`;
  if (i.kind === 'task') return `${i.no}. Task ${quoted}${i.authorName ? ` (${cut(i.authorName, 40)})` : ''}`;
  if (i.kind === 'commitment') return `${i.no}. 🤝 ${cut(i.authorName, 30)} promised, ${ago(i.askedAt, now)}: ${quoted}`;
  const ack = i.state === 'acknowledged' ? ' (acknowledged, not done)' : '';
  return `${i.no}. ${cut(i.authorName, 30)}, ${ago(i.askedAt, now)}: ${quoted}${ack}`;
}

/** The digest text, or null when nothing is due. */
export function renderDigest(due: readonly LiveItem[], s: AskReminderSettings, now: Date): string | null {
  if (due.length === 0) return null;
  const sorted = [...due].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.askedAt.localeCompare(b.askedAt) || a.no - b.no);
  const named = sorted.slice(0, s.digestMaxItems);
  const lines = named.map(i => `${itemLine(i, now)}${!i.reconfirmedAt && now.getTime() - Date.parse(i.askedAt) >= s.maxAgeDays * 86400_000 ? ' — still wanted?' : ''}`);
  const more = sorted.length - named.length;
  const first = named[0]!.no;
  return [
    `⏰ Still open here (${sorted.length}):`,
    ...lines,
    ...(more > 0 ? [`…and ${more} more (/asks)`] : []),
    `Reply /done ${first} · /later ${first} 2h · /asks for all`,
  ].join('\n');
}

/** Same named items at the same reminder round: the same notice key, so a retry is a no-op. */
export function digestKey(bridgeId: string, named: readonly LiveItem[]): string {
  const keys = named.map(i => `${i.id}:${i.remindCount}`).sort();
  return `ask-reminder:${bridgeId}:${createHash('sha256').update(keys.join('\n')).digest('hex').slice(0, 24)}`;
}

// ------------------------------------------------------------------ the job

interface Due { bridgeId: string; settings: unknown; quiet: boolean; lastActivityAt: string | null }
interface ManagedContext { actingIdentityId: string | null }

export interface AskReminder {
  /** One pass over every opted-in bridge. Returns how many digests were posted. */
  sweep(): Promise<number>;
  /** Fold and sync one bridge, answering its live items (for /asks and tests). */
  syncBridge(bridgeId: string, settings: AskReminderSettings): Promise<LiveItem[]>;
}

export function createAskReminder(o: {
  readonly db: Db;
  readonly postNotice: (db: Db, input: BridgeNoticeInput) => Promise<unknown>;
  readonly now?: () => Date;
  readonly log?: (line: string) => void;
  /** Tests: run every sweep (no 60 s throttle). */
  readonly everySweep?: boolean;
}): AskReminder {
  const now = () => o.now?.() ?? new Date();
  let lastSweep = 0;
  const worker = () => bridgesWorkerClaims('bridges.ask-reminders');

  async function actingClaims(bridgeId: string): Promise<DbClaims | null> {
    const ctx = await o.db.rpc<ManagedContext | null>(worker(), 'bridge_managed_context', [bridgeId]);
    return ctx?.actingIdentityId
      ? { identityId: ctx.actingIdentityId, nodeAdmin: false, requestId: `bridge-ask-reminders:${bridgeId}` }
      : null;
  }

  async function readFold(q: Querier, bridgeId: string, at: Date): Promise<{ items: FoldedItem[]; openTasks: string[] }> {
    const [anchor] = await q.query<{ anchor: string }>('select internal.bridge_log_anchor($1::uuid) as anchor', [bridgeId]);
    if (!anchor?.anchor) return { items: [], openTasks: [] };
    const log = await readLogTail(q, anchor.anchor, FOLD_WINDOW);
    const tasks = await readOnWhat(q, bridgeId);
    return { items: [...foldItems(bridgeId, log), ...taskItems(tasks, at)], openTasks: tasks.map(t => t.taskId) };
  }

  async function syncBridge(bridgeId: string, settings: AskReminderSettings): Promise<LiveItem[]> {
    const claims = await actingClaims(bridgeId);
    if (!claims) return [];
    const at = now();
    const fold = await o.db.tx(claims, q => readFold(q, bridgeId, at));
    return o.db.rpc<LiveItem[]>(worker(), 'bridge_items_sync', [
      bridgeId, JSON.stringify(fold.items), fold.openTasks, settings.maxAgeDays, at.toISOString(),
    ]);
  }

  return {
    syncBridge,
    async sweep() {
      const at = now();
      if (!o.everySweep && at.getTime() - lastSweep < SWEEP_EVERY_MS) return 0;
      lastSweep = at.getTime();
      const due = await o.db.rpc<Due[]>(worker(), 'bridge_ask_reminders_due', [at.toISOString()]);
      let posted = 0;
      for (const d of due) {
        const settings = settingsOf(d.settings);
        if (!settings) continue;
        try {
          // Sync even in quiet hours or a live chat, so /asks stays current; only the post waits.
          const live = await syncBridge(d.bridgeId, settings);
          if (d.quiet) continue;
          if (d.lastActivityAt && at.getTime() - Date.parse(d.lastActivityAt) < ACTIVITY_GUARD_MS) continue;
          const dueItems = selectDue(live, settings, at);
          const text = renderDigest(dueItems, settings, at);
          if (!text) continue;
          const sorted = [...dueItems].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.askedAt.localeCompare(b.askedAt) || a.no - b.no);
          const named = sorted.slice(0, settings.digestMaxItems);
          const result = await o.postNotice(o.db, { bridgeId: d.bridgeId, text, idempotencyKey: digestKey(d.bridgeId, named) });
          await o.db.rpc(worker(), 'bridge_items_mark_reminded', [d.bridgeId, named.map(i => i.id), settings.maxAgeDays, at.toISOString()]);
          if (!(result as { replayed?: boolean } | null)?.replayed) posted += 1;
        } catch (err) {
          o.log?.(`[bridges] ${d.bridgeId}: ask reminders failed: ${(err as Error).message}`);
        }
      }
      return posted;
    },
  };
}
