/**
 * LIVE proof that the webhook receiver accepts a REAL LiveKit callback.
 *
 * WHY THIS EXISTS. `livekit-token.test.ts` proves the verifier accepts requests
 * signed the way this repo BELIEVES LiveKit signs them. That is a test of an
 * assumption against itself: if the belief is wrong — a differently-encoded
 * digest, a claim named something else, a `Bearer` prefix that is or is not
 * there — the unit test passes and production silently rejects every callback,
 * leaving voice channels that work for audio and show an empty roster forever.
 * Nothing but a real SFU can settle that.
 *
 * WHAT IT DOES. Spawns a real `livekit-server` pointed at a real HTTP listener
 * running the real `createVoiceWebhookRoute`, then drives a real participant in
 * with the real `lk` CLI, and asserts the roster changed.
 *
 * It SKIPS, loudly, when the LiveKit binaries are absent, so a machine without
 * them reports "not run" rather than a green it did not earn.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { VoiceRoomsFrame } from '@tm8/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createVoiceWebhookRoute } from '../../src/http/voice-webhook.js';
import { createLiveKitRooms } from '../../src/voice/livekit-rooms.js';
import { VoiceRoster } from '../../src/voice/roster.js';

// Spawning an SFU and waiting for an ICE handshake does not fit in vitest's
// 5s test / 10s hook defaults, and those defaults are LOAD-SENSITIVE — they
// pass on an idle machine and fail under a busy gate run.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const has = (bin: string): boolean => spawnSync('which', [bin], { encoding: 'utf8' }).status === 0;
const LIVEKIT_AVAILABLE = has('livekit-server') && has('lk');

const API_KEY = 'devkey';
// 32+ chars: livekit-server 1.13.4 refuses anything shorter.
const API_SECRET = 'tm8testsecret0123456789abcdefghij';
const SFU_PORT = 7885;
const WEBHOOK_PORT = 4699;
const ROOM = 'voice-channel-entity-id-under-test';
const IDENTITY = 'member-entity-id-under-test';
const SPACE = 'space-under-test';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!LIVEKIT_AVAILABLE)('LiveKit webhook, against a real SFU', () => {
  const livekit = { url: `ws://127.0.0.1:${SFU_PORT}`, apiUrl: `http://127.0.0.1:${SFU_PORT}`, apiKey: API_KEY, apiSecret: API_SECRET };
  const allowed = new Set([IDENTITY]);
  const frames: VoiceRoomsFrame[] = [];
  const rejections: string[] = [];
  // The real server asks Postgres; here the answer is fixed, because what is
  // under test is LiveKit, not the lookup.
  const factsOf = async (room: string, ids: readonly string[]) =>
    (room === ROOM ? { spaceId: SPACE, members: new Set(ids.filter((id) => allowed.has(id))) } : null);
  const roster = new VoiceRoster({ livekit: createLiveKitRooms(livekit), factsOf, publish: (frame) => frames.push(frame), log: (message) => rejections.push(message) });
  const who = () => roster.frameFor(SPACE).rooms.flatMap((room) => room.participants.map((one) => one.memberId));

  let sfu: ChildProcess | undefined;
  let listener: Server | undefined;
  let joiner: ChildProcess | undefined;

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tm8-livekit-'));
    const configPath = join(dir, 'livekit.yaml');
    writeFileSync(configPath, [
      `port: ${SFU_PORT}`,
      'rtc:',
      '  tcp_port: 7886',
      '  port_range_start: 50200',
      '  port_range_end: 50260',
      '  use_external_ip: false',
      'keys:',
      `  ${API_KEY}: ${API_SECRET}`,
      'webhook:',
      `  api_key: ${API_KEY}`,
      '  urls:',
      `    - http://127.0.0.1:${WEBHOOK_PORT}/v2/voice/webhook`,
      'logging:',
      '  level: error',
      '',
    ].join('\n'));

    const route = createVoiceWebhookRoute({ livekit, roster, log: (message) => rejections.push(message) });

    listener = createServer((req, res) => {
      void route(req, res, { requestId: 'req_live_test' }).then((handled) => {
        if (!handled) {
          res.writeHead(404);
          res.end();
        }
      });
    });
    await new Promise<void>((resolve) => listener!.listen(WEBHOOK_PORT, '127.0.0.1', resolve));

    sfu = spawn('livekit-server', ['--config', configPath], { stdio: 'ignore' });
    // Poll rather than sleep a fixed amount: the SFU is ready when it answers.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        await fetch(`http://127.0.0.1:${SFU_PORT}/`);
        break;
      } catch {
        await sleep(250);
      }
    }
  });

  afterAll(async () => {
    joiner?.kill('SIGKILL');
    sfu?.kill('SIGKILL');
    await new Promise<void>((resolve) => {
      if (!listener) return resolve();
      listener.close(() => resolve());
    });
  });

  it('receives, VERIFIES and applies a real participant_joined callback', async () => {
    joiner = spawn('lk', [
      'room', 'join',
      '--url', `ws://127.0.0.1:${SFU_PORT}`,
      '--api-key', API_KEY,
      '--api-secret', API_SECRET,
      '--identity', IDENTITY,
      '--publish-demo',
      ROOM,
    ], { stdio: 'ignore' });

    for (let attempt = 0; attempt < 60 && who().length === 0; attempt += 1) await sleep(500);

    // The load-bearing assertion. A rejected signature leaves the roster empty
    // and puts its reason in `rejections`, so surface that in the message
    // rather than reporting a bare "expected 1, got 0".
    expect(who(), `roster empty; webhook log: ${rejections.join(' | ')}`).toEqual([IDENTITY]);
    expect(frames.at(-1)?.rooms[0]?.participants).toHaveLength(1);
    // No rejection was logged: proves it was ACCEPTED, not that it never arrived.
    expect(rejections.filter((line) => line.includes('rejected'))).toEqual([]);
  });

  it('finds the same by asking, as after a restart', async () => {
    const again = new VoiceRoster({ livekit: createLiveKitRooms(livekit), factsOf, publish: () => undefined, log: (message) => rejections.push(message) });
    await again.check();
    expect(rejections).toEqual([]);
    expect(again.frameFor(SPACE).rooms.flatMap((room) => room.participants.map((one) => one.memberId))).toEqual([IDENTITY]);
  });

  it('puts out who may not be there any more, and hears of it', async () => {
    allowed.delete(IDENTITY);
    await roster.check();
    for (let attempt = 0; attempt < 60 && who().length > 0; attempt += 1) await sleep(500);
    expect(who()).toEqual([]);
    expect(await createLiveKitRooms(livekit).who(ROOM).catch(() => [])).toEqual([]);
  });
});
