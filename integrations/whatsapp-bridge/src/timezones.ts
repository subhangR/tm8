// Learned settings are local to a chat and keyed by both WA PN and LID aliases.
import type { ChannelConfig } from './config.js'
import { timedReminderConfig } from './config.js'
import type { Bridge } from './core.js'
import { nextDaily, reminderWhen, type ReminderSchedule } from './reminder-time.js'
import type { MessageRow } from './store.js'
import type { TimedReminderRow } from './reminders.js'

export function validZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); return zone !== 'auto' }
  catch { return false }
}
/** Conservative allowlist of single-zone calling codes. Everything else asks, including +1/+7/+55/+61. */
export function countryZone(jids: (string | null)[]): string | null {
  const zones: [string, string][] = [['971', 'Asia/Dubai'], ['91', 'Asia/Kolkata'], ['44', 'Europe/London'], ['49', 'Europe/Berlin'], ['33', 'Europe/Paris'], ['65', 'Asia/Singapore'], ['81', 'Asia/Tokyo'], ['82', 'Asia/Seoul'], ['94', 'Asia/Colombo'], ['977', 'Asia/Kathmandu']]
  for (const jid of jids) {
    if (!jid?.endsWith('@s.whatsapp.net')) continue // LIDs are opaque, never phone numbers
    const phone = jid.split('@')[0].replace(/^\+/, '')
    for (const [code, zone] of zones) if (phone.startsWith(code)) return zone
  }
  return null
}
export function zoneStatement(text: string): string | null {
  const cmd = /^\/?tz\s+(\S+)\s*$/i.exec(text.trim())
  if (cmd) return cmd[1]
  const m = /^(?:(?:i['’]m|i am)(?: now)? in|my timezone is)\s+(.+?)[.!]?$/i.exec(text.trim())
  if (!m) return null
  const city: Record<string, string> = { london: 'Europe/London', dubai: 'Asia/Dubai', 'new york': 'America/New_York', mumbai: 'Asia/Kolkata', delhi: 'Asia/Kolkata', singapore: 'Asia/Singapore', tokyo: 'Asia/Tokyo', berlin: 'Europe/Berlin', paris: 'Europe/Paris', sydney: 'Australia/Sydney' }
  return city[m[1].toLowerCase()] ?? (validZone(m[1]) ? m[1] : 'unknown')
}
export function localDay(at: number, zone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}
export function localHour(at: number, zone: string): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(at))
}
export class UserTimezones {
  constructor(private b: Bridge) {}
  resolve(ch: ChannelConfig, person: string | null, alt: string | null): string | null {
    const db = this.b.store.db, cfg = timedReminderConfig(this.b.cfg, ch), ids = [person, alt].filter((x): x is string => !!x)
    for (const id of ids) {
      const saved = db.prepare('SELECT timezone FROM user_timezones WHERE channel_id = ? AND person = ?').get(ch.id, id) as { timezone: string | null } | undefined
      if (saved?.timezone === 'unknown') return null
      if (saved?.timezone) return saved.timezone
    }
    for (const id of ids) if (cfg.userTimezones[id]) return cfg.userTimezones[id]
    if (ids.some(id => this.b.cfg.ownerJids.includes(id)) && cfg.timezone !== 'auto') return cfg.timezone
    return countryZone(ids)
  }
  /** Returns the question only the first time. Stored before any send, so restart cannot spam. */
  question(ch: ChannelConfig, person: string | null, alt: string | null): string | null {
    const ids = [person, alt].filter((x): x is string => !!x)
    if (!ids.length) return null
    const db = this.b.store.db
    return db.transaction(() => {
      const asked = ids.some(id => (db.prepare('SELECT asked FROM user_timezones WHERE channel_id = ? AND person = ?').get(ch.id, id) as { asked: number } | undefined)?.asked)
      for (const id of ids) db.prepare('INSERT INTO user_timezones(channel_id, person, asked) VALUES (?, ?, 1) ON CONFLICT(channel_id, person) DO UPDATE SET asked = 1').run(ch.id, id)
      return asked ? null : 'Which timezone are you in? Reply /tz Europe/London (or your IANA timezone). Nothing new is armed until it is known.'
    })()
  }
  /** A new location that cannot be resolved outranks the old setting and phone-country fallback. */
  unknown(ch: ChannelConfig, person: string | null, alt: string | null): string | null {
    const db = this.b.store.db, ids = [person, alt].filter((id): id is string => !!id)
    return db.transaction(() => {
      const pending = ids.some(id => (db.prepare('SELECT timezone FROM user_timezones WHERE channel_id = ? AND person = ?').get(ch.id, id) as { timezone: string | null } | undefined)?.timezone === 'unknown')
      for (const id of ids) db.prepare("INSERT INTO user_timezones(channel_id, person, timezone) VALUES (?, ?, 'unknown') ON CONFLICT(channel_id, person) DO UPDATE SET timezone = 'unknown', asked = CASE WHEN ? THEN asked ELSE 0 END").run(ch.id, id, pending ? 1 : 0)
      return this.question(ch, person, alt)
    })()
  }
  private move(row: TimedReminderRow, zone: string): number {
    const db = this.b.store.db, schedule = JSON.parse(row.schedule_json) as ReminderSchedule
    // Already-due occurrences retain their instant. Future daily ones follow the new wall-clock zone.
    const due = schedule.kind === 'daily' && row.next_due > this.b.now() ? nextDaily(schedule, zone, this.b.now()) : row.next_due
    if (due !== row.next_due) db.prepare("DELETE FROM outbox_v1 WHERE name = 'bridge' AND status IN ('queued', 'failed') AND idempotency_key LIKE ?").run(`timed-reminder:${row.id}:%`)
    db.prepare('UPDATE timed_reminders SET timezone = ?, next_due = ?, revision = revision + 1, updated_at = ? WHERE id = ?').run(zone, due, this.b.now(), row.id)
    return due
  }
  /** Configured user-setting changes apply to existing schedules on the next scheduler pass too. */
  refresh(ch: ChannelConfig) {
    const db = this.b.store.db
    db.transaction(() => {
      const rows = db.prepare("SELECT * FROM timed_reminders WHERE channel_id = ? AND status = 'active'").all(ch.id) as TimedReminderRow[]
      for (const row of rows) {
        const source = this.b.store.getMessage(row.source_message_id)
        const zone = this.resolve(ch, row.requester_key, source?.sender_alt_jid ?? null)
        if (zone && zone !== row.timezone) this.move(row, zone)
      }
    })()
  }
  set(ch: ChannelConfig, source: MessageRow, zone: string): string {
    if (!validZone(zone)) return 'Invalid timezone. Use an IANA zone, for example /tz Europe/London.'
    const db = this.b.store.db, ids = [source.sender_jid, source.sender_alt_jid].filter((x): x is string => !!x)
    const lines: string[] = []
    db.transaction(() => {
      for (const id of ids) db.prepare('INSERT INTO user_timezones(channel_id, person, timezone) VALUES (?, ?, ?) ON CONFLICT(channel_id, person) DO UPDATE SET timezone = excluded.timezone').run(ch.id, id, zone)
      if (!ch.jid.endsWith('@g.us')) this.b.store.setKv(`follow-up-zone:${ch.id}`, zone)
      const previous = this.b.store.db.prepare("SELECT last_day FROM follow_up_items WHERE channel_id = ? AND requester_key IN (?, ?) AND last_day IS NOT NULL").all(ch.id, source.sender_jid, source.sender_alt_jid)
      if (previous.length) db.prepare("UPDATE follow_up_items SET last_day = ? WHERE channel_id = ? AND requester_key IN (?, ?) AND last_day IS NOT NULL").run(localDay(this.b.now(), zone), ch.id, source.sender_jid, source.sender_alt_jid)
      const rows = db.prepare("SELECT * FROM timed_reminders WHERE channel_id = ? AND requester_key IN (?, ?) AND status = 'active'").all(ch.id, source.sender_jid, source.sender_alt_jid) as TimedReminderRow[]
      for (const row of rows) {
        const schedule = JSON.parse(row.schedule_json) as ReminderSchedule
        const due = this.move(row, zone)
        lines.push(`#${row.id}: ${reminderWhen(due, zone)}${schedule.kind === 'daily' ? ' (daily wall-clock)' : ' (same instant)'}`)
      }
    })()
    return `Timezone saved: ${zone}. Future reminders use it.\n${lines.join('\n')}`.trim()
  }
}
