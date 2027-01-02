/**
 * The LiveKit webhook receiver — `POST /v2/voice/webhook`.
 *
 * WHY THIS IS NOT A CATALOG OPERATION. The catalog describes what a tm8 CLIENT
 * can ask this node to do. This is the opposite direction: a server-to-server
 * callback from the SFU, authenticated by LiveKit's own signing key rather than
 * by a tm8 identity. Putting it in the catalog would hand every client a
 * discoverable "publish a roster event" verb, which is precisely what it must
 * not be. The catalog says so at its `voice.token.create` row.
 *
 * WHY IT READS RAW BYTES. LiveKit signs the request body and puts the digest in
 * the bearer token's `sha256` claim. A body that has been parsed and
 * re-serialized has a different digest even when semantically identical, so
 * this route MUST be dispatched before the shared JSON body reader — the same
 * placement, and for the same class of reason, as the raw file-upload PUT.
 *
 * WHAT IT PRODUCES. A `voice.rooms` frame to everybody who has the Space open
 * (`voice/roster.ts`). Never a durable event, never a ledger row: who is there
 * is a live fact about the SFU, and a row of it would outlive a crash.
 *
 * FAILURE POSTURE. Every refusal answers 401/400 and publishes NOTHING. An
 * unverified webhook is not a lesser-trusted webhook; a roster is only worth
 * anything if the SFU is the only thing that can write it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import type { LiveKitConfig } from './config.js';
import { verifyWebhookRequest } from '../voice/livekit-token.js';
import type { VoiceRoster } from '../voice/roster.js';

export const VOICE_WEBHOOK_PATH = '/v2/voice/webhook';

/** What the route needs in order to say who is in which room. */
export interface VoiceWebhookOptions {
  readonly livekit: Pick<LiveKitConfig, 'apiKey' | 'apiSecret'>;
  readonly roster: Pick<VoiceRoster, 'joined' | 'left'>;
  readonly log?: (message: string) => void;
}

/** Returns `true` when it handled the request, mirroring the upload route. */
export type VoiceWebhookRoute = (
  req: IncomingMessage,
  res: ServerResponse,
  context: { requestId: string },
) => Promise<boolean>;

interface LiveKitWebhookEvent {
  event?: unknown;
  room?: { name?: unknown } | undefined;
  participant?: { identity?: unknown; name?: unknown; sid?: unknown } | undefined;
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('webhook body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function reply(res: ServerResponse, status: number, requestId: string, body: unknown): true {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'x-content-type-options': 'nosniff',
    'x-tm8-request-id': requestId,
  });
  res.end(payload);
  return true;
}

export function createVoiceWebhookRoute(options: VoiceWebhookOptions): VoiceWebhookRoute {
  return async (req, res, context) => {
    const pathname = new URL(req.url ?? '/', 'http://tm8.invalid').pathname;
    if ((req.method ?? 'GET') !== 'POST' || pathname !== VOICE_WEBHOOK_PATH) return false;

    let raw: Buffer;
    try {
      raw = await readRawBody(req, 256 * 1024);
    } catch {
      return reply(res, 400, context.requestId, { error: { code: 'invalid_input', message: 'unreadable body' } });
    }

    const verdict = verifyWebhookRequest(
      req.headers.authorization,
      raw,
      options.livekit.apiKey,
      options.livekit.apiSecret,
    );
    if (!verdict.ok) {
      options.log?.(`[voice] webhook rejected: ${verdict.reason}`);
      return reply(res, 401, context.requestId, {
        error: { code: 'unauthorized', message: `livekit webhook rejected: ${verdict.reason}` },
      });
    }

    let event: LiveKitWebhookEvent;
    try {
      event = JSON.parse(raw.toString('utf8')) as LiveKitWebhookEvent;
    } catch {
      return reply(res, 400, context.requestId, { error: { code: 'invalid_input', message: 'body is not JSON' } });
    }

    const type = typeof event.event === 'string' ? event.event : '';
    const roomName = typeof event.room?.name === 'string' ? event.room.name : '';
    const identity = typeof event.participant?.identity === 'string' ? event.participant.identity : '';

    // Every other LiveKit event type (track_published, room_started, egress…)
    // is acknowledged and ignored. Answering 200 matters: LiveKit retries a
    // non-2xx, so refusing events we simply do not model would turn an
    // uninteresting callback into a retry storm.
    if (type !== 'participant_joined' && type !== 'participant_left') {
      return reply(res, 200, context.requestId, { data: { ignored: type || 'unknown' } });
    }
    if (roomName === '' || identity === '') {
      return reply(res, 400, context.requestId, {
        error: { code: 'invalid_input', message: 'participant event has no room name or identity' },
      });
    }

    const sid = typeof event.participant?.sid === 'string' ? event.participant.sid : '';
    const name = typeof event.participant?.name === 'string' && event.participant.name !== ''
      ? event.participant.name
      : identity;

    try {
      if (type === 'participant_joined') await options.roster.joined(roomName, identity, name, sid);
      else options.roster.left(roomName, identity, sid);
    } catch (cause) {
      // Answered 200 all the same: LiveKit would say it again and again, and the roster asks by itself soon.
      options.log?.(`[voice] ${type} for ${roomName} was not taken in: ${String(cause)}`);
    }

    return reply(res, 200, context.requestId, { data: { room: roomName } });
  };
}
