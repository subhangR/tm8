/**
 * What this node asks of LiveKit itself: which rooms are open, who is in them,
 * and to put somebody out. Three calls of its public HTTP protocol (Twirp), so
 * no library of its is needed here, for the reason `livekit-token.ts` gives.
 */
import type { LiveKitConfig } from '../http/config.js';
import { signLiveKitToken } from './livekit-token.js';

const TIMEOUT_MS = 3_000;
const TOKEN_TTL_SECONDS = 30;

export interface LiveKitParticipant {
  /** The tm8 member entity id. */
  readonly identity: string;
  readonly name: string;
  /** LiveKit's id of this ONE connection. The same person coming in again has another. */
  readonly sid: string;
}

export interface LiveKitRooms {
  /** The names of the open rooms. One may be empty: it was just left. */
  rooms(): Promise<string[]>;
  who(room: string): Promise<LiveKitParticipant[]>;
  /** To everybody who is in the room now, and to nobody else. */
  tell(room: string, topic: string, text: string): Promise<void>;
  /** Puts them out, and takes back the passes they were given for this room so far. */
  out(room: string, identity: string): Promise<void>;
}

export function createLiveKitRooms(
  config: LiveKitConfig,
  options: { readonly fetch?: typeof fetch; readonly now?: () => number } = {},
): LiveKitRooms {
  const send = options.fetch ?? fetch;
  const seconds = (): number => Math.floor((options.now ?? Date.now)() / 1000);

  async function ask(method: string, body: object, video: object): Promise<Record<string, unknown>> {
    const now = seconds();
    const token = signLiveKitToken({ iss: config.apiKey, nbf: now - 60, exp: now + TOKEN_TTL_SECONDS, video }, config.apiSecret);
    const res = await send(`${config.apiUrl}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`livekit ${method} answered ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }
  const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value : []);
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');

  return {
    async rooms() {
      const { rooms } = await ask('ListRooms', {}, { roomList: true });
      return list(rooms).map((room) => text(room['name'])).filter((name) => name !== '');
    },
    async who(room) {
      const { participants } = await ask('ListParticipants', { room }, { roomAdmin: true, room });
      return list(participants)
        .map((one) => ({ identity: text(one['identity']), name: text(one['name']), sid: text(one['sid']) }))
        .filter((one) => one.identity !== '');
    },
    async tell(room, topic, text) {
      await ask('SendData', { room, topic, kind: 'RELIABLE', data: Buffer.from(text).toString('base64') }, { roomAdmin: true, room });
    },
    async out(room, identity) {
      // The second from now: a pass made in this same second is taken back too.
      await ask('RemoveParticipant', { room, identity, revoke_token_ts: String(seconds() + 1) }, { roomAdmin: true, room });
    },
  };
}
