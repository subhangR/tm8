import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { Bridge } from '../src/core.js'
import { parseConfig } from '../src/config.js'
import { briefMainChat, apiReference } from '../src/briefing.js'
import { startHttp } from '../src/http.js'
import { planReminder } from '../src/reminder-time.js'
import { Store } from '../src/store.js'
import { FakeTm8, FakeWa, GROUP, OWNER, inbound, setup } from './helpers.js'

const START = Date.parse('2026-12-05T16:00:00Z') // 20:00 Dubai
const minute = 60_000
function fixture() {
  let time = START
  const t = setup({ now: () => time })
  t.cfg.timedReminders.enabled = true
  t.cfg.timedReminders.timezone = 'Asia/Dubai'
  const ch = t.cfg.channels[1]
  ch.trigger = 'all'
  const advance = (ms: number) => { time += ms }
  const at = (iso: string) => { time = Date.parse(iso) }
  const input = (text: string, id?: string) => inbound({ text, ...(id ? { id } : {}), chatJid: GROUP, chatAltJid: null, fromMe: false, senderName: 'Tharak', ts: time / 1000 })
  const send = async (text: string, id?: string) => { const m = input(text, id); await t.bridge.onInbound(m); return m }
  const fired = () => t.wa.sent.filter(m => m.text.includes('⏰'))
  const request = (source: string, when: string, key = source) => t.bridge.reminders.request(ch, { source_message_id: source, when, text: 'check the oven', idempotency_key: key })
  return { ...t, ch, input, advance, at, send, fired, request }
}

