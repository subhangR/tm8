// Timed reminders for the standalone WhatsApp agent. No tm8 member, loop, model call or active chat turn is needed.
import { timedReminderConfig, type ChannelConfig } from './config.js'
import { HttpError, type Bridge, type Inbound } from './core.js'
import { nextDaily, planReminder, reminderWhen, type ReminderSchedule } from './reminder-time.js'
import type { MessageRow } from './store.js'
import { looksSecret, speakerLine } from './text.js'

export type TimedReminderRow = {
  id: number; channel_id: string; requester_key: string; requester_name: string; source_message_id: string
  mutation_key: string; text: string; timezone: string; schedule_json: string; next_due: number; revision: number
  status: 'active' | 'completed' | 'cancelled'; last_outbox_id: number | null; created_at: number; updated_at: number
}
type Request = { action?: unknown; source_message_id?: unknown; id?: unknown; when?: unknown; text?: unknown; idempotency_key?: unknown }
type Result = { armed: boolean; text: string; id?: number; due_at?: string; timezone?: string; reminders?: unknown[] }

/** Narrow deterministic grammar. Other requests still reach the agent, which has POST /reminders. */
export function reminderCommand(text: string): { action: string; id?: number; when?: string; text?: string } | null {
  const t = text.trim()
  if (/^(?:\/remind\s+list|list (?:my )?reminders)$/i.test(t)) return { action: 'list' }
  const cancel = /^(?:\/remind cancel|cancel reminder)\s+#?(\d+)$/i.exec(t)
  if (cancel) return { action: 'cancel', id: Number(cancel[1]) }
  const edit = /^(?:\/remind edit|edit reminder)\s+#?(\d+)\s+(.+)$/i.exec(t)
  const create = /^\/?remind(?: me)?\s+(.+)$/i.exec(t)
  if (!edit && !create) return null
  const tail = (edit?.[2] ?? create![1]).split(/\s+to\s+/i)
  return { action: edit ? 'edit' : 'create', ...(edit ? { id: Number(edit[1]) } : {}), when: tail[0], text: tail.slice(1).join(' to ') || undefined }
}

export class TimedReminders {
  constructor(private bridge: Bridge) {}

  private source(ch: ChannelConfig, id: unknown): MessageRow {
    if (typeof id !== 'string') throw new HttpError(400, 'source_message_id is required; nothing is armed')
    const source = this.bridge.store.getMessage(id)
    if (!source || source.channel_id !== ch.id || source.from_bridge) throw new HttpError(400, 'source_message_id must be an inbound message in this chat; nothing is armed')
    if (!this.bridge.senderAllowedJids(ch, [source.sender_jid, source.sender_alt_jid].filter((j): j is string => !!j))) {
      throw new HttpError(403, 'requester is not allowed in this chat; nothing is armed')
    }
    return source
  }

  private owned(ch: ChannelConfig, source: MessageRow, id: unknown): TimedReminderRow {
    if (!Number.isSafeInteger(id) || Number(id) < 1) throw new HttpError(400, 'reminder id is required; nothing changed')
    const row = this.bridge.store.db.prepare('SELECT * FROM timed_reminders WHERE id = ? AND channel_id = ?').get(id, ch.id) as TimedReminderRow | undefined
    const jids = [source.sender_jid, source.sender_alt_jid]
    if (!row || !jids.includes(row.requester_key)) throw new HttpError(404, 'no reminder with that id for this requester in this chat; nothing changed')
    return row
  }

  private rows(ch: ChannelConfig, source: MessageRow): TimedReminderRow[] {
    return this.bridge.store.db.prepare(`SELECT * FROM timed_reminders WHERE channel_id = ? AND requester_key IN (?, ?) ORDER BY (status = 'active') DESC, id DESC LIMIT 100`)
      .all(ch.id, source.sender_jid, source.sender_alt_jid) as TimedReminderRow[]
  }

  private describe(row: TimedReminderRow): { armed: boolean; text: string; delivery: string } {
    const outbox = row.last_outbox_id ? this.bridge.store.getOutbox(row.last_outbox_id) : undefined
    const enabled = timedReminderConfig(this.bridge.cfg, this.bridge.channelById(row.channel_id)).enabled
    const source = this.bridge.store.getMessage(row.source_message_id)
    const unresolved = (JSON.parse(row.schedule_json) as ReminderSchedule).kind === 'daily' && !this.bridge.timezones.resolve(this.bridge.channelById(row.channel_id), row.requester_key, source?.sender_alt_jid ?? null)
    const state = row.status === 'active' ? enabled ? unresolved ? 'blocked — timezone needed' : 'armed' : 'blocked — timed reminders are off here' : row.status
    const delivery = outbox?.status === 'failed' ? 'blocked — delivery failed; not delivered' : outbox?.status === 'queued' ? 'queued — not delivered yet' : outbox?.status === 'sent' ? 'sent' : 'not due yet'
    const daily = (JSON.parse(row.schedule_json) as ReminderSchedule).kind === 'daily' ? ' · every day' : ''
    return { armed: row.status === 'active' && enabled && !unresolved, delivery,
      text: `#${row.id} ${state}: ${row.text} · ${reminderWhen(row.next_due, row.timezone)}${daily} · ${delivery}` }
  }

