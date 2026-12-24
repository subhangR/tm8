/**
 * The two Spaces of telemetry-world.ts, for the suites of Talk: agents that write to each other there, and somebody whose
 * session runs on a login of their own.
 */
import { randomUUID } from 'node:crypto';

import type { DbClaims } from '../../src/db/types.js';
import type { Person, SpaceName, TelemetryWorld } from './telemetry-world.js';

export const TALK_WORKER: DbClaims = { backgroundJob: 'talk', requestId: 'talk' };
export const helper = (n: number): string => `a${n.toString(16).padStart(16, '0')}`;

export interface SaidRow {
  key: string; kind: string; from_helper: string; to_helper: string | null; sent_to: string | null; summary: string | null; body: string;
  chars: number; hidden: number; arrived: boolean | null; asks: boolean; claims: boolean; purpose: string | null; at: Date;
}

/** Whoever asks, as the server knows them. `agent`: a teammate's session, which carries its owner's identity. */
export const agentOf = (world: TelemetryWorld, who: Person, space: SpaceName = 'A', over: Partial<DbClaims> = {}): DbClaims =>
  world.claims(who, space, { authKind: 'agent', ...over });

/** The session runs on a private login of this person. Nobody else may read what it says (257). */
export async function onPrivateLogin(world: TelemetryWorld, sessionId: string, who: Person, space: SpaceName = 'A'): Promise<void> {
  await world.raw(async (c) => {
    const credential = randomUUID();
    await c.query(
      `insert into public.space_credentials(id, space_id, provider, shape, label, status, visibility, owner_account_id)
       select $1, $2, 'anthropic', 'login', $4, 'active', 'private', a.id from public.accounts a where a.identity_id = $3`,
      [credential, world.spaces[space], world.identity(who), `a login of my own ${credential}`]);
    await c.query(
      `insert into public.session_space_credentials(work_session_id, provider, space_credential_id, space_id) values ($1, 'anthropic', $2, $3)`,
      [sessionId, credential, world.spaces[space]]);
  });
}

/** What one read of a record hands over. Everything that is left out is empty. */
export const read = (what: Record<string, unknown[]>): string =>
  JSON.stringify({ who: [], models: [], said: [], answers: [], receipts: [], ...what });
export const said = (key: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  key, at: '2026-12-22T10:00:00.000Z', kind: 'message', from: '', to: helper(1), sentTo: null, summary: null, body: `The words of ${key}.`, chars: 20, hidden: 0, ...over,
});
export const who = (id: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  helper: id, name: null, effort: null, finished: null, place: 100, lastSignAt: null, inStep: null, step: null, stepAt: null, ...over,
});

export const record = (world: TelemetryWorld, sessionId: string, what: Record<string, unknown[]>, state = 'reading', native: string | null = null) =>
  world.db.rpc<{ said?: number; arrived?: number; left?: unknown[]; off?: true; gone?: true }>(TALK_WORKER, 'record_session_talk', [sessionId, native, state, read(what)]);
export const talkOf = (world: TelemetryWorld, sessionId: string): Promise<SaidRow[]> =>
  world.scratch.query<SaidRow & { [column: string]: unknown }>('select * from public.session_talk where session_id = $1 order by at, id', [sessionId]);
export const talkEvents = (world: TelemetryWorld, sessionId: string) =>
  world.scratch.query<{ payload: Record<string, unknown>; subject_ids: string[]; recipient_member_id: string | null }>(
    `select payload, subject_ids, recipient_member_id from public.workspace_events where event_type = 'session.talk_changed' and payload->>'sessionId' = $1 order by seq`, [sessionId]);
