// Timed reminders and daily follow-ups on the connector runtime (follow-up to #1559).
//
// The standalone bridge (src/main.ts) owns a SQLite store and its own WhatsApp login; the runtime (src/runtime-main.ts)
// owns neither. Starting main.ts beside the runtime would be a second login on the same number, so this module runs the
// same TimedReminders/FollowUps code inside the runtime instead:
//   - store/DB      a per-connection SQLite file, <dataDir>/reminders/<connectionId>.sqlite (the bridge's own schema)
//   - sending       the runtime's existing RuntimeConnection.send, which applies the server's allowlist guard
//   - group lookup  the connection's channels from the reminders config (only conversations the server connected)
//   - timezones     UserTimezones on that store (learned per user, config defaults, phone-country fallback)
//
// Config: <dataDir>/reminders.json (WA_RUNTIME_REMINDERS_CONFIG overrides). The runtime never reads wa-bridge/config.json.
// No file, an unknown connection, or timedReminders.enabled=false means OFF: no store is opened and nothing is recorded.
// The file is re-read when it changes, so the operator can switch it on or off without a restart.
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseConfig, timedReminderConfig, type Config } from '../config.js'
import { Bridge, type Inbound, type WaKey, type WaPort } from '../core.js'
import { Store } from '../store.js'
import { hasBridgeMark } from '../text.js'
import type { Tm8Port } from '../tm8.js'
import { zoneStatement } from '../timezones.js'
import type { RuntimeConnection } from './connection.js'
import type { InboundFrame, QuoteRef } from './protocol.js'

type Log = (m: string) => void
type ConnectionLookup = (connectionId: string) => Pick<RuntimeConnection, 'connected' | 'send' | 'allowlist'> | undefined

export function remindersConfigPath(dataDir: string): string {
  return process.env.WA_RUNTIME_REMINDERS_CONFIG ?? path.join(dataDir, 'reminders.json')
}

/** `{ "connections": { "<connectionId>": <bridge-style config: ownerJids, handle, timedReminders, channels> } }`. */
export function parseRemindersFile(raw: unknown, root: string): Map<string, Config> {
  const out = new Map<string, Config>()
  const conns = (raw as { connections?: unknown } | null)?.connections
  if (conns === undefined) return out
  if (!conns || typeof conns !== 'object' || Array.isArray(conns)) throw new Error('connections must map connection ids to configs')
  for (const [id, cfg] of Object.entries(conns)) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error(`bad connection id ${JSON.stringify(id)}`)
    out.set(id, parseConfig(cfg, root))
  }
  return out
}

/** Is any channel of this config switched on? Follow-ups additionally need followUps.enabled (FollowUps.enabled). */
export function remindersOn(cfg: Config): boolean {
  return cfg.channels.some((ch) => timedReminderConfig(cfg, ch).enabled)
}

/** The bridge's WhatsApp port over the runtime's connection: text only, and only through the allowlist guard. */
export class RuntimeWaPort implements WaPort {
  constructor(private connectionId: string, private conn: ConnectionLookup) {}
  connected() {
    return this.conn(this.connectionId)?.connected() ?? false
  }
  async sendText(jid: string, text: string, quoted?: { key: WaKey; message: unknown }, messageId?: string) {
    const c = this.conn(this.connectionId)
    if (!c?.connected()) throw new Error('WhatsApp is not connected')
    // A stable outbox id gives a stable WhatsApp message id (RuntimeConnection.send), so a resend after a crash between
    // "WhatsApp accepted" and "marked sent" reuses the same id. Bridge.deliver persists messageId for timed rows.
    const outboxId = `wa-reminders:${messageId ?? randomUUID()}`
    const replyTo: QuoteRef | undefined = quoted?.key.id
      ? { externalMessageId: quoted.key.id, senderExternalId: quoted.key.participant ?? null, fromMe: !!quoted.key.fromMe,
          text: String((quoted.message as { conversation?: unknown } | null)?.conversation ?? '') }
      : undefined
    const r = await c.send({ type: 'send', outboxId, connectionId: this.connectionId, conversationId: jid, text, ...(replyTo ? { replyTo } : {}) })
    return { id: r.externalMessageId, key: { remoteJid: jid, id: r.externalMessageId, fromMe: true }, message: r.message }
  }
  async react(): Promise<void> {
    throw new Error('reactions are not sent by runtime reminders')
  }
  async sendMedia(): Promise<never> {
    throw new Error('media is not sent by runtime reminders')
  }
  async sendPoll(): Promise<never> {
    throw new Error('polls are not sent by runtime reminders')
  }
  async downloadMedia(): Promise<never> {
    throw new Error('media is not downloaded by runtime reminders')
  }
}

