import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Bridge } from '../src/core.js'
import { Store } from '../src/store.js'
import { parseConfig } from '../src/config.js'
import { nextDaily, planReminder } from '../src/reminder-time.js'
import { FakeTm8, FakeWa, GROUP, OWNER, inbound, setup } from './helpers.js'

const DAY = 86400_000
const START = Date.parse('2026-12-05T08:00:00Z') // Dubai noon
function fixture() {
  let time = START
  const t = setup({ now: () => time })
  t.cfg.timedReminders.timezone = 'Asia/Dubai'
  t.cfg.timedReminders.enabled = true
  t.cfg.timedReminders.followUps = { enabled: true }
  const ch = t.cfg.channels[1]; ch.trigger = 'all'
  const send = async (text: string, extra = {}) => {
    const m = inbound({ text, chatJid: GROUP, chatAltJid: null, fromMe: false, ts: time / 1000, ...extra })
    await t.bridge.onInbound(m); return m
  }
  const digest = () => t.wa.sent.filter(m => m.text.includes('Still open here'))
  return { ...t, ch, send, digest, at: (iso: string) => { time = Date.parse(iso) }, advance: (ms: number) => { time += ms } }
}

test('F01 one config arms asks, promises and timed items in one daily digest, with no age/count cap', async () => {
  const t = fixture()
  const ask = await t.send('please check the build')
  t.bridge.followUps.observeAgent(t.ch, 'promise-1', "I'll send the report", ask.id, 'agent')
  await t.send('/remind in 20 min to call home')
  t.advance(DAY)
  assert.equal(await t.bridge.followUps.tick(), 1)
  assert.equal(t.digest().length, 1)
  assert.match(t.digest()[0].text, /check the build/)
  assert.match(t.digest()[0].text, /send the report/)
  assert.match(t.digest()[0].text, /call home/)
  assert.equal(await t.bridge.followUps.tick(), 0)
  for (let i = 0; i < 35; i++) { t.advance(DAY); await t.bridge.followUps.tick() }
  assert.equal(t.digest().length, 36)
  assert.equal(t.digest().filter(m => m.text.includes('still wanted?')).length, 1)
  assert.equal((t.store.db.prepare("SELECT count(*) AS n FROM follow_up_items WHERE status = 'open'").get() as any).n, 3)
})

test('F02 done/drop/snooze are chat and requester scoped; ambiguous bare commands ask for an id', async () => {
  const t = fixture()
  await t.send('please check build'); await t.send('please send report'); await t.send('please book venue')
  await t.send('done')
  assert.match(t.wa.sent.at(-1)!.text, /which item/i)
  await t.send('drop 3')
  await t.send('done 1')
  await t.send('snooze 2 2d')
  t.advance(DAY); await t.bridge.followUps.tick(); assert.equal(t.digest().length, 0)
  t.advance(DAY); await t.bridge.followUps.tick(); assert.equal(t.digest().length, 1)
  assert.match(t.digest()[0].text, /2\. .*send report/)
  assert.doesNotMatch(t.digest()[0].text, /check build|book venue/)
})

test('F03 quiet hours wait, >24h silence catches up once; DM and group stay separate', async () => {
  const t = fixture()
  await t.send('please check build')
  await t.send('@tm8 please check private task', { chatJid: OWNER, chatAltJid: null })
  t.at('2026-12-09T19:00:00Z') // 23 Dubai
  assert.equal(await t.bridge.followUps.tick(), 0)
  t.at('2026-12-10T05:00:00Z') // 09 Dubai
  assert.equal(await t.bridge.followUps.tick(), 2)
  assert.deepEqual(new Set(t.digest().map(m => m.jid)), new Set([GROUP, OWNER]))
  assert.equal(await t.bridge.followUps.tick(), 0)
})

