/**
 * THE TALK OF A VOICE ROOM: `GET` and `POST /v2/voice/talk/<room>`.
 *
 * Not a catalog operation, and on purpose: it is for the page of a person who is in the room. An agent has no microphone,
 * and what it says comes as a message. What is posted here is spoken words, so it goes past the audit of the catalog's
 * bodies and is never logged.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CollabError, isHumanAuthKind, VoiceTalkInputSchema, type EntityId, type SpaceId } from '@tm8/contract';

import type { RequestIdentity } from './types.js';
import type { Speaker, VoiceTalk } from '../voice/talk.js';

const PATH = /^\/v2\/voice\/talk\/([0-9a-f]{8}-[0-9a-f-]{27})$/;

export interface VoiceTalkRoute {
  matches(pathname: string): boolean;
  handleHttp(req: IncomingMessage, res: ServerResponse, context: { requestId: string; identity: RequestIdentity; pathname: string }): Promise<void>;
}

/** The room, and this person as a member of its Space. Null for a room they cannot see. */
export type WhoIsAt = (identity: RequestIdentity, roomId: EntityId) => Promise<{ spaceId: SpaceId; title: string; memberId: EntityId; name: string } | null>;

export function createVoiceTalkRoute(d: { talk: VoiceTalk; whoIsAt: WhoIsAt }): VoiceTalkRoute {
  return {
    matches: (pathname) => PATH.test(pathname),
    async handleHttp(req, res, { requestId, identity, pathname }) {
      if (identity.kind === 'anonymous') throw new CollabError('unauthenticated', 'Sign in to tm8.');
      if ((identity.kind === 'bearer' && !isHumanAuthKind(identity.authKind)) || identity.viaLinkId) throw new CollabError('forbidden', 'a voice room is for people');
      const id = PATH.exec(pathname)![1] as EntityId;
      const at = await d.whoIsAt(identity, id);
      if (!at || (identity.sessionSpaceId && identity.sessionSpaceId !== at.spaceId)) throw new CollabError('not_found', 'no such voice room');
      const room = { id, title: at.title, spaceId: at.spaceId };
      const by: Speaker = { memberId: at.memberId, name: at.name, identity };
      const answer = (data: unknown): void => {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-tm8-request-id': requestId });
        res.end(JSON.stringify({ data, requestId }));
      };
      if (req.method === 'GET') return answer(await d.talk.state(room, by));
      if (req.method !== 'POST') throw new CollabError('not_found', `no operation bound to ${req.method ?? 'GET'} ${pathname}`);
      if (identity.apiScope === 'read') throw new CollabError('forbidden', 'this sign-in may only read');
      const parsed = VoiceTalkInputSchema.safeParse(await readJson(req));
      if (!parsed.success) throw new CollabError('invalid_input', parsed.error.issues[0]?.message ?? 'not understood');
      const input = parsed.data;
      switch (input.do) {
        case 'listen': return answer(await d.talk.listen(room, by, input.on));
        case 'say': return answer(await d.talk.say(room, by, { text: input.text, level: input.level, typed: input.typed === true }));
        case 'catch': return answer(await d.talk.catchThat(room, by));
        case 'set': return answer(await d.talk.set(room, by, input.settings));
        case 'wrong': return answer(await d.talk.mark(room, by, input.id, input.wrong));
        case 'card': return answer(await d.talk.endCard(room, by, input.id, input.end, input.entityId ?? null));
      }
    },
  };
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += (part as Buffer).length;
    if (size > 32_768) throw new CollabError('invalid_input', 'too long');
    parts.push(part as Buffer);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new CollabError('invalid_input', 'request body is not JSON'); }
}
