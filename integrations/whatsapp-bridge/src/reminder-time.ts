// Calendar arithmetic is local to the requester's IANA zone, never the host's timezone.
export type ReminderSchedule = { kind: 'once' } | { kind: 'daily'; hour: number; minute: number }
export type TimePlan = { due: number; schedule: ReminderSchedule } | { question: string }
type Wall = { year: number; month: number; day: number; hour: number; minute: number }

function wall(at: number, timezone: string): Wall {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const n = (key: string) => Number(parts.find(p => p.type === key)!.value)
  return { year: n('year'), month: n('month'), day: n('day'), hour: n('hour'), minute: n('minute') }
}
function utc(w: Wall): number { return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) }
function addDays(w: Wall, days: number): Wall {
  const d = new Date(Date.UTC(w.year, w.month - 1, w.day + days))
  return { ...w, year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}
/** Probe both sides of a transition. A gap has no instant; a fold has two. */
function instants(w: Wall, zone: string): number[] {
  const naive = utc(w), offsets = new Set<number>()
  for (let h = -36; h <= 36; h += 6) {
    const at = naive + h * 3600_000
    offsets.add(utc(wall(at, zone)) - at)
  }
  return [...offsets].map(offset => naive - offset).filter(at => utc(wall(at, zone)) === naive).sort((a, b) => a - b)
}

export function nextDaily(schedule: Extract<ReminderSchedule, { kind: 'daily' }>, timezone: string, after: number): number {
  const base = { ...wall(after, timezone), hour: schedule.hour, minute: schedule.minute }
  // Skip nonexistent days; during a repeated hour use only the first occurrence.
  for (let day = 0; day < 8; day++) {
    const at = instants(addDays(base, day), timezone)[0]
    if (at !== undefined && at > after) return at
  }
  throw new Error('Could not find the next daily reminder')
}

export function planReminder(input: string, timezone: string, now: number): TimePlan {
  const text = input.trim().toLowerCase().replace(/\s+/g, ' ')
  const relative = /^in (\d+)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)$/.exec(text)
  if (relative) {
    const ms = Number(relative[1]) * (/^h/.test(relative[2]) ? 3600_000 : /^d/.test(relative[2]) ? 86400_000 : 60_000)
    if (ms < 60_000 || ms > 366 * 86400_000) return { question: 'How long from now (1 minute to 366 days)?' }
    return { due: now + ms, schedule: { kind: 'once' } }
  }
  const m = /^(?:(every day|daily|tomorrow|today)\s+(?:at\s+)?|at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text)
  if (!m) return { question: 'When should I remind you (for example, in 20 min or tomorrow 8am)?' }
  let hour = Number(m[2]), minute = Number(m[3] ?? 0)
  if (minute > 59 || hour > 23 || (m[4] && (hour < 1 || hour > 12))) return { question: 'What time should I use (for example, 10:30pm)?' }
  if (!m[4] && hour >= 1 && hour <= 12 && !m[2].startsWith('0')) return { question: `Did you mean ${m[2]}${m[3] ? ':' + m[3] : ''}am or pm?` }
  if (m[4]) hour = hour % 12 + (m[4] === 'pm' ? 12 : 0)
  const daily = m[1] === 'every day' || m[1] === 'daily'
  const schedule: ReminderSchedule = daily ? { kind: 'daily', hour, minute } : { kind: 'once' }
  let date = { ...wall(now, timezone), hour, minute }
  if (m[1] === 'tomorrow') date = addDays(date, 1)
  let found = instants(date, timezone)
  if (found.length === 1 && found[0] <= now) {
    if (m[1] === 'today') return { question: 'That time today has passed; should I use tomorrow?' }
    date = addDays(date, 1)
    found = instants(date, timezone)
  }
  if (found.length !== 1) return { question: found.length ? 'That local time happens twice; what other time should I use?' : 'That local time does not exist; what other time should I use?' }
  return { due: found[0], schedule }
}

export function reminderWhen(at: number, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at) + ` ${timezone}`
}
