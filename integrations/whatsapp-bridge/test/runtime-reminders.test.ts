// Timed reminders + daily follow-ups on the connector runtime (runtime/reminders.ts). WhatsApp is a fake connection or a
// fake Baileys socket under the real Runtime; nothing here touches WhatsApp or tm8.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { WAMessage } from '@whiskeysockets/baileys'
import type { InboundFrame, ServerFrame } from '../src/runtime/protocol.js'
import { RuntimeReminders } from '../src/runtime/reminders.js'
import { Runtime } from '../src/runtime/runtime.js'
import type { WaSocketLike } from '../src/runtime/connection.js'
import { hasBridgeMark } from '../src/text.js'

const CONN = '01a24d2f-0000-7000-8000-000000000001'
const G1 = '120363000000000001@g.us'
const G2 = '120363000000000002@g.us'
const ME = '911111111111@s.whatsapp.net'
const ALICE = '971500000001@s.whatsapp.net' // Dubai by phone country
const BOB = '14155550100@s.whatsapp.net' // +1: timezone unknown until told
const START = Date.parse('2026-12-05T10:00:00Z') // 14:00 Dubai, 05:00 New York
const MIN = 60_000
const DAY = 86_400_000

type FileCfg = { enabled?: boolean; followUps?: boolean; trigger?: 'all' | 'mention' }
function writeCfg(dir: string, o: FileCfg = {}) {
  fs.writeFileSync(path.join(dir, 'reminders.json'), JSON.stringify({
    connections: {
      [CONN]: {
        ownerJids: [ALICE],
        timedReminders: { enabled: o.enabled ?? true, timezone: 'Asia/Dubai', followUps: { enabled: o.followUps ?? false } },
        channels: [{ id: 'infra', jid: G1, title: 'Infra', trigger: o.trigger ?? 'all', allowedSenders: ['everyone'] }],
      },
    },
  }, null, 2))
}

/** The runtime connection's slice: every call to send is a WhatsApp send, so duplicates are counted, not hidden. */
class FakeConn {
  up = true
  sends: { outboxId: string; conversationId: string; text: string; replyTo?: string }[] = []
  allowlist = { own: new Set([ME]) } as never
  connected() { return this.up }
  async send(f: Extract<ServerFrame, { type: 'send' }>) {
    if (!this.up) throw new Error('WhatsApp is not connected')
    this.sends.push({ outboxId: f.outboxId, conversationId: f.conversationId, text: f.text ?? '', replyTo: f.replyTo?.externalMessageId })
    return { externalMessageId: `WA${this.sends.length}`, message: { conversation: f.text } }
  }
}