  /** The token fixes the channel. The original message fixes the requester; callers cannot pick a destination or person. */
  request(ch: ChannelConfig, body: Request): Result {
    const source = this.source(ch, body?.source_message_id)
    const cfg = timedReminderConfig(this.bridge.cfg, ch)
    this.bridge.timezones.refresh(ch)
    const action = body.action ?? 'create'
    if (action === 'list') {
      const rows = this.rows(ch, source)
      const views = rows.map(row => ({ id: row.id, due_at: new Date(row.next_due).toISOString(), timezone: row.timezone, ...this.describe(row) }))
      return { armed: views.some(row => row.armed), reminders: views, text: views.map(row => row.text).join('\n') || 'No reminders for you here; nothing is armed.' }
    }
    if (!['create', 'edit', 'cancel'].includes(String(action))) throw new HttpError(400, 'action must be create, list, edit or cancel; nothing changed')
    if (typeof body.idempotency_key !== 'string' || !body.idempotency_key.trim() || body.idempotency_key.length > 150) {
      throw new HttpError(400, 'idempotency_key is required (1–150 characters); nothing changed')
    }
    // Include the requester in the key: one group member cannot replay another member's mutation result.
    const requester = source.sender_jid ?? source.sender_alt_jid
    if (!requester) throw new HttpError(400, 'requester identity is missing; nothing is armed')
    const key = `${requester}:${body.idempotency_key}`
    const db = this.bridge.store.db
    return db.transaction(() => {
      const prior = db.prepare('SELECT result_json FROM timed_reminder_mutations WHERE channel_id = ? AND mutation_key = ?').get(ch.id, key) as { result_json: string } | undefined
      if (prior) {
        const result = JSON.parse(prior.result_json) as Result
        // A retry after a cancellation or feature switch must describe the current truth.
        if (result.id) {
          const row = this.owned(ch, source, result.id)
          return { ...result, due_at: new Date(row.next_due).toISOString(), timezone: row.timezone, ...this.describe(row) }
        }
        return result
      }
      const row = action === 'create' ? undefined : this.owned(ch, source, body.id)
      const save = (result: Result): Result => {
        db.prepare('INSERT INTO timed_reminder_mutations VALUES (?, ?, ?)').run(ch.id, key, JSON.stringify(result))
        return result
      }
      const now = this.bridge.now()
      if (action === 'cancel') {
        // SQLite serializes this with tick(). Cancel pending sends as well as future occurrences.
        this.bridge.followUps.cancelTimed(ch, row!.id)
        this.cancelPending(row!)
        db.prepare("UPDATE timed_reminders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, row!.id)
        return save({ id: row!.id, armed: false, text: `Reminder #${row!.id} cancelled; nothing is armed for it. A message already sent cannot be recalled.` })
      }
      if (!cfg.enabled) return { armed: false, text: 'Nothing is armed: timed reminders are off here. The operator must set timedReminders.enabled=true in bridge config.' }
      if (row && row.status !== 'active') return { armed: false, text: `Reminder #${row.id} is ${row.status}; create a new reminder instead.` }
      const timezone = this.bridge.timezones.resolve(ch, source.sender_jid, source.sender_alt_jid)
      if (!timezone) return { armed: false, text: this.bridge.timezones.question(ch, source.sender_jid, source.sender_alt_jid) ?? 'Timezone still unknown; nothing new is armed.' }
      if (typeof body.when !== 'string') throw new HttpError(400, 'when is required; nothing is armed')
      const plan = planReminder(body.when, timezone, now)
      if ('question' in plan) return { armed: !!row, text: `Nothing changed; ${row ? 'the existing reminder is still armed. ' : 'nothing is armed. '}${plan.question}` }
      const text = body.text === undefined ? row?.text ?? 'your reminder' : typeof body.text === 'string' ? body.text.trim() : ''
      if (!text || text.length > 500 || looksSecret(text)) throw new HttpError(400, 'reminder text must be 1–500 characters and contain no secrets; nothing changed')
      let id: number
      if (row) {
        this.cancelPending(row)
        db.prepare(`UPDATE timed_reminders SET text = ?, schedule_json = ?, next_due = ?, revision = revision + 1,
          source_message_id = ?, updated_at = ? WHERE id = ?`)
          .run(text, JSON.stringify(plan.schedule), plan.due, source.wa_msg_id, now, row.id)
        id = row.id
      } else {
        const count = (db.prepare("SELECT count(*) AS n FROM timed_reminders WHERE channel_id = ? AND status = 'active'").get(ch.id) as { n: number }).n
        if (count >= 100) throw new HttpError(429, 'This chat already has 100 armed reminders; cancel one first. Nothing added.')
        id = Number(db.prepare(`INSERT INTO timed_reminders (channel_id, requester_key, requester_name, source_message_id, mutation_key,
          text, timezone, schedule_json, next_due, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`)
          .run(ch.id, requester, (source.sender_name ?? 'Requester').replace(/\s+/g, ' ').slice(0, 80), source.wa_msg_id, key,
            text, timezone, JSON.stringify(plan.schedule), plan.due, now, now).lastInsertRowid)
      }
      this.bridge.followUps.trackTimed(ch, id, source, text)
      const daily = plan.schedule.kind === 'daily' ? ' every day; next' : ''
      this.bridge.log(`[reminders] #${id} armed at ${new Date(plan.due).toISOString()} (${timezone})`)
      return save({ id, armed: true, due_at: new Date(plan.due).toISOString(), timezone,
        text: `Armed reminder #${id}${daily} at ${reminderWhen(plan.due, timezone)}: ${text}.` })
    })()
  }

  private cancelPending(row: TimedReminderRow) {
    // Rows may have been queued during downtime. Do not let cancelled or edited occurrences escape on reconnect.
    this.bridge.store.db.prepare("DELETE FROM outbox_v1 WHERE name = 'bridge' AND status IN ('queued', 'failed') AND idempotency_key LIKE ?")
      .run(`timed-reminder:${row.id}:%`)
  }

  async onInbound(ch: ChannelConfig, message: Inbound): Promise<boolean> {
    const handle = this.bridge.cfg.handle
    let text = message.text.trim()
    const prefix = `@${handle} `
    const addressed = text.toLowerCase().startsWith(prefix.toLowerCase()) || message.mentionedJids.some(j => this.bridge.ownJids.has(j)) || !!message.quotedId && this.bridge.store.isOurs(message.quotedId)
    if (text.toLowerCase().startsWith(prefix.toLowerCase())) text = text.slice(prefix.length)
    const command = reminderCommand(text)
    if (!command || (!text.startsWith('/') && !addressed && ch.trigger !== 'all' && ch.jid.endsWith('@g.us'))) return false
    try {
      const result = this.request(ch, { ...command, source_message_id: message.id, idempotency_key: `inbound:${message.id}` })
      if (result.text !== 'Timezone still unknown; nothing new is armed.') await this.bridge.sendBridge(ch, result.text, message.id)
    } catch (err) {
      if (!(err instanceof HttpError)) throw err
      await this.bridge.sendBridge(ch, err.message, message.id)
    }
    return true
  }

  /** One occurrence and its outbox row commit together. No network I/O inside the write transaction. */
  async tick(): Promise<number> {
    const b = this.bridge, now = b.now(), queued: number[] = []
    b.store.db.transaction(() => {
      for (const ch of b.cfg.channels) if (timedReminderConfig(b.cfg, ch).enabled) b.timezones.refresh(ch)
      const due = b.store.db.prepare("SELECT * FROM timed_reminders WHERE status = 'active' AND next_due <= ? ORDER BY next_due, id LIMIT 100").all(now) as TimedReminderRow[]
      for (const row of due) {
        const ch = b.channelOf(row.channel_id)
        if (!ch || !timedReminderConfig(b.cfg, ch).enabled) continue
        if (b.takeSendSlot('bridge-reminders', ch.id)) continue // leave due; never drop a reminder
        const schedule = JSON.parse(row.schedule_json) as ReminderSchedule
        const source = b.store.getMessage(row.source_message_id)
        if (schedule.kind === 'daily' && !b.timezones.resolve(ch, row.requester_key, source?.sender_alt_jid ?? null)) continue
        const pending = row.last_outbox_id ? b.store.getOutbox(row.last_outbox_id) : undefined
        if (schedule.kind === 'daily' && pending && pending.status !== 'sent') {
          // An offline or blocked bridge owes one catch-up, not a daily backlog.
          b.store.db.prepare('UPDATE timed_reminders SET next_due = ?, updated_at = ? WHERE id = ?')
            .run(nextDaily(schedule, row.timezone, now), now, row.id)
          continue
        }
        const late = now - row.next_due >= 60_000 ? ` (was due ${reminderWhen(row.next_due, row.timezone)})` : ''
        const key = `timed-reminder:${row.id}:${row.revision}:${row.next_due}`
        const prior = b.store.outboxByKey('bridge', key)
        const id = prior?.id ?? b.store.insertOutbox({ name: 'bridge', channel_id: ch.id, idempotency_key: key,
          text: speakerLine({ kind: 'main' }, `⏰ ${row.requester_name}, reminder #${row.id}: ${row.text}${late}`), reply_to: row.source_message_id })
        const next = schedule.kind === 'daily' ? nextDaily(schedule, row.timezone, now) : row.next_due
        b.store.db.prepare('UPDATE timed_reminders SET status = ?, next_due = ?, last_outbox_id = ?, updated_at = ? WHERE id = ?')
          .run(schedule.kind === 'daily' ? 'active' : 'completed', next, id, now, row.id)
        queued.push(id)
        b.log(`[reminders] #${row.id} occurrence ${row.next_due} queued as outbox ${id}${late ? ' (late)' : ''}`)
      }
    })()
    if (b.wa.connected()) await b.flushQueue()
    return queued.length
  }
}
