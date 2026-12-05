// A durable standalone ask ledger. Timed delivery does not mean the underlying work is done.
import { timedReminderConfig, type ChannelConfig } from './config.js'
import { HttpError, type Bridge, type Inbound } from './core.js'
import type { MessageRow, OutboxRow } from './store.js'
import { looksSecret, speakerLine } from './text.js'
import { localDay, localHour } from './timezones.js'

type Item = {
  id: number; channel_id: string; source_key: string; source_message_id: string; parent_id: string | null
  requester_key: string; requester_alt: string | null; requester_name: string; kind: string; text: string
  status: string; created_at: number; snoozed_until: number | null; last_day: string | null
  reconfirmed_at: number | null; timed_id: number | null
}
const DAY = 86400_000
const VERBS = 'make|build|create|fix|check|set|switch|turn|enable|disable|deploy|send|delete|remove|clean|clear|write|develop|add|update|test|look|find|book|order|remind|merge|restart|run|start|stop|move|share|prepare|draft|review|go|think|implement|ship|publish|upload|install|configure|verify|confirm'
/** Imperative requests the question regex misses ("delete it and clear space", "write the spec and deploy"). */
const REQUEST = new RegExp([
  String.raw`\b(can|could|would|will) (you|someone|anyone|u)\b`,
  String.raw`\b(please|pls|plz|kindly)\b`,
  String.raw`\bneeds? (to|someone)\b`,
  String.raw`\b(i|we) (need|want)\b`,
  String.raw`^\s*(${VERBS})\b`,
  String.raw`\b(and|then|also) (${VERBS}) (it|this|that|the|them|all|a|an|up|on|off|out|my|our)\b`,
  String.raw`\b(remind|follow up|follow-up)\b`,
].join('|'), 'i')
/** A promise of future work in an agent's own message. */
const COMMITMENT = /\b(i'll|i will|i’ll|i am going to|i'm going to|i’m going to|will (do|send|check|switch|turn|enable|confirm|report|tell|post|build|fix|deploy|update|let you know|follow up|share))\b/i
const EVIDENCE = /✅|\b(done|completed?|finished|deployed|merged|fixed|shipped|resolved|enabled|switched on|turned on|is live|went live|delivered|sent)\b|github\.com\/\S+\/pull\/\d+/i
const NOT_DONE = /\b(not|isn't|isnt|hasn't|hasnt|haven't|havent|aren't|wasn't|never|yet to be|until)\s+(yet\s+)?(been\s+)?(done|completed?|finished|deployed|merged|fixed|shipped|resolved|enabled|live|delivered|sent)\b|❌|⛔/i
const SELF_DONE = /\b(done|fixed|resolved|sorted|thanks|thank you|got it|works now|working now)\b/i
const SELF_DROP = /\b(never ?mind|nvm|no longer needed|not needed|ignore (it|that)|cancel (it|that))\b/i
const LINK = /\b(?:(?:https?|ftp):\/\/|www\.)\S+?(?=[.,;:!?)]*(?:\s|$))/gi

export function isRequest(body: string): boolean {
  return REQUEST.test(body.replace(LINK, ' '))
}
export function isCommitment(body: string): boolean {
  return COMMITMENT.test(body.replace(LINK, ' '))
}
export function hasEvidence(body: string): boolean {
  return EVIDENCE.test(body) && !NOT_DONE.test(body)
}