/** Reminders never talk to tm8: the server owns routing on the runtime path. */
const NO_TM8 = new Proxy({} as Tm8Port, {
  get: (_t, prop) => {
    if (prop === 'configured') return () => false
    if (prop === 'tokenFingerprint') return () => null
    if (prop === 'then') return undefined
    return () => Promise.reject(new Error('tm8 is not used by runtime reminders'))
  },
})

/** One connection's reminders: a Bridge over its own SQLite, sending through the runtime connection. */
export class RuntimeReminderEngine {
  readonly store: Store
  readonly bridge: Bridge
  constructor(
    readonly connectionId: string,
    cfg: Config,
    private o: { dir: string; connection: ConnectionLookup; log: Log; now?: () => number },
  ) {
    fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 })
    this.store = new Store(path.join(o.dir, `${connectionId}.sqlite`))
    this.bridge = new Bridge(cfg, this.store, new RuntimeWaPort(connectionId, o.connection), NO_TM8, {
      now: o.now,
      log: (m) => o.log(`[reminders ${connectionId}] ${m}`),
      mediaDir: path.join(o.dir, 'media'),
      tokenDir: path.join(o.dir, 'tokens'),
    })
  }

  setConfig(cfg: Config) {
    this.bridge.cfg = cfg
    for (const ch of cfg.channels) {
      this.store.channel(ch.id)
      this.store.backfillChannel(ch.id, this.bridge.channelJids(ch))
    }
  }

  /** The number's own JIDs, learned by the connection, count as the owner (Bridge.senderAllowedJids). */
  private syncOwn() {
    for (const j of this.o.connection(this.connectionId)?.allowlist.own ?? []) this.bridge.ownJids.add(j)
  }

  /**
   * The slice of Bridge.onInbound reminders need: log the message, then timezone / follow-up / reminder commands.
   * Everything else is the server's: the same frame was already sent to it and it routes to agents as before.
   */
  async onInbound(f: InboundFrame): Promise<boolean> {
    const b = this.bridge
    if (f.kind !== 'text' || f.reaction || f.pollVote || f.edit) return false
    const ch = b.channelForJid(f.conversationId)
    if (!ch || !timedReminderConfig(b.cfg, ch).enabled) return false // nothing recorded for a chat that is off
    this.syncOwn()
    const group = f.conversationId.endsWith('@g.us')
    const m: Inbound = {
      id: f.externalMessageId, chatJid: f.conversationId, chatAltJid: null, fromMe: f.sender.fromMe,
      senderJid: f.sender.externalId, senderAltJid: f.sender.altId, senderName: f.sender.name, text: f.body, kind: 'text',
      quotedId: f.replyTo?.externalMessageId ?? null, mentionedJids: f.mentions, ts: f.ts,
      key: { remoteJid: f.conversationId, id: f.externalMessageId, fromMe: f.sender.fromMe, participant: group ? f.sender.externalId : undefined },
      message: { conversation: f.body.slice(0, 500) },
    }
    const fromBridge = this.store.isOurs(m.id) || (m.fromMe && hasBridgeMark(m.text))
    const isNew = this.store.insertMessage({
      wa_msg_id: m.id, channel_id: ch.id, chat_jid: m.chatJid, sender_jid: m.senderJid, sender_alt_jid: m.senderAltJid,
      sender_name: m.senderName, text: m.text, quoted_wa_msg_id: m.quotedId, ts: m.ts, from_me: m.fromMe ? 1 : 0,
      from_bridge: fromBridge ? 1 : 0, key_json: JSON.stringify(m.key), message_json: JSON.stringify(m.message),
    })
    if (fromBridge || !isNew) return false
    if (m.ts * 1000 < b.now() - b.cfg.maxRouteAgeMinutes * 60_000) return false
    if (!b.senderAllowedJids(ch, [m.senderJid, m.senderAltJid].filter((j): j is string => !!j))) return false
    const zone = zoneStatement(m.text.replace(new RegExp(`^@${b.cfg.handle}\\s+`, 'i'), ''))
    if (zone) {
      const answer = zone === 'unknown' ? b.timezones.unknown(ch, m.senderJid, m.senderAltJid) : b.timezones.set(ch, this.store.getMessage(m.id)!, zone)
      if (answer) await b.sendBridge(ch, answer, m.id)
      return true
    }
    if (await b.followUps.onInbound(ch, m)) return true
    return b.reminders.onInbound(ch, m)
  }

  /** Due reminders and the daily digest. Each occurrence and its outbox row commit in one SQLite transaction. */
  async tick(): Promise<{ reminders: number; followUps: number }> {
    if (!remindersOn(this.bridge.cfg)) return { reminders: 0, followUps: 0 }
    this.syncOwn()
    const reminders = await this.bridge.reminders.tick()
    const followUps = await this.bridge.followUps.tick()
    return { reminders, followUps }
  }

  close() {
    this.store.db.close()
  }
}