test('F04 user zones: explicit statement, country fallback, ambiguous and unknown ask once', async () => {
  const t = fixture()
  await t.send("I'm in London")
  await t.send('/remind tomorrow 9am to walk')
  assert.match(t.wa.sent.at(-1)!.text, /Europe\/London/)
  const india = '919999999999@s.whatsapp.net'
  await t.send('/remind tomorrow 9am to walk', { senderJid: india, senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /Asia\/Kolkata/)
  const us = '12125551234@s.whatsapp.net'
  t.ch.allowedSenders!.push(us)
  await t.send('/remind tomorrow 9am', { senderJid: us, senderAltJid: null })
  await t.send('/remind tomorrow 9am', { senderJid: us, senderAltJid: null })
  assert.equal(t.wa.sent.filter(m => m.text.includes('Which timezone')).length, 1)
  assert.equal((t.store.db.prepare('SELECT count(*) AS n FROM timed_reminders').get() as any).n, 2)
  await t.send('/tz America/New_York', { senderJid: us, senderAltJid: null })
  await t.send('/remind tomorrow 9am', { senderJid: us, senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /America\/New_York/)
})

test('F05 travel keeps recurring wall clock, one-time instant; confirmations use new local time', async () => {
  const t = fixture()
  await t.send('/tz Europe/London')
  await t.send('/remind every day 9am to walk')
  await t.send('/remind tomorrow 10am to call')
  const before = t.store.db.prepare('SELECT * FROM timed_reminders ORDER BY id').all() as any[]
  await t.send('/tz Asia/Kolkata')
  const after = t.store.db.prepare('SELECT * FROM timed_reminders ORDER BY id').all() as any[]
  assert.equal(after[0].next_due, Date.parse('2026-12-06T03:30:00Z'))
  assert.equal(after[1].next_due, before[1].next_due)
  assert.equal(after[1].timezone, 'Asia/Kolkata')
  assert.match(t.wa.sent.at(-1)!.text, /15:30 Asia\/Kolkata/)
})

test('F06 DST gaps/folds ask; recurrence skips gaps and fires once in a fold', () => {
  assert.ok('question' in planReminder('tomorrow 2:30am', 'America/New_York', Date.parse('2026-03-07T17:00Z')))
  assert.ok('question' in planReminder('tomorrow 1:30am', 'America/New_York', Date.parse('2026-10-31T17:00Z')))
  assert.equal(nextDaily({ kind: 'daily', hour: 2, minute: 30 }, 'America/New_York', Date.parse('2026-03-08T05:00Z')), Date.parse('2026-03-09T06:30Z'))
  assert.equal(nextDaily({ kind: 'daily', hour: 1, minute: 30 }, 'America/New_York', Date.parse('2026-11-01T05:31Z')), Date.parse('2026-11-02T06:30Z'))
})

test('F07 restart: learned zones, open ledger and day/provider id survive reopened SQLite; concurrent sweeps once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-follow-up-'))
  let time = START
  const cfg = parseConfig({ ownerJids: [OWNER], timedReminders: { enabled: true, followUps: { enabled: true } }, channels: [{ id: 'team', jid: GROUP, title: 'Team', trigger: 'all' }] }, dir)
  const file = path.join(dir, 'bridge.sqlite'), wa = new FakeWa(), tm8 = new FakeTm8()
  const opts = { now: () => time, log: () => {}, mediaDir: path.join(dir, 'media'), tokenDir: path.join(dir, 'tokens') }
  let store = new Store(file, () => time)
  try {
    let b = new Bridge(cfg, store, wa, tm8, opts)
    await b.onInbound(inbound({ text: '/tz Europe/London', chatJid: GROUP, chatAltJid: null, ts: time / 1000 }))
    await b.onInbound(inbound({ text: 'please check build', chatJid: GROUP, chatAltJid: null, ts: time / 1000 }))
    time += DAY; wa.up = false
    await Promise.all([b.followUps.tick(), b.followUps.tick()])
    store.db.close(); store = new Store(file, () => time); b = new Bridge(cfg, store, wa, tm8, opts)
    wa.up = true
    await b.followUps.tick(); await b.flushQueue()
    assert.equal(wa.sent.filter(m => m.text.includes('Still open here')).length, 1)
    await b.onInbound(inbound({ text: '/remind tomorrow 9am', chatJid: GROUP, chatAltJid: null, ts: time / 1000 }))
    assert.match(wa.sent.at(-1)!.text, /Europe\/London/)
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }) }
})

test('F08 two users use their own local days with one learned chat window; no extra digest', async () => {
  const t = fixture(), india = '919999999999@s.whatsapp.net'
  await t.send('/tz America/New_York')
  await t.send('please check US build')
  await t.send('please check India build', { senderJid: india, senderAltJid: null })
  t.at('2026-12-06T05:00:00Z') // 00 NY: no digest may interrupt that user
  assert.equal(await t.bridge.followUps.tick(), 0)
  t.at('2026-12-06T14:00:00Z') // 09 NY / 19:30 India / 18 Dubai
  assert.equal(await t.bridge.followUps.tick(), 1)
  assert.match(t.digest()[0].text, /America\/New_York/)
  assert.match(t.digest()[0].text, /Asia\/Kolkata/)
  await t.send('please check another build')
  assert.equal(await t.bridge.followUps.tick(), 0)
})