export class FollowUps {
  constructor(private b: Bridge) {}
  enabled(ch: ChannelConfig): boolean {
    const cfg = timedReminderConfig(this.b.cfg, ch)
    return cfg.enabled && cfg.followUps?.enabled === true
  }
  private items(ch: ChannelConfig): Item[] {
    return this.b.store.db.prepare("SELECT * FROM follow_up_items WHERE channel_id = ? AND status = 'open' ORDER BY id").all(ch.id) as Item[]
  }
  private add(ch: ChannelConfig, key: string, source: MessageRow, kind: string, text: string, parent: string | null = null, timedId: number | null = null) {
    const person = source.sender_jid ?? source.sender_alt_jid
    if (!this.enabled(ch) || !person || !text.trim() || looksSecret(text)) return
    this.b.store.db.prepare(`INSERT OR IGNORE INTO follow_up_items(channel_id, source_key, source_message_id, parent_id,
      requester_key, requester_alt, requester_name, kind, text, created_at, timed_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(ch.id, key, source.wa_msg_id, parent, person, source.sender_alt_jid, source.sender_name ?? 'Requester', kind,
        text.replace(/\s+/g, ' ').trim().slice(0, 300), (source.ts ?? this.b.now() / 1000) * 1000, timedId)
  }
  /** Agents register every accepted request here; phrase detection is an additional automatic safety net. */
  request(ch: ChannelConfig, body: { source_message_id?: unknown; text?: unknown }): { open: boolean; id?: number; text: string } {
    const source = typeof body?.source_message_id === 'string' ? this.b.store.getMessage(body.source_message_id) : undefined
    if (!source || source.channel_id !== ch.id || source.from_bridge) throw new HttpError(400, 'source_message_id must be an inbound message in this chat')
    if (!this.b.senderAllowedJids(ch, [source.sender_jid, source.sender_alt_jid].filter((id): id is string => !!id))) throw new HttpError(403, 'requester is not allowed in this chat')
    if (!this.enabled(ch)) return { open: false, text: 'Daily follow-ups are off here.' }
    const text = body.text === undefined ? source.text : typeof body.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 500 || looksSecret(text)) throw new HttpError(400, 'follow-up text must be 1–500 characters without secrets')
    this.add(ch, `msg:${source.wa_msg_id}`, source, 'ask', text)
    const row = this.b.store.db.prepare('SELECT * FROM follow_up_items WHERE channel_id = ? AND source_key = ?').get(ch.id, `msg:${source.wa_msg_id}`) as Item | undefined
    if (!row) throw new HttpError(400, 'requester identity missing; no follow-up registered')
    return { open: row.status === 'open', id: row.id, text: `Item ${row.id} ${row.status}: ${row.text}` }
  }
  observeInbound(ch: ChannelConfig, m: Inbound) {
    const source = this.b.store.getMessage(m.id)
    if (!source || !this.enabled(ch)) return
    const body = m.text.replace(new RegExp(`^@${this.b.cfg.handle}\\s+`, 'i'), '')
    if (!/^\s*[\/!]/.test(body) && (isRequest(body) || /\?\s*$/.test(body))) this.add(ch, `msg:${m.id}`, source, 'ask', m.text)
  }
  /** Called only for authenticated agent outbox rows, never bridge notices or WhatsApp echoes. */
  observeAgent(ch: ChannelConfig, id: string, text: string, replyTo: string | null, name: string) {
    if (!this.enabled(ch)) return
    const source = replyTo ? this.b.store.getMessage(replyTo) : undefined
    if (source?.channel_id !== ch.id || source.from_bridge) {
      // Unthreaded promises still count. Use the latest allowed inbound requester, never another chat.
      if (isCommitment(text)) {
        const last = this.b.store.db.prepare('SELECT * FROM messages WHERE channel_id = ? AND from_bridge = 0 ORDER BY ts DESC, rowid DESC LIMIT 1').get(ch.id) as MessageRow | undefined
        if (last && this.b.senderAllowedJids(ch, [last.sender_jid, last.sender_alt_jid].filter((j): j is string => !!j))) this.add(ch, `promise:${id}`, last, 'promise', `${name}: ${text}`, replyTo)
      }
      return
    }
    // A promise/acknowledgement is not completion. Evidence must refer to this request, not a PR link alone.
    if (!isCommitment(text) && /✅|\b(done|completed|finished|resolved|delivered)\b/i.test(text) && !NOT_DONE.test(text)) {
      this.b.store.db.prepare("UPDATE follow_up_items SET status = 'done' WHERE channel_id = ? AND status = 'open' AND (source_message_id = ? OR parent_id = ?)").run(ch.id, replyTo, replyTo)
      this.invalidate(ch)
    }
    if (!isCommitment(text) && !/^(?:\w+:\s*)?(?:on it|checking|working on|let me check)\b/i.test(text)) {
      for (const item of this.items(ch)) {
        if (item.kind === 'ask' && item.source_message_id === replyTo && /\?\s*$/.test(item.text) && !isRequest(item.text)) {
          this.b.store.db.prepare("UPDATE follow_up_items SET status = 'done' WHERE id = ?").run(item.id)
          this.invalidate(ch)
        }
      }
    }
    if (isCommitment(text)) this.add(ch, `promise:${id}`, source, 'promise', `${name}: ${text}`, replyTo)
  }
  trackTimed(ch: ChannelConfig, id: number, source: MessageRow, text: string) {
    this.add(ch, `timed:${id}`, source, 'timed', text, null, id)
    const old = this.b.store.db.prepare('SELECT text FROM follow_up_items WHERE channel_id = ? AND timed_id = ?').get(ch.id, id) as { text: string } | undefined
    if (old && old.text !== text.slice(0, 300)) this.invalidate(ch)
    this.b.store.db.prepare("UPDATE follow_up_items SET text = ? WHERE channel_id = ? AND timed_id = ? AND status = 'open'").run(text.slice(0, 300), ch.id, id)
  }
  cancelTimed(ch: ChannelConfig, id: number) {
    this.b.store.db.prepare("UPDATE follow_up_items SET status = 'dropped' WHERE channel_id = ? AND timed_id = ? AND status = 'open'").run(ch.id, id)
    this.invalidate(ch)
  }
  private invalidate(ch: ChannelConfig) {
    // A digest queued offline must not deliver stale done/dropped/snoozed text. tick rebuilds the same day row.
    const changed = this.b.store.db.prepare(`DELETE FROM outbox_v1 WHERE name = 'bridge' AND status IN ('queued', 'failed') AND idempotency_key LIKE ?`).run(`follow-up:${ch.id}:%`).changes
    if (changed) this.b.store.db.prepare("UPDATE follow_up_items SET last_day = NULL WHERE channel_id = ? AND status = 'open'").run(ch.id)
  }
  /** Commands bind to the stored sender and chat. Bare commands are unambiguous only with one owned open item. */
  async onInbound(ch: ChannelConfig, m: Inbound): Promise<boolean> {
    if (!this.enabled(ch)) return false
    const text = m.text.replace(new RegExp(`^@${this.b.cfg.handle}\\s+`, 'i'), '').trim()
    const command = /^\/?(done|drop|snooze|asks)(?:\s+#?(\d+))?(?:\s+(\d+)(m|h|d))?$/i.exec(text)
    if (!command) return false
    const action = command[1].toLowerCase(), db = this.b.store.db
    const owned = this.items(ch).filter(row => [m.senderJid, m.senderAltJid].includes(row.requester_key) || !!row.requester_alt && [m.senderJid, m.senderAltJid].includes(row.requester_alt))
    if (action === 'asks') {
      const failed = db.prepare("SELECT 1 FROM outbox_v1 WHERE channel_id = ? AND status = 'failed' AND idempotency_key LIKE ?").get(ch.id, `follow-up:${ch.id}:%`)
      const text = owned.map(row => `${row.id}. ${row.text}`).join('\n') || 'No open items for you here.'
      await this.b.sendBridge(ch, text + (failed ? '\nDaily digest delivery failed; another attempt is due next chat day.' : ''), m.id)
      return true
    }
    const quoted = m.quotedId ? owned.filter(row => row.source_message_id === m.quotedId) : []
    const matches = command[2] ? owned.filter(row => row.id === Number(command[2])) : quoted.length ? quoted : owned
    if (matches.length !== 1) {
      await this.b.sendBridge(ch, matches.length ? 'Which item? Reply done <id>, drop <id> or snooze <id> 1d. Use /asks for your items.' : 'No matching open item for you in this chat.', m.id)
      return true
    }
    const row = matches[0], duration = command[3] ? Number(command[3]) * ({ m: 60000, h: 3600000, d: DAY }[command[4].toLowerCase()]!) : DAY
    if (action === 'snooze' && (duration < 60000 || duration > 30 * DAY)) {
      await this.b.sendBridge(ch, 'Snooze for 1 minute to 30 days.', m.id); return true
    }
    db.transaction(() => {
      db.prepare('UPDATE follow_up_items SET status = ?, snoozed_until = ? WHERE id = ?').run(action === 'snooze' ? 'open' : action === 'done' ? 'done' : 'dropped', action === 'snooze' ? this.b.now() + duration : null, row.id)
      if (row.timed_id && action !== 'snooze') {
        db.prepare("UPDATE timed_reminders SET status = ?, updated_at = ? WHERE id = ?").run(action === 'done' ? 'completed' : 'cancelled', this.b.now(), row.timed_id)
        db.prepare("DELETE FROM outbox_v1 WHERE name = 'bridge' AND status IN ('queued', 'failed') AND idempotency_key LIKE ?").run(`timed-reminder:${row.timed_id}:%`)
      }
      this.invalidate(ch)
    })()
    await this.b.sendBridge(ch, `Item ${row.id} ${action === 'snooze' ? 'snoozed; timed alarms keep their schedule' : action === 'done' ? 'done' : 'dropped'}.`, m.id)
    return true
  }
  private importHistory(ch: ChannelConfig) {
    const b = this.b, cursorKey = `follow-up-cursor:${ch.id}`
    const messages = b.store.db.prepare('SELECT rowid AS cursor, * FROM messages WHERE channel_id = ? AND rowid > ? ORDER BY rowid LIMIT 1000').all(ch.id, Number(b.store.getKv(cursorKey) ?? 0)) as (MessageRow & { cursor: number })[]
    for (const m of messages) {
      if (m.from_bridge) {
        if (m.by_name && m.by_name !== 'bridge') this.observeAgent(ch, m.wa_msg_id, m.text ?? '', m.quoted_wa_msg_id, m.by_name)
      } else if (b.senderAllowedJids(ch, [m.sender_jid, m.sender_alt_jid].filter((j): j is string => !!j))) {
        const text = m.text ?? ''
        const addressed = ch.trigger === 'all' || text.toLowerCase().includes(`@${b.cfg.handle.toLowerCase()}`) || !!m.quoted_wa_msg_id && b.store.isOurs(m.quoted_wa_msg_id)
        const body = text.replace(new RegExp(`^@${b.cfg.handle}\\s+`, 'i'), '')
        if (addressed && !/^\s*[\/!]/.test(body) && (isRequest(body) || /\?\s*$/.test(body))) this.add(ch, `msg:${m.wa_msg_id}`, m, 'ask', text)
      }
      b.store.setKv(cursorKey, String(m.cursor))
    }
  }
  /** One SQLite transaction owns selection, daily key and outbox, even across processes/restarts. */
  async tick(): Promise<number> {
    const b = this.b, now = b.now(); let queued = 0
    b.store.db.transaction(() => {
      for (const ch of b.cfg.channels) {
        if (!this.enabled(ch)) continue
        this.importHistory(ch)
        const cfg = timedReminderConfig(b.cfg, ch), opts = cfg.followUps!
        // Import previously armed timed rows too; completed here means alarm fired, not task done.
        const timed = b.store.db.prepare("SELECT * FROM timed_reminders WHERE channel_id = ? AND status <> 'cancelled'").all(ch.id) as { id: number; source_message_id: string; text: string }[]
        for (const row of timed) { const src = b.store.getMessage(row.source_message_id); if (src) this.trackTimed(ch, row.id, src, row.text) }
        const items = this.items(ch).filter(row => !row.snoozed_until || row.snoozed_until <= now)
        const known = items.map(row => ({ row, zone: b.timezones.resolve(ch, row.requester_key, row.requester_alt) }))
        for (const { row, zone } of known) {
          if (zone) continue
          const question = b.timezones.question(ch, row.requester_key, row.requester_alt)
          if (question) b.store.insertOutbox({ name: 'bridge', channel_id: ch.id, idempotency_key: `timezone-question:${ch.id}:${row.requester_key}`, text: speakerLine({ kind: 'main' }, `${row.requester_name}: ${question}`), reply_to: row.source_message_id })
        }
        const zoned = known.filter((i): i is { row: Item; zone: string } => !!i.zone)
        if (!zoned.length) continue
        const quiet = (zone: string) => {
          const h = localHour(now, zone), start = opts.quietStart ?? 22, end = opts.quietEnd ?? 8
          return start === end ? false : start > end ? h >= start || h < end : h >= start && h < end
        }
        // A group has one shared send window; per-user quiet windows can have no common opening.
        // Learn its calendar from the owner when available, else the first resolved requester, and retain it.
        const zoneKey = `follow-up-zone:${ch.id}`
        const owner = zoned.find(({ row }) => [row.requester_key, row.requester_alt].some(id => !!id && b.cfg.ownerJids.includes(id)))
        const anchorZone = b.store.getKv(zoneKey) ?? owner?.zone ?? zoned[0].zone
        b.store.setKv(zoneKey, anchorZone)
        if (quiet(anchorZone)) continue
        const due = zoned.filter(({ row, zone }) => localDay(now, zone) !== (row.last_day ?? localDay(row.created_at, zone)))
        if (!due.length) continue
        const day = localDay(now, anchorZone), key = `follow-up:${ch.id}:${day}`
        const previous = b.store.db.prepare('SELECT outbox_id FROM follow_up_days WHERE channel_id = ? AND day = ?').get(ch.id, day) as { outbox_id: number } | undefined
        const prior = previous ? b.store.getOutbox(previous.outbox_id) : undefined
        if (prior) {
          // Already queued/sent for this chat day. Failures retry in the next day, without a backlog.
          continue
        }
        const pending = b.store.db.prepare("SELECT * FROM outbox_v1 WHERE name = 'bridge' AND status IN ('queued', 'failed') AND idempotency_key LIKE ?").get(`follow-up:${ch.id}:%`) as OutboxRow | undefined
        if (pending) {
          if (pending.status === 'failed' && b.store.getKv(`follow-up-retry:${pending.id}`) !== day) {
            b.requeueOutbox(pending.id)
            b.store.setKv(`follow-up-retry:${pending.id}`, day)
          }
          continue
        }
        if (b.takeSendSlot('bridge-follow-ups', ch.id)) continue
        const reconfirm = due.filter(({ row }) => !row.reconfirmed_at && now - row.created_at >= (opts.reconfirmAfterDays ?? 30) * DAY)
        const lines = due.map(({ row, zone }) => `${row.id}. ${row.requester_name}${row.kind === 'promise' ? ' · promised' : ''}: “${row.text}” [${zone}]${reconfirm.some(i => i.row.id === row.id) ? ' — still wanted?' : ''}`)
        const text = `Still open here (${due.length}):\n${lines.join('\n')}\nReply done <id> · drop <id> · snooze <id> 1d · /asks. Open items stay open until done or dropped.`
        const id = b.store.insertOutbox({ name: 'bridge', channel_id: ch.id, idempotency_key: key, text: speakerLine({ kind: 'main' }, text), reply_to: null })
        b.store.db.prepare('INSERT INTO follow_up_days VALUES (?, ?, ?) ON CONFLICT(channel_id, day) DO UPDATE SET outbox_id = excluded.outbox_id').run(ch.id, day, id)
        b.store.setKv(`follow-up-retry:${id}`, day)
        b.store.setKv(`follow-up-items:${id}`, JSON.stringify(due.map(({ row }) => ({ id: row.id, reconfirm: reconfirm.some(i => i.row.id === row.id) }))))
        for (const { row, zone } of due) b.store.db.prepare('UPDATE follow_up_items SET last_day = ? WHERE id = ?').run(localDay(now, zone), row.id)
        queued++
      }
    })()
    if (b.wa.connected()) await b.flushQueue()
    return queued
  }
  /** Stamp the actual delivery day too, so a multi-day offline queue never becomes a backlog. */
  delivered(ch: ChannelConfig, outboxId: number) {
    const b = this.b, now = b.now(), db = b.store.db
    const meta = JSON.parse(b.store.getKv(`follow-up-items:${outboxId}`) ?? '[]') as { id: number; reconfirm: boolean }[]
    db.transaction(() => {
      for (const item of meta) {
        const row = db.prepare('SELECT * FROM follow_up_items WHERE id = ? AND channel_id = ?').get(item.id, ch.id) as Item | undefined
        if (!row) continue
        const zone = b.timezones.resolve(ch, row.requester_key, row.requester_alt)
        if (zone) db.prepare('UPDATE follow_up_items SET last_day = ?, reconfirmed_at = CASE WHEN ? THEN coalesce(reconfirmed_at, ?) ELSE reconfirmed_at END WHERE id = ?').run(localDay(now, zone), item.reconfirm ? 1 : 0, now, row.id)
      }
      const anchor = b.store.getKv(`follow-up-zone:${ch.id}`)
      if (anchor) db.prepare('INSERT OR IGNORE INTO follow_up_days VALUES (?, ?, ?)').run(ch.id, localDay(now, anchor), outboxId)
    })()
  }
  canDeliver(ch: ChannelConfig): boolean {
    if (!this.enabled(ch)) return false
    const opts = timedReminderConfig(this.b.cfg, ch).followUps!
    const zone = this.b.store.getKv(`follow-up-zone:${ch.id}`)
    if (!zone) return false
    const hour = localHour(this.b.now(), zone), start = opts.quietStart ?? 22, end = opts.quietEnd ?? 8
    return start === end || !(start > end ? hour >= start || hour < end : hour >= start && hour < end)
  }
}