/** Every connection's engine, the reminders config file, and the one ticker's body. */
export class RuntimeReminders {
  readonly engines = new Map<string, RuntimeReminderEngine>()
  private seen: string | null = null
  private running: Promise<void> | null = null
  constructor(private o: { dataDir: string; file?: string; connection: ConnectionLookup; log: Log; now?: () => number }) {}

  private get file() {
    return this.o.file ?? remindersConfigPath(this.o.dataDir)
  }

  /** Re-reads the config when it changed. A broken file is logged and the previous settings stay in force. */
  reload() {
    let stamp: string
    try {
      const st = fs.statSync(this.file)
      stamp = `${st.mtimeMs}:${st.size}`
    } catch {
      stamp = 'absent'
    }
    if (stamp === this.seen) return
    let configs: Map<string, Config>
    try {
      configs = stamp === 'absent' ? new Map() : parseRemindersFile(JSON.parse(fs.readFileSync(this.file, 'utf8')), this.o.dataDir)
    } catch (e) {
      if (this.seen !== `bad:${stamp}`) this.o.log(`[reminders] ${this.file} ignored: ${(e as Error).message}`)
      this.seen = `bad:${stamp}`
      return
    }
    this.seen = stamp
    for (const [id, engine] of this.engines) {
      const cfg = configs.get(id)
      if (cfg && remindersOn(cfg)) continue
      engine.close()
      this.engines.delete(id)
      this.o.log(`[reminders ${id}] off`)
    }
    for (const [id, cfg] of configs) {
      if (!remindersOn(cfg)) continue
      const engine = this.engines.get(id)
      if (engine) engine.setConfig(cfg)
      else {
        this.engines.set(id, new RuntimeReminderEngine(id, cfg, { dir: path.join(this.o.dataDir, 'reminders'), connection: this.o.connection, log: this.o.log, now: this.o.now }))
        const follow = cfg.channels.filter((ch) => timedReminderConfig(cfg, ch).followUps?.enabled).length
        this.o.log(`[reminders ${id}] on: ${cfg.channels.filter((ch) => timedReminderConfig(cfg, ch).enabled).length} chat(s), follow-ups in ${follow}`)
      }
    }
  }

  async onInbound(f: InboundFrame): Promise<boolean> {
    if (this.seen === null) this.reload()
    return (await this.engines.get(f.connectionId)?.onInbound(f)) ?? false
  }

  /** The 15 s ticker's body. Overlapping calls share the one in flight: a slow send never doubles a tick. */
  tick(): Promise<void> {
    if (this.running) return this.running
    this.running = (async () => {
      this.reload()
      for (const engine of this.engines.values()) {
        try {
          await engine.tick()
        } catch (e) {
          this.o.log(`[reminders ${engine.connectionId}] tick failed: ${(e as Error).message}`)
        }
      }
    })().finally(() => { this.running = null })
    return this.running
  }

  close() {
    for (const e of this.engines.values()) e.close()
    this.engines.clear()
  }
}