function fixture(o: FileCfg & { noFile?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-rt-rem-'))
  if (!o.noFile) writeCfg(dir, o)
  const clock = { t: START }
  const conn = new FakeConn()
  const logs: string[] = []
  const make = () => new RuntimeReminders({ dataDir: dir, connection: (id) => (id === CONN ? (conn as never) : undefined), log: (m) => logs.push(m), now: () => clock.t })
  const r = { rem: make() }
  let n = 0
  const say = (text: string, from = ALICE, extra: Partial<InboundFrame> = {}) => r.rem.onInbound({
    connectionId: CONN, conversationId: G1, externalMessageId: `IN${++n}`, sender: { externalId: from, altId: null, name: from === BOB ? 'Bob' : 'Alice', fromMe: false },
    body: text, kind: 'text', media: [], replyTo: null, mentions: [], ts: Math.floor(clock.t / 1000), ...extra,
  })
  const fired = () => conn.sends.filter((s) => s.text.includes('⏰'))
  const digests = () => conn.sends.filter((s) => s.text.includes('Still open here'))
  const restart = () => { r.rem.close(); r.rem = make() }
  return { dir, clock, conn, logs, r, say, fired, digests, restart, tick: () => r.rem.tick() }
}

test('off by default: no reminders.json means no engine, nothing recorded, no send', async () => {
  const t = fixture({ noFile: true })
  assert.equal(await t.say('/remind in 1 min to stretch'), false)
  t.clock.t += 5 * MIN
  await t.tick()
  assert.equal(t.r.rem.engines.size, 0)
  assert.equal(t.conn.sends.length, 0)
  assert.equal(fs.existsSync(path.join(t.dir, 'reminders')), false)
})

test('timedReminders.enabled=false in the file is off too', async () => {
  const t = fixture({ enabled: false })
  assert.equal(await t.say('/remind in 1 min to stretch'), false)
  await t.tick()
  assert.equal(t.r.rem.engines.size, 0)
  assert.equal(t.conn.sends.length, 0)
})

test('a due reminder fires once, in the same group, quoting the request', async () => {
  const t = fixture()
  assert.equal(await t.say('/remind in 20 min to stretch'), true)
  assert.match(t.conn.sends.at(-1)!.text, /Armed reminder #1 at 05\/12\/2026, 14:20 Asia\/Dubai: stretch/)
  t.clock.t += 20 * MIN - 1
  await t.tick()
  assert.equal(t.fired().length, 0)
  t.clock.t += 1
  await t.tick()
  for (let i = 0; i < 5; i++) { t.clock.t += 15_000; await t.tick() }
  assert.equal(t.fired().length, 1)
  assert.equal(t.fired()[0].conversationId, G1)
  assert.equal(t.fired()[0].replyTo, 'IN1')
  assert.match(t.fired()[0].text, /Alice, reminder #1: stretch/)
})

test('restart does not re-send: queued while offline goes out once; sent stays sent', async () => {
  const t = fixture()
  await t.say('/remind in 10 min to call the bank')
  t.conn.up = false
  t.clock.t += 11 * MIN
  await t.tick() // occurrence + outbox row commit together; no WhatsApp yet
  assert.equal(t.fired().length, 0)
  t.restart()
  t.conn.up = true
  await t.tick()
  assert.equal(t.fired().length, 1)
  assert.match(t.fired()[0].text, /call the bank \(was due/)
  const outboxId = t.fired()[0].outboxId
  t.restart()
  for (let i = 0; i < 3; i++) { t.clock.t += MIN; await t.tick() }
  t.restart()
  await t.tick()
  assert.equal(t.fired().length, 1)
  assert.match(outboxId, /^wa-reminders:[0-9A-F]{40}$/) // stable provider id → stable WhatsApp message id
})

test('crash after WhatsApp accepted but before markSent resends with the same message id', async () => {
  const t = fixture()
  await t.say('/remind in 1 min to stand up')
  t.clock.t += MIN
  const engine = () => t.r.rem.engines.get(CONN)!
  // Simulate the crash: WhatsApp takes the message, the process dies before the outbox row is marked sent.
  t.conn.up = false
  await t.tick()
  const row = engine().store.db.prepare("SELECT id FROM outbox_v1 WHERE idempotency_key LIKE 'timed-reminder:%'").get() as { id: number }
  const providerId = engine().store.getKv(`timed-provider-id:${row.id}`)
  assert.ok(!providerId) // not chosen until a send is attempted
  t.conn.up = true
  const realSend = t.conn.send.bind(t.conn)
  t.conn.send = async (f) => { t.conn.send = realSend; await realSend(f); throw new Error('process died') }
  await t.tick()
  t.restart()
  await t.tick()
  t.clock.t += MIN
  await t.tick()
  assert.equal(t.fired().length, 2)
  assert.equal(t.fired()[1].outboxId, t.fired()[0].outboxId, 'the resend reuses the WhatsApp message id, so WhatsApp sees one message')
})

test('a follow-up repeats daily until done', async () => {
  const t = fixture({ followUps: true })
  await t.say('can you deploy the staging site?')
  await t.tick()
  assert.equal(t.digests().length, 0) // not on the day it was asked
  t.clock.t += DAY
  await t.tick()
  await t.tick()
  assert.equal(t.digests().length, 1)
  assert.match(t.digests()[0].text, /1\. Alice: “can you deploy the staging site\?” \[Asia\/Dubai\]/)
  t.clock.t += DAY
  await t.tick()
  assert.equal(t.digests().length, 2)
  t.restart()
  await t.tick()
  assert.equal(t.digests().length, 2, 'restart does not repeat the day digest')
  await t.say('done 1')
  assert.match(t.conn.sends.at(-1)!.text, /Item 1 done/)
  t.clock.t += DAY
  await t.tick()
  t.clock.t += DAY
  await t.tick()
  assert.equal(t.digests().length, 2)
})

test('follow-ups stay off unless followUps.enabled', async () => {
  const t = fixture({ followUps: false })
  await t.say('can you deploy the staging site?')
  t.clock.t += 2 * DAY
  await t.tick()
  assert.equal(t.digests().length, 0)
})

test("a reminder uses the requester's own timezone", async () => {
  const t = fixture()
  await t.say('/remind at 9am to call mum', BOB)
  assert.match(t.conn.sends.at(-1)!.text, /Which timezone are you in\?/)
  await t.say('/tz America/New_York', BOB)
  await t.say('/remind at 9am to call mum', BOB)
  assert.match(t.conn.sends.at(-1)!.text, /Armed reminder #1 at 05\/12\/2026, 09:00 America\/New_York/)
  t.clock.t = Date.parse('2026-12-05T13:59:00Z')
  await t.tick()
  assert.equal(t.fired().length, 0)
  t.clock.t = Date.parse('2026-12-05T14:00:00Z') // 09:00 New York, 18:00 Dubai
  await t.tick()
  assert.equal(t.fired().length, 1)
  assert.match(t.fired()[0].text, /Bob, reminder #1: call mum/)
})

test('switching the file off stops a pending reminder without a restart; on again resumes it', async () => {
  const t = fixture()
  await t.say('/remind in 5 min to water plants')
  writeCfg(t.dir, { enabled: false })
  t.clock.t += 6 * MIN
  await t.tick()
  assert.equal(t.fired().length, 0)
  assert.equal(t.r.rem.engines.size, 0)
  writeCfg(t.dir, { enabled: true })
  await t.tick()
  assert.equal(t.fired().length, 1)
})

test('a broken file is logged and the previous settings stay', async () => {
  const t = fixture()
  await t.say('/remind in 5 min to water plants')
  fs.writeFileSync(path.join(t.dir, 'reminders.json'), '{ not json')
  t.clock.t += 6 * MIN
  await t.tick()
  assert.equal(t.fired().length, 1)
  assert.ok(t.logs.some((l) => /reminders\.json ignored/.test(l)))
})

test('chats other than the configured one are not recorded or answered', async () => {
  const t = fixture()
  assert.equal(await t.say('/remind in 1 min to x', ALICE, { conversationId: G2 }), false)
  assert.equal(t.conn.sends.length, 0)
})

// ---------------------------------------------------------------------------------------------------------------
// The real Runtime and RuntimeConnection over a fake Baileys socket: one WhatsApp login, the allowlist guard, the
// server still gets every inbound frame.
// ---------------------------------------------------------------------------------------------------------------

class FakeSocket {
  ev = new EventEmitter()
  user = { id: '911111111111:7@s.whatsapp.net', lid: '55555555555555:7@lid' }
  sent: { jid: string; content: any; opts: any }[] = []
  sendMessage = async (jid: string, content: any, opts: any) => {
    this.sent.push({ jid, content, opts })
    return { key: { id: opts?.messageId ?? `OUT${this.sent.length}`, remoteJid: jid }, message: { conversation: content.text } } as any
  }
  groupMetadata = async (jid: string) => ({ id: jid, subject: 'Infra', announce: false, participants: [{ id: ME }] })
  sendPresenceUpdate = async () => {}
  readMessages = async () => {}
  end = () => {}
  logout = async () => {}
}

test('test-mode run: the real runtime delivers one reminder once through its one WhatsApp connection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-rt-rem-e2e-'))
  writeCfg(dir)
  let now = START
  const logs: string[] = []
  const posted: { route: string; frame: any }[] = []
  const sockets: FakeSocket[] = []
  const ref: { runtime?: Runtime } = {}
  const reminders = new RuntimeReminders({ dataDir: dir, connection: (id) => ref.runtime?.connections.get(id), log: (m) => logs.push(m), now: () => now })
  const runtime = new Runtime({
    runtimeId: 'test', dataDir: dir, log: (m) => logs.push(m), onInbound: (f) => reminders.onInbound(f),
    link: { post: async (route, frame) => void posted.push({ route, frame }) },
    socketFactory: () => { const s = new FakeSocket(); sockets.push(s); return s as unknown as WaSocketLike },
  })
  ref.runtime = runtime
  await runtime.onFrame({ type: 'connect', connectionId: CONN, stateKey: crypto.randomBytes(32).toString('base64'), authFlow: { kind: 'qr' }, allowlist: { version: 1, conversationIds: [G1] } } as ServerFrame)
  sockets[0].ev.emit('connection.update', { connection: 'open' })
  await new Promise((r) => setImmediate(r))
  const upsert = (chat: string, text: string, id: string) => runtime.connections.get(CONN)!.onUpsert({
    key: { remoteJid: chat, id, fromMe: false, participant: ALICE }, message: { conversation: text }, pushName: 'Alice', messageTimestamp: Math.floor(now / 1000),
  } as WAMessage)

  await upsert(G1, '/remind in 2 min to check the oven', 'E2E1')
  assert.equal(posted.filter((p) => p.route === 'inbound').length, 1, 'the server still gets the frame')
  await upsert(G2, '/remind in 2 min to leak', 'E2E2') // off the allowlist: dropped before anything reads it
  assert.equal(sockets[0].sent.length, 1)
  assert.match(sockets[0].sent[0].content.text, /Armed reminder #1/)
  assert.ok(hasBridgeMark(sockets[0].sent[0].content.text))

  for (let i = 0; i < 12; i++) { now += 15_000; await reminders.tick() } // 3 minutes of the 15 s ticker
  const alarms = sockets[0].sent.filter((s) => s.content.text.includes('⏰'))
  assert.equal(alarms.length, 1)
  assert.equal(alarms[0].jid, G1)
  assert.match(alarms[0].content.text, /Alice, reminder #1: check the oven/)
  assert.equal(alarms[0].opts.quoted.key.id, 'E2E1')
  assert.equal(sockets.length, 1, 'one WhatsApp socket: no second login')
  assert.ok(sockets.every((s) => s.sent.every((m) => m.jid === G1)))
  console.log(`# test-mode run: ${alarms.length} reminder delivered (${alarms[0].opts.messageId}) after ${12} ticks; total sends ${sockets[0].sent.length}`)
  reminders.close()
  await runtime.stop()
})