test('A01 timed at 10:30pm arms immediately and fires in the same group', async () => {
  const t = fixture()
  await t.send('remind me at 10:30pm to check the oven')
  assert.match(t.wa.sent.at(-1)!.text, /Armed reminder #1 at 05\/12\/2026, 22:30 Asia\/Dubai/)
  t.advance(149 * minute)
  assert.equal(await t.bridge.reminders.tick(), 0)
  t.advance(minute)
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.equal(t.fired().length, 1)
  assert.equal(t.fired()[0].jid, GROUP)
  assert.match(t.fired()[0].text, /Tharak, reminder #1: check the oven/)
  assert.ok(t.fired()[0].quoted)
  assert.equal(t.tm8.posts.length, 0) // no model turn, loop, member, or manual enable
})

test('A02 in 20 min fires after exactly 20 minutes', async () => {
  const t = fixture()
  await t.send('/remind in 20 min to stretch')
  t.advance(20 * minute - 1)
  assert.equal(await t.bridge.reminders.tick(), 0)
  t.advance(1)
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.match(t.fired()[0].text, /stretch/)
})

test('A03 recurring every day 9am follows local calendar days and skips missed days', async () => {
  const t = fixture()
  await t.send('/remind every day 9am to stand up')
  assert.match(t.wa.sent.at(-1)!.text, /every day; next at 06\/12\/2026, 09:00 Asia\/Dubai/)
  t.at('2026-12-06T05:00:00Z')
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.equal(await t.bridge.reminders.tick(), 0)
  t.at('2026-12-10T08:00:00Z')
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.equal(t.fired().length, 2)
  const row = t.store.db.prepare('SELECT next_due FROM timed_reminders').get() as { next_due: number }
  assert.equal(row.next_due, Date.parse('2026-12-11T05:00:00Z'))
})

test('A04 list shows the requester armed schedule and exact zone', async () => {
  const t = fixture()
  await t.send('/remind in 20 min to walk')
  await t.send('/remind list')
  assert.match(t.wa.sent.at(-1)!.text, /#1 armed: walk.*20:20 Asia\/Dubai/)
})

test('A05 cancel removes a future reminder and an offline queued occurrence', async () => {
  const t = fixture()
  await t.send('/remind in 20 min')
  t.wa.up = false
  t.advance(20 * minute)
  await t.bridge.reminders.tick()
  assert.equal(t.store.queued().filter(row => row.idempotency_key?.startsWith('timed-reminder:')).length, 1)
  await t.send('/remind cancel 1')
  t.wa.up = true
  await t.bridge.flushQueue()
  assert.equal(t.fired().length, 0)
  assert.match(t.wa.sent.at(-1)!.text, /cancelled; nothing is armed/)
})

test('A06 edit changes due time and content, leaving no old occurrence', async () => {
  const t = fixture()
  await t.send('/remind in 20 min to old task')
  await t.send('/remind edit 1 in 40 min to new task')
  t.advance(20 * minute)
  assert.equal(await t.bridge.reminders.tick(), 0)
  t.advance(20 * minute)
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.match(t.fired()[0].text, /new task/)
})

test('A07 restart survival uses a reopened on-disk SQLite database', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-reminder-restart-'))
  let time = START
  const cfg = parseConfig({ ownerJids: [OWNER], timedReminders: { enabled: true, timezone: 'Asia/Dubai' }, channels: [{ id: 'team', jid: GROUP, title: 'Team', trigger: 'all' }] }, dir)
  const file = path.join(dir, 'bridge.sqlite')
  let store = new Store(file, () => time)
  const wa = new FakeWa(), tm8 = new FakeTm8()
  const options = { now: () => time, log: () => {}, tokenDir: path.join(dir, 'tokens'), mediaDir: path.join(dir, 'media') }
  try {
    let bridge = new Bridge(cfg, store, wa, tm8, options)
    await bridge.onInbound(inbound({ text: 'remind me in 20 min', chatJid: GROUP, chatAltJid: null, ts: time / 1000 }))
    store.db.close()
    time += 20 * minute
    store = new Store(file, () => time)
    bridge = new Bridge(cfg, store, wa, tm8, options)
    assert.equal(await bridge.reminders.tick(), 1)
    assert.equal(await bridge.reminders.tick(), 0)
    assert.equal(wa.sent.filter(m => m.text.includes('⏰')).length, 1)
  } finally {
    store.db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('A08 Asia/Dubai tomorrow 8am, implicit past time tomorrow, explicit past today asks', async () => {
  const t = fixture()
  await t.send('/remind tomorrow 8am')
  await t.send('/remind at 7pm') // already 20:00 Dubai
  assert.match(t.wa.sent.at(-1)!.text, /06\/12\/2026, 19:00 Asia\/Dubai/)
  await t.send('/remind today 8am')
  assert.match(t.wa.sent.at(-1)!.text, /nothing is armed.*That time today has passed; should I use tomorrow\?/)
  t.at('2026-12-06T04:00:00Z')
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.match(t.fired()[0].text, /reminder #1/)
  t.cfg.timedReminders.userTimezones[OWNER] = 'America/New_York'
  const src = await t.send('a new request')
  const result = t.request(src.id, 'tomorrow 8am')
  assert.equal(result.timezone, 'America/New_York')
  assert.equal(result.due_at, '2026-12-06T13:00:00.000Z')
})

test('A09 chat quiet over 24h still fires through normal outbound', async () => {
  const t = fixture()
  await t.send('/remind in 2 days to call home')
  t.advance(2 * 86400_000)
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.equal(t.fired().length, 1)
  assert.equal(t.fired()[0].jid, GROUP)
})

test('A10 fire once under concurrent sweeps and duplicate API/inbound requests', async () => {
  const t = fixture()
  const source = await t.send('request to create a reminder')
  const a = t.request(source.id, 'in 20 min', 'retry-key')
  const b = t.request(source.id, 'in 20 min', 'retry-key')
  assert.equal(a.id, b.id)
  const incoming = t.input('/remind in 20 min')
  await t.bridge.onInbound(incoming)
  await t.bridge.onInbound(incoming)
  t.advance(20 * minute)
  await Promise.all([t.bridge.reminders.tick(), t.bridge.reminders.tick(), t.bridge.flushQueue()])
  assert.equal(t.fired().length, 2) // exactly one per reminder
  assert.equal(new Set(t.fired().map(m => m.id)).size, 2)
})

test('A11 late fire after downtime sends once with original was due time', async () => {
  const t = fixture()
  await t.send('/remind at 10:30pm')
  t.advance(3 * 3600_000)
  await t.bridge.reminders.tick()
  assert.match(t.fired()[0].text, /was due 05\/12\/2026, 22:30 Asia\/Dubai/)
  assert.equal(await t.bridge.reminders.tick(), 0)
  assert.equal(t.fired().length, 1)
})

test('A12 group and configured third-party 1:1 keep destination and requester isolated', async () => {
  const t = fixture()
  const person = '919999999999@s.whatsapp.net'
  const direct = { id: 'direct', jid: person, title: 'Private chat', allowedSenders: [person] }
  t.cfg.channels.push(direct)
  // The loader accepts a configured 1:1, and no unconfigured chat can receive a send.
  const directCfg = parseConfig({ ...t.cfg, channels: [direct] }, '/tmp')
  const directStore = new Store(':memory:')
  try {
    const directBridge = new Bridge(directCfg, directStore, new FakeWa(), new FakeTm8())
    assert.equal(directBridge.ownJids.size, 0, 'a remote DM does not identify the operator as the bridge number')
  } finally { directStore.db.close() }
  await t.send('/remind in 20 min')
  await t.bridge.onInbound(inbound({ text: 'remind me in 20 min', chatJid: person, chatAltJid: null, fromMe: false,
    senderJid: person, senderAltJid: null, senderName: 'Ravi', ts: START / 1000 }))
  t.advance(20 * minute)
  await t.bridge.reminders.tick()
  assert.deepEqual(t.fired().map(m => m.jid), [GROUP, person])
  assert.match(t.fired()[1].text, /Ravi, reminder/)
})

test('A13 ambiguous time asks one short question and persists no schedule', async () => {
  const t = fixture()
  await t.send('remind me at 9')
  const text = t.wa.sent.at(-1)!.text
  assert.match(text, /nothing is armed. Did you mean 9am or pm\?/)
  assert.equal(text.split('?').length, 2)
  t.advance(2 * 86400_000)
  assert.equal(await t.bridge.reminders.tick(), 0)
})

test('A15 blocked is explicit in API, inbound answer, list and agent briefing', async () => {
  const t = fixture()
  t.cfg.timedReminders.enabled = false
  await t.send('/remind in 20 min')
  assert.match(t.wa.sent.at(-1)!.text, /Nothing is armed: timed reminders are off here/)
  assert.equal(await t.bridge.reminders.tick(), 0)
  assert.equal(parseConfig({ channels: [] }, '/tmp').timedReminders.enabled, false)
  const body = briefMainChat({ cfg: t.cfg, ch: t.ch, name: 'team-main', tokenFile: '/tmp/test-token' })
  assert.match(body, /never loops/)
  assert.match(body, /OFF \(operator config required\)/)
  assert.match(body, /Confirm the exact date\/zone and armed result/)
  assert.match(apiReference(t.cfg), /24h template gate/)
  // Enable, create, disable: stored active != currently armed.
  t.cfg.timedReminders.enabled = true
  await t.send('/remind in 20 min')
  t.cfg.timedReminders.enabled = false
  await t.send('/remind list')
  assert.match(t.wa.sent.at(-1)!.text, /blocked — timed reminders are off/)
})

test('HTTP: speaker auth and source bind channel/requester; create/list/edit/cancel and retry round-trip', async () => {
  const t = fixture()
  const source = await t.send('please set a reminder')
  const token = t.bridge.issueToken('test-speaker', t.ch.id)
  const server = await startHttp(t.bridge, '127.0.0.1', 0)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/reminders`
  const call = async (body: object) => fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ source_message_id: source.id, ...body }) })
  try {
    assert.equal((await fetch(url, { method: 'POST', body: '{}' })).status, 401)
    assert.equal((await call({ when: 'in 20 min' })).status, 400)
    const create = { when: 'at 10:30pm', text: 'oven', idempotency_key: 'http-create' }
    const a = await (await call(create)).json()
    assert.equal(a.armed, true)
    assert.equal((await (await call(create)).json()).id, a.id)
    assert.equal((await call({ ...create, source_message_id: 'unknown' })).status, 400)
    assert.equal((await (await call({ action: 'list' })).json()).reminders.length, 1)
    assert.equal((await (await call({ action: 'edit', id: a.id, when: 'tomorrow 8am', idempotency_key: 'http-edit' })).json()).due_at, '2026-12-06T04:00:00.000Z')
    assert.equal((await (await call({ action: 'cancel', id: a.id, idempotency_key: 'http-cancel' })).json()).armed, false)
    const retry = await (await call(create)).json()
    assert.equal(retry.armed, false)
    assert.match(retry.text, /cancelled/)
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())) }
})

test('outbox: offline queue survives restart, late label added at delivery, stable provider ID after lost ack', async () => {
  const t = fixture()
  await t.send('/remind in 20 min')
  t.wa.up = false
  t.advance(20 * minute)
  await t.bridge.reminders.tick()
  t.advance(2 * 86400_000)
  t.wa.up = true
  const realSend = t.wa.sendText.bind(t.wa)
  const attempts: string[] = []
  let lost = 2
  t.wa.sendText = async (...args) => {
    attempts.push(args[3]!)
    const r = await realSend(...args)
    if (lost-- > 0) throw new Error('accepted by provider; acknowledgement lost')
    return r
  }
  await t.bridge.flushQueue()
  const restarted = new Bridge(t.cfg, t.store, t.wa, t.tm8, { now: t.bridge.now, log: () => {}, mediaDir: t.mediaDir, tokenDir: t.tokenDir })
  await restarted.flushQueue()
  assert.equal(attempts.length, 3) // quoted, fallback unquoted, then no queued rows after success
  assert.ok(attempts[0])
  assert.equal(new Set(attempts).size, 1)
  assert.equal(t.fired().length, 1)
  assert.match(t.fired()[0].text, /was due 05\/12\/2026, 20:20 Asia\/Dubai/)
  assert.equal(t.store.queued().length, 0)
})

test('outbox: a provider window refusal becomes failed/blocked, never falsely sent', async () => {
  const t = fixture()
  await t.send('/remind in 20 min')
  t.wa.sendText = async () => { throw new Error('provider window closed') }
  t.advance(20 * minute)
  for (let i = 0; i < 5; i++) await t.bridge.reminders.tick()
  const source = t.store.history(t.ch.id, 10).find(m => !m.from_bridge)!
  const result = t.bridge.reminders.request(t.ch, { action: 'list', source_message_id: source.wa_msg_id })
  assert.match(result.text, /blocked — delivery failed; not delivered/)
  assert.equal(t.fired().length, 0)
})

test('authorization: other requester and other channel cannot list or mutate a reminder', async () => {
  const t = fixture()
  await t.send('/remind in 20 min')
  const foreign = inbound({ text: '/remind cancel 1', chatJid: GROUP, chatAltJid: null, fromMe: false,
    senderJid: '919999999999@s.whatsapp.net', senderAltJid: null, senderName: 'Other', ts: START / 1000 })
  await t.bridge.onInbound(foreign)
  assert.match(t.wa.sent.at(-1)!.text, /no reminder with that id for this requester/)
  assert.equal(t.bridge.reminders.request(t.ch, { action: 'list', source_message_id: foreign.id }).reminders!.length, 0)
  assert.throws(() => t.bridge.reminders.request(t.cfg.channels[0], { action: 'list', source_message_id: foreign.id }), /inbound message in this chat/)
})

test('timezones: validates config and refuses DST gaps/folds; daily recurrence remains at local 9am', () => {
  assert.throws(() => parseConfig({ timedReminders: { timezone: 'Mars/Olympus' } }, '/tmp'), /invalid timezone/)
  assert.throws(() => parseConfig({ timedReminders: { enabled: 'yes' } }, '/tmp'), /must be boolean/)
  assert.ok('question' in planReminder('tomorrow 2:30am', 'America/New_York', Date.parse('2026-03-07T17:00:00Z')))
  assert.ok('question' in planReminder('tomorrow 1:30am', 'America/New_York', Date.parse('2026-10-31T17:00:00Z')))
  assert.deepEqual(planReminder('every day 9am', 'America/New_York', Date.parse('2026-03-07T17:00:00Z')),
    { due: Date.parse('2026-03-08T13:00:00Z'), schedule: { kind: 'daily', hour: 9, minute: 0 } })
})

test('rebrief: a live #1548 chat gets timed-reminder instructions exactly once, token unchanged', async () => {
  const t = fixture()
  await t.bridge.ensureMainChat(t.ch)
  const name = t.bridge.mainName(t.ch)!
  const token = fs.readFileSync(t.bridge.tokenFileFor(name.name), 'utf8')
  t.store.db.prepare('DELETE FROM kv WHERE k = ?').run(`brief-timed-reminders:${name.name}`)
  assert.ok(t.store.getKv(`brief-reminders:${name.name}`)) // old #1548 marker remains
  const before = t.tm8.posts.length
  assert.deepEqual(await t.bridge.rebriefFollowUp(t.ch), [name.name])
  assert.match(t.tm8.posts[before].body, /POST \/reminders/)
  assert.deepEqual(await t.bridge.rebriefFollowUp(t.ch), [])
  assert.equal(fs.readFileSync(t.bridge.tokenFileFor(name.name), 'utf8'), token)
})

test('offline recurrence coalesces to one catch-up, and configuration off holds queued sends', async () => {
  const t = fixture()
  await t.send('/remind every day 9am')
  t.wa.up = false
  t.at('2026-12-06T05:00:00Z')
  await t.bridge.reminders.tick()
  t.at('2026-12-07T05:00:00Z')
  await t.bridge.reminders.tick()
  t.at('2026-12-08T05:00:00Z')
  await t.bridge.reminders.tick()
  assert.equal(t.store.queued().length, 1)
  t.cfg.timedReminders.enabled = false
  t.wa.up = true
  await t.bridge.flushQueue()
  assert.equal(t.fired().length, 0)
  t.cfg.timedReminders.enabled = true
  await t.bridge.reminders.tick()
  assert.equal(t.fired().length, 1)
  assert.match(t.fired()[0].text, /was due 06\/12\/2026, 09:00 Asia\/Dubai/)
})

test('rate limiting keeps a reminder due until a send slot is available', async () => {
  const t = fixture()
  await t.send('/remind in 20 min')
  t.advance(20 * minute)
  for (let i = 0; i < t.cfg.rateLimits.perChannelPerMinute; i++) t.bridge.takeSendSlot(`filler-${i}`, t.ch.id)
  assert.equal(await t.bridge.reminders.tick(), 0)
  t.advance(minute)
  assert.equal(await t.bridge.reminders.tick(), 1)
  assert.match(t.fired()[0].text, /was due/)
})
