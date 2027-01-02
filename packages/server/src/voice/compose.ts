/** VOICE, PUT TOGETHER: the voice server, the live list, and the talk, with what each needs of the database. */
import { randomUUID } from 'node:crypto';
import { getOperation, type EntityId, type ExecutionResumeInput, type ExecutionSpawnInput, type ExecutionSpawnResult, type OperationName, type MessageBatchResult, type PostMessageInput, type SpaceId, VOICE_TALK_TOPIC, type VoiceDecider, type VoiceRoomsFrame, type VoiceTalkSettings } from '@tm8/contract';

import type { Db, DbClaims } from '../db/types.js';
import type { HandlerRegistry } from '../facade/registry.js';
import { VOICE_ROOM_SQL, type VoiceChannelRow } from '../facade/services/voice.js';
import type { LiveKitConfig } from '../http/config.js';
import type { RequestIdentity } from '../http/types.js';
import { createVoiceTalkRoute, type VoiceTalkRoute } from '../http/voice-talk.js';
import { createVoiceWebhookRoute, type VoiceWebhookRoute } from '../http/voice-webhook.js';
import { judgeWith, type Decides, type Judge } from './judge.js';
import { createLiveKitRooms } from './livekit-rooms.js';
import { VoiceRoster } from './roster.js';
import { VoiceTalk, type Speaker } from './talk.js';

export interface VoiceDeps {
  readonly livekit: LiveKitConfig;
  readonly db: Db;
  readonly claimsOf: (identity: RequestIdentity) => Promise<DbClaims>;
  readonly registry: HandlerRegistry;
  /** The key for a decision model: Jev's as Ask Jev takes it, Gemini's from the Space. */
  readonly judgeKey: (claims: DbClaims, spaceId: SpaceId, of: VoiceDecider) => Promise<string | null>;
  readonly decidesWith: Readonly<Record<VoiceDecider, (key: string) => Decides>>;
  readonly publish: (frame: VoiceRoomsFrame) => void;
  readonly log: (message: string) => void;
}

export interface Voice { readonly roster: VoiceRoster; readonly talk: VoiceTalk; readonly webhook: VoiceWebhookRoute; readonly talkRoute: VoiceTalkRoute }

