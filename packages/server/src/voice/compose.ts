/** VOICE, PUT TOGETHER: the voice server, the live list, and the talk, with what each needs of the database. */
import { randomUUID } from 'node:crypto';
import { getOperation, type EntityId, type MessageBatchResult, type PostMessageInput, type SpaceId, VOICE_TALK_TOPIC, type VoiceRoomsFrame, type VoiceTalkSettings } from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { VOICE_ROOM_SQL, type VoiceChannelRow } from '../facade/services/voice.js';
import type { LiveKitConfig } from '../http/config.js';
import type { RequestIdentity } from '../http/types.js';
import { createVoiceTalkRoute, type VoiceTalkRoute } from '../http/voice-talk.js';
import { createVoiceWebhookRoute, type VoiceWebhookRoute } from '../http/voice-webhook.js';
import { jevJudge, type Decides, type Judge } from './judge.js';
import { createLiveKitRooms } from './livekit-rooms.js';
import { VoiceRoster } from './roster.js';
import { VoiceTalk, type Speaker } from './talk.js';

export interface VoiceDeps {
  readonly livekit: LiveKitConfig;
  readonly db: Db;
  /** For what nobody asks for: a webhook has no person behind it. */
  readonly nodeClaims: () => Promise<DbClaims>;
  readonly claimsOf: (identity: RequestIdentity) => Promise<DbClaims>;
  readonly registry: HandlerRegistry;
  /** The key for the decision model, as Ask Jev takes it. */
  readonly judgeKey: (claims: DbClaims, spaceId: SpaceId) => Promise<string | null>;
  readonly decidesWith: (key: string) => Decides;
  readonly publish: (frame: VoiceRoomsFrame) => void;
  readonly log: (message: string) => void;
}

export interface Voice { readonly roster: VoiceRoster; readonly talk: VoiceTalk; readonly webhook: VoiceWebhookRoute; readonly talkRoute: VoiceTalkRoute }

export function createVoice(d: VoiceDeps): Voice {
  const livekit = createLiveKitRooms(d.livekit);
  const node = async <R extends object>(sql: string, params: readonly unknown[]): Promise<R[]> => d.db.query<R>(await d.nodeClaims(), sql, params);
  const judges = new Map<string, Judge>();

  const roster: VoiceRoster = new VoiceRoster({
    livekit,
    factsOf: async (voiceChannelId, memberIds) => {
      const [room] = await node<{ space_id: string; members: string[] }>(
        `select v.space_id, array(
             select m.entity_id::text from public.members m
              where m.space_id = v.space_id and m.status = 'active' and m.entity_id::text = any($2::text[])
           ) as members
           from public.voice_channels v join public.entities e on e.id = v.entity_id and e.deleted_at is null
          where v.entity_id::text = $1`,
        [voiceChannelId, memberIds],
      );
      return room ? { spaceId: room.space_id, members: new Set(room.members) } : null;
    },
    publish: d.publish,
    onRoom: (id) => talk.changed(id),
    log: d.log,
  });

  const talk = new VoiceTalk({
    present: (roomId) => roster.who(roomId),
    nudge: (roomId) => { void livekit.tell(roomId, VOICE_TALK_TOPIC, '').catch(() => undefined); },
    judgeFor: async (by, spaceId) => {
      const key = await d.judgeKey(await d.claimsOf(by.identity), spaceId);
      if (!key) return null;
      const judge = judges.get(key) ?? jevJudge(d.decidesWith(key));
      if (judges.size > 32) judges.clear();
      judges.set(key, judge);
      return judge;
    },
    known: async (spaceId) => {
      const [tasks, people] = await Promise.all([
        node<{ id: EntityId; title: string }>(
          `select e.id, t.title from public.tasks t join public.entities e on e.id = t.entity_id
            where e.space_id = $1 and e.deleted_at is null and e.status_category in ('to_do', 'in_progress') order by e.activity_at desc limit 60`, [spaceId]),
        node<{ id: EntityId; name: string; agent: boolean }>(
          `select m.entity_id as id, coalesce(m.display_name, u.display_name) as name, false as agent
             from public.members m left join public.user_profiles u on u.identity_id = m.identity_id where m.space_id = $1 and m.status = 'active'
           union all
           select e.id, t.name, true from public.team_members t join public.entities e on e.id = t.entity_id where e.space_id = $1 and e.deleted_at is null limit 60`, [spaceId]),
      ]);
      return { tasks, people: people.filter((one) => one.name) };
    },
    session: async (spaceId, sessionId) => (await node<{ title: string; status: string }>(
      `select w.title, w.status from public.work_sessions w join public.entities e on e.id = w.entity_id where w.entity_id = $1 and e.space_id = $2 and e.deleted_at is null`, [sessionId, spaceId]))[0] ?? null,
    post: (by, sessionId, body) => post(d.registry, by, sessionId, body),
    replies: async (ids) => (ids.length === 0 ? [] : (await node<{ id: string; text: string; at: Date | string }>(
      `select m.entity_id as id, m.body as text, m.created_at as at from public.messages m
        join public.entities a on a.id = m.author_id and a.kind = 'team_member'
       where m.root_message_id = any($1::uuid[]) and m.redacted_at is null order by m.created_at`, [ids])).map((one) => ({ ...one, at: new Date(one.at).toISOString() }))),
    load: async (roomId) => (await node<{ settings: VoiceTalkSettings }>('select settings from public.voice_talk_settings where voice_channel_id = $1', [roomId]))[0]?.settings ?? null,
    save: async (roomId, settings) => {
      await node('insert into public.voice_talk_settings (voice_channel_id, settings) values ($1, $2::jsonb) on conflict (voice_channel_id) do update set settings = excluded.settings, updated_at = now()', [roomId, JSON.stringify(settings)]);
    },
    log: d.log,
  });

  return {
    roster, talk,
    webhook: createVoiceWebhookRoute({ livekit: d.livekit, roster, log: d.log }),
    talkRoute: createVoiceTalkRoute({
      talk,
      whoIsAt: async (identity, roomId) => d.db.tx(await d.claimsOf(identity), async (q) => {
        // Without this the deployment's own role would pass every policy (facade/services/voice.ts).
        await q.query('set local role tm8_app');
        const [row] = await q.query<VoiceChannelRow>(VOICE_ROOM_SQL, [roomId]);
        return row?.member_id ? { spaceId: row.space_id as SpaceId, title: row.name, memberId: row.member_id, name: row.display_name ?? 'Someone' } : null;
      }),
    }),
  };
}

/** Through the one door every message goes in by, as the person who spoke: what they may not do, this may not. */
async function post(registry: HandlerRegistry, by: Speaker, sessionId: EntityId, body: string): Promise<string> {
  const requestId = `voice-${randomUUID()}`;
  const input: PostMessageInput = { clientMutationId: requestId, anchorIds: [sessionId], body };
  const op = getOperation('messages.post');
  const result = await registry.get('messages.post')!({
    op, opName: 'messages.post', params: {}, query: new URLSearchParams(), body: input, requestId, identity: by.identity, headers: {}, method: 'POST', path: op.path,
  });
  const batch = ('kind' in (result as object) ? (result as { data: unknown }).data : result) as MessageBatchResult;
  return batch.messages[0]!.id;
}