test('F09 city-free and auto config load; unknown LID and ambiguous countries ask once; invalid zones rejected', async () => {
  const t = fixture()
  const noCity = parseConfig({ timedReminders: { enabled: true, followUps: { enabled: true } }, channels: [] }, '/tmp')
  assert.equal(noCity.timedReminders.timezone, 'auto')
  assert.equal(parseConfig({ timedReminders: { enabled: true, timezone: 'auto' } }, '/tmp').timedReminders.timezone, 'auto')
  assert.throws(() => parseConfig({ timedReminders: { timezone: 'Mars/Olympus' } }, '/tmp'), /invalid timezone/)
  t.cfg.timedReminders.timezone = 'auto'
  const unknown = '777777777@lid'
  t.ch.allowedSenders!.push(unknown)
  await t.send('/remind tomorrow 9am', { senderJid: unknown, senderAltJid: null })
  await t.send('/remind tomorrow 9am', { senderJid: unknown, senderAltJid: null })
  assert.equal(t.wa.sent.filter(m => m.text.includes('Which timezone')).length, 1)
  for (const person of ['12125551234@s.whatsapp.net', '551199999999@s.whatsapp.net', '79999999999@s.whatsapp.net']) {
    t.ch.allowedSenders!.push(person)
    await t.send('/remind tomorrow 9am', { senderJid: person, senderAltJid: null })
    await t.send('/remind tomorrow 9am', { senderJid: person, senderAltJid: null })
  }
  assert.equal(t.wa.sent.filter(m => m.text.includes('Which timezone')).length, 4)
  assert.equal((t.store.db.prepare('SELECT count(*) AS n FROM timed_reminders').get() as any).n, 0)
})