export function createVoice(d: VoiceDeps): Voice {
  const livekit = createLiveKitRooms(d.livekit);
  /** For what nobody asks for: a webhook has no person behind it (516). */
  const worker: DbClaims = { backgroundJob: 'voice.rooms' };
  const as = async <R extends object>(by: Speaker, sql: string, params: readonly unknown[]): Promise<R[]> => d.db.query<R>(await d.claimsOf(by.identity), sql, params);
  const judges = new Map<string, Judge>();

  const roster: VoiceRoster = new VoiceRoster({
    livekit,
    factsOf: async (voiceChannelId, memberIds) => {
      const room = await d.db.rpc<{ spaceId: SpaceId; members: string[] } | null>(worker, 'internal.voice_room_facts', [voiceChannelId, memberIds]);
      return room ? { spaceId: room.spaceId, members: new Set(room.members) } : null;
    },
    publish: d.publish,
    onRoom: (id) => talk.changed(id),
    log: d.log,
  });

  const talk = new VoiceTalk({
    present: (roomId) => roster.who(roomId),
    nudge: (roomId) => { void livekit.tell(roomId, VOICE_TALK_TOPIC, '').catch(() => undefined); },
    judgeFor: async (by, spaceId, wanted) => {
      const claims = await d.claimsOf(by.identity);
      for (const of of wanted ? [wanted] : (['jev', 'gemini'] as const)) {
        const key = await d.judgeKey(claims, spaceId, of);
        if (!key) continue;
        const judge = judges.get(`${of} ${key}`) ?? judgeWith(d.decidesWith[of](key));
        if (judges.size > 32) judges.clear();
        judges.set(`${of} ${key}`, judge);
        return { of, judge };
      }
      return null;
    },
    known: async (by, spaceId) => {
      const [tasks, people] = await Promise.all([
        as<{ id: EntityId; title: string }>(by,
          `select e.id, t.title from public.tasks t join public.entities e on e.id = t.entity_id
            where e.space_id = $1 and e.deleted_at is null and e.status_category in ('to_do', 'in_progress') order by e.activity_at desc limit 60`, [spaceId]),
        as<{ id: EntityId; name: string; agent: boolean }>(by,
          `select m.entity_id as id, coalesce(m.display_name, u.display_name) as name, false as agent
             from public.members m left join public.user_profiles u on u.identity_id = m.identity_id where m.space_id = $1 and m.status = 'active'
           union all
           select e.id, t.name, true from public.team_members t join public.entities e on e.id = t.entity_id where e.space_id = $1 and e.deleted_at is null limit 60`, [spaceId]),
      ]);
      return { tasks, people: people.filter((one) => one.name) };
    },
    session: async (by, spaceId, sessionId) => (await as<{ title: string; status: string }>(by,
      `select w.title, w.status from public.work_sessions w join public.entities e on e.id = w.entity_id where w.entity_id = $1 and e.space_id = $2 and e.deleted_at is null`, [sessionId, spaceId]))[0] ?? null,
    wake: async (by, spaceId, sessionId, title) => {
      const clientMutationId = `voice-${randomUUID()}`;
      try {
        await command(d.registry, by, 'execution.resume', { clientMutationId } satisfies ExecutionResumeInput, { id: sessionId });
        return { sessionId, anew: false };
      } catch (cause) { d.log(`[voice] session ${sessionId} could not be continued: ${cause instanceof Error ? cause.message : String(cause)}`); }
      const [was] = await as<{ teammate: EntityId; task: EntityId | null; model: string | null; tool: string | null }>(by,
        `select who.src_id as teammate, w.model, w.agent_tool as tool,
                (select on_it.dst_id from public.edges on_it join public.tasks t on t.entity_id = on_it.dst_id where on_it.src_id = w.entity_id and on_it.type = 'working_on' limit 1) as task
           from public.work_sessions w
           join public.edges who on who.dst_id = w.entity_id and who.type = 'participates_in'
           join public.team_members m on m.entity_id = who.src_id where w.entity_id = $1 limit 1`, [sessionId]);
      if (!was) throw new Error('its teammate is not known');
      const made = await command<ExecutionSpawnResult>(d.registry, by, 'execution.spawn', {
        clientMutationId: `${clientMutationId}-new`, spaceId, teamMemberId: was.teammate, title, reasoningEffort: 'low',
        ...(was.task ? { taskIds: [was.task] } : { newTask: { title } }), ...(was.model ? { model: was.model } : {}), ...(was.tool ? { agentTool: was.tool } : {}),
        promptExtra: `You are the session behind the ${title.toLowerCase()}. People talk there, and what they say reaches you as messages, each with how to answer. Do nothing before the first one. This task stays open for as long as the room is used, so do not complete it.`,
      } satisfies ExecutionSpawnInput);
      const id = made.patches.find((one) => one.kind === 'work_session')?.id;
      if (!id) throw new Error('a new session started without an id');
      return { sessionId: id, anew: true };
    },
    post: (by, sessionId, body) => post(d.registry, by, sessionId, body),
    replies: async (by, ids) => (ids.length === 0 ? [] : (await as<{ id: string; text: string; at: Date | string }>(by,
      `select m.entity_id as id, m.body as text, m.created_at as at from public.messages m
        join public.entities a on a.id = m.author_id and a.kind = 'team_member'
       where m.root_message_id = any($1::uuid[]) and m.redacted_at is null order by m.created_at`, [ids])).map((one) => ({ ...one, at: new Date(one.at).toISOString() }))),
    load: (roomId) => d.db.rpc<VoiceTalkSettings | null>(worker, 'internal.voice_talk_settings_read', [roomId]),
    save: (roomId, settings) => d.db.rpc<void>(worker, 'internal.voice_talk_settings_write', [roomId, JSON.stringify(settings)]),
    log: d.log,
  });

  return {
    roster, talk,
    webhook: createVoiceWebhookRoute({ livekit: d.livekit, roster, log: d.log }),
    talkRoute: createVoiceTalkRoute({
      talk,
      whoIsAt: async (identity, roomId) => d.db.tx(await d.claimsOf(identity), async (q) => {
        await q.query('set local role tm8_app');
        const [row] = await q.query<VoiceChannelRow>(VOICE_ROOM_SQL, [roomId]);
        return row?.member_id ? { spaceId: row.space_id as SpaceId, title: row.name, memberId: row.member_id, name: row.display_name ?? 'Someone' } : null;
      }),
    }),
  };
}

/** Through the one door of each command, as the person who spoke: what they may not do, this may not. */
async function command<R>(registry: HandlerRegistry, by: Speaker, opName: OperationName, body: unknown, params: Record<string, string> = {}): Promise<R> {
  const op = getOperation(opName);
  const result = await registry.get(opName)!({
    op, opName, params, query: new URLSearchParams(), body, requestId: `voice-${randomUUID()}`, identity: by.identity, headers: {}, method: 'POST', path: op.path,
  });
  return ('kind' in (result as object) ? (result as { data: unknown }).data : result) as R;
}

async function post(registry: HandlerRegistry, by: Speaker, sessionId: EntityId, body: string): Promise<string> {
  const batch = await command<MessageBatchResult>(registry, by, 'messages.post', { clientMutationId: `voice-${randomUUID()}`, anchorIds: [sessionId], body } satisfies PostMessageInput);
  return batch.messages[0]!.id;
}