test('F10 another user cannot close or list someone else’s items; PN/LID aliases can', async () => {
  const t = fixture()
  await t.send('please check build')
  await t.send('done 1', { senderJid: '919999999999@s.whatsapp.net', senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /No matching open item/)
  await t.send('/asks', { senderJid: '919999999999@s.whatsapp.net', senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /No open items/)
  const original = t.store.history(t.ch.id, 10).find(m => m.text === 'please check build')!
  await t.send('done 1', { senderJid: original.sender_alt_jid, senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /Item 1 done/)
})

test('F11 closing an offline item removes its unsent digest; timed occurrence never closes the work', async () => {
  const t = fixture()
  await t.send('/remind in 20 min to call home')
  t.advance(20 * 60000); await t.bridge.reminders.tick()
  assert.equal((t.store.db.prepare('SELECT status FROM follow_up_items').get() as any).status, 'open')
  t.advance(DAY); t.wa.up = false; await t.bridge.followUps.tick()
  await t.send('done 1')
  t.wa.up = true; await t.bridge.flushQueue()
  assert.equal(t.digest().length, 0)
  assert.equal(await t.bridge.followUps.tick(), 0)
})

test('F12 no promised work is closed by acknowledgement, a PR link or negated completion', async () => {
  const t = fixture(), ask = await t.send('please check build')
  for (const text of ['On it', 'PR https://github.com/example/test/pull/1', 'not done yet']) t.bridge.followUps.observeAgent(t.ch, text, text, ask.id, 'agent')
  assert.equal((t.store.db.prepare('SELECT status FROM follow_up_items').get() as any).status, 'open')
  t.bridge.followUps.observeAgent(t.ch, 'done-msg', 'Completed and verified', ask.id, 'agent')
  assert.equal((t.store.db.prepare('SELECT status FROM follow_up_items').get() as any).status, 'done')
})

test('F13 several offline days coalesce to one catch-up and no same-day digest after reconnect', async () => {
  const t = fixture(); await t.send('please check build')
  t.wa.up = false; t.advance(DAY); await t.bridge.followUps.tick()
  t.advance(5 * DAY); await t.bridge.followUps.tick()
  assert.equal(t.store.queued().filter(r => r.idempotency_key?.startsWith('follow-up:')).length, 1)
  t.wa.up = true; await t.bridge.flushQueue(); await t.bridge.followUps.tick()
  assert.equal(t.digest().length, 1)
  t.advance(DAY); await t.bridge.followUps.tick(); assert.equal(t.digest().length, 2)
})

test('F14 closing one offline item rebuilds remaining items, and delivers no second digest that day', async () => {
  const t = fixture(); await t.send('please check build'); await t.send('please send report')
  t.wa.up = false; t.advance(DAY); await t.bridge.followUps.tick()
  await t.send('done 1'); t.wa.up = true; await t.bridge.followUps.tick()
  assert.equal(t.digest().length, 1)
  assert.match(t.digest()[0].text, /send report/); assert.doesNotMatch(t.digest()[0].text, /check build/)
  await t.send('please check new thing'); await t.bridge.followUps.tick()
  assert.equal(t.digest().length, 1)
})

test('F15 enabling follow-ups imports historical asks/promises and preserves threaded completion', async () => {
  const t = fixture(); t.cfg.timedReminders.followUps!.enabled = false
  const open = await t.send('please check existing build')
  const closed = await t.send('please send existing report')
  const auth = t.bridge.authenticate(`Bearer ${t.bridge.issueToken('test-agent', t.ch.id)}`)
  await t.bridge.say(auth, { text: "I'll check it tomorrow", reply_to: open.id, idempotency_key: 'promise' })
  await t.bridge.say(auth, { text: 'Completed and verified', reply_to: closed.id, idempotency_key: 'done' })
  t.advance(DAY); t.cfg.timedReminders.followUps!.enabled = true
  await t.bridge.followUps.tick()
  assert.equal(t.digest().length, 1)
  assert.match(t.digest()[0].text, /existing build|check it tomorrow/)
  assert.match(t.digest()[0].text, /promised/)
  assert.doesNotMatch(t.digest()[0].text, /existing report/)
  await t.bridge.followUps.tick(); assert.equal(t.digest().length, 1)
})

test('F16 user setting changes replan existing daily alarms at the next tick, preserving one-time instant', async () => {
  const t = fixture()
  await t.send('/remind every day 9am to walk'); await t.send('/remind tomorrow 10am to call')
  const instant = (t.store.db.prepare('SELECT next_due FROM timed_reminders WHERE id = 2').get() as any).next_due
  t.cfg.timedReminders.userTimezones[OWNER] = 'Europe/London'
  await t.bridge.reminders.tick()
  const rows = t.store.db.prepare('SELECT * FROM timed_reminders ORDER BY id').all() as any[]
  assert.equal(rows[0].next_due, Date.parse('2026-12-05T09:00Z'))
  assert.equal(rows[1].next_due, instant); assert.equal(rows[1].timezone, 'Europe/London')
})

test('F17 direct-chat travel updates the daily digest quiet window', async () => {
  const t = fixture()
  await t.send('@tm8 please check private task', { chatJid: OWNER, chatAltJid: null })
  await t.send('/tz America/New_York', { chatJid: OWNER, chatAltJid: null })
  t.at('2026-12-06T05:00Z'); assert.equal(await t.bridge.followUps.tick(), 0)
  t.at('2026-12-06T14:00Z'); assert.equal(await t.bridge.followUps.tick(), 1)
  assert.equal(t.digest()[0].jid, OWNER)
})

test('F18 addressed imperative opens an item; a plain question closes on its actual answer', async () => {
  const t = fixture(); t.ch.trigger = 'mention'
  await t.send('@tm8 check the build')
  const q = await t.send('@tm8 what time is lunch?')
  assert.equal((t.store.db.prepare('SELECT count(*) AS n FROM follow_up_items').get() as any).n, 2)
  t.bridge.followUps.observeAgent(t.ch, 'answer', 'Lunch is at noon', q.id, 'agent')
  t.advance(DAY); await t.bridge.followUps.tick()
  assert.match(t.digest()[0].text, /check the build/)
  assert.doesNotMatch(t.digest()[0].text, /what time is lunch/)
})

test('F19 no implicit owner city; explicit owner fallback never applies to other users', async () => {
  const t = fixture(), us = '12125551234@s.whatsapp.net'
  t.cfg.ownerJids.push(us); t.ch.allowedSenders!.push(us)
  t.cfg.timedReminders.timezone = 'auto'
  await t.send('/remind tomorrow 9am', { senderJid: us, senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /Which timezone/)
  t.cfg.timedReminders.timezone = 'Asia/Dubai'
  await t.send('/remind tomorrow 9am', { senderJid: us, senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /Asia\/Dubai/)
  await t.send('/remind tomorrow 9am', { senderJid: '919999999999@s.whatsapp.net', senderAltJid: null })
  assert.match(t.wa.sent.at(-1)!.text, /Asia\/Kolkata/)
})

test('F20 daily digest reuses provider ID after lost ack and bridge restart', async () => {
  const t = fixture(); await t.send('please check build'); t.advance(DAY)
  const real = t.wa.sendText.bind(t.wa), ids: string[] = []
  let lost = true
  t.wa.sendText = async (...args) => { ids.push(args[3]!); const r = await real(...args); if (lost) { lost = false; throw new Error('accepted; ack lost') }; return r }
  await t.bridge.followUps.tick()
  const restarted = new Bridge(t.cfg, t.store, t.wa, t.tm8, { now: t.bridge.now, log: () => {}, mediaDir: t.mediaDir, tokenDir: t.tokenDir })
  await restarted.followUps.tick()
  assert.equal(ids.length, 2); assert.ok(ids[0]); assert.equal(new Set(ids).size, 1)
  assert.equal(t.digest().length, 1)
})

test('F21 explicit registration covers requests beyond phrase detection and cannot cross chats', async () => {
  const t = fixture(), source = await t.send('The blue one, after lunch')
  const result = t.bridge.followUps.request(t.ch, { source_message_id: source.id, text: 'Send the blue report after lunch' })
  assert.equal(result.open, true)
  assert.equal(t.bridge.followUps.request(t.ch, { source_message_id: source.id }).id, result.id)
  assert.throws(() => t.bridge.followUps.request(t.cfg.channels[0], { source_message_id: source.id }), /inbound message in this chat/)
  t.advance(DAY); await t.bridge.followUps.tick()
  assert.match(t.digest()[0].text, /blue report/)
})

test('F22 ordinary I am chatter is not mistaken for a timezone statement', async () => {
  const t = fixture(); await t.send('I am happy about the build')
  assert.equal(t.wa.sent.filter(m => /timezone/i.test(m.text)).length, 0)
  await t.send("I'm in an unknown city"); await t.send("I'm in an unknown city")
  assert.equal(t.wa.sent.filter(m => m.text.includes('Which timezone')).length, 1)
})

test('F23 routine 24h idempotency cleanup retains durable timed and digest keys offline', async () => {
  const t = fixture(); await t.send('/remind in 20 min to call home')
  t.wa.up = false; t.advance(DAY); await t.bridge.reminders.tick(); await t.bridge.followUps.tick()
  t.advance(3 * DAY); t.store.expireIdempotencyKeys(); await t.bridge.followUps.tick()
  assert.equal(t.store.queued().filter(r => r.idempotency_key?.startsWith('follow-up:')).length, 1)
  assert.equal(t.store.queued().filter(r => r.idempotency_key?.startsWith('timed-reminder:')).length, 1)
})

test('F24 failed provider sends do not silently stop open work: one retry round next day, same provider ID', async () => {
  const t = fixture(); await t.send('please check build'); t.advance(DAY)
  const real = t.wa.sendText.bind(t.wa), ids: string[] = []
  t.wa.sendText = async (...args) => { ids.push(args[3]!); throw new Error('provider refused') }
  for (let i = 0; i < 10; i++) await t.bridge.followUps.tick()
  assert.equal(ids.length, 5)
  t.wa.sendText = async (...args) => { ids.push(args[3]!); return real(...args) }
  t.advance(DAY); await t.bridge.followUps.tick()
  assert.equal(t.digest().length, 1); assert.equal(new Set(ids).size, 1)
  await t.bridge.followUps.tick(); assert.equal(t.digest().length, 1)
})

test('F25 send receipt and promise ledger commit together before message-log failures', async () => {
  const t = fixture(), source = await t.send('please check build')
  const auth = t.bridge.authenticate(`Bearer ${t.bridge.issueToken('test-agent', t.ch.id)}`)
  t.store.upsertBridgeMessage = () => { throw new Error('simulated interruption after send receipt') }
  await t.bridge.say(auth, { text: "I'll send the report", reply_to: source.id, idempotency_key: 'durable-promise' })
  assert.equal((t.store.db.prepare("SELECT count(*) AS n FROM follow_up_items WHERE kind = 'promise'").get() as any).n, 1)
})

test('F26 unrecognised travel asks once, blocks new local-time schedules and pauses recurring alarms', async () => {
  const t = fixture(); await t.send('/remind every day 9am to walk')
  await t.send("I'm in an unknown city"); await t.send("I'm in an unknown city")
  assert.equal(t.wa.sent.filter(m => m.text.includes('Which timezone')).length, 1)
  await t.send('/remind tomorrow 9am to new task')
  assert.equal((t.store.db.prepare('SELECT count(*) AS n FROM timed_reminders').get() as any).n, 1)
  t.advance(DAY); assert.equal(await t.bridge.reminders.tick(), 0)
  await t.send('/tz Europe/London'); assert.equal(await t.bridge.reminders.tick(), 1)
})
