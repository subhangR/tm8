/**
 * THE PORT OF TALK: the reads behind the page (contract `talk.ts`), word that there is something new, and the two things a
 * person can do here: write to an agent, and switch the recording. Every call the page makes is in this file.
 */
import type {
  DurableWorkspaceEvent, MessageBatchResult, OperationName, PostMessageInput, TalkList, TalkListQuery, TalkMap, TalkMapQuery, TalkPairs, TalkPairsQuery, TalkRecording,
  TalkThread, TalkThreadQuery,
} from '@tm8/contract';
import type { HttpClient } from '../../data/real/http';

/** What became of words to an agent. `on_its_way`: tm8 hands them to it. `kept`: tm8 has them and the agent did not get them, with tm8's own sentence why. */
export type Written = { state: 'on_its_way' } | { state: 'kept'; why: string | null };

export interface TalkPort {
  pairs(spaceId: string, query: TalkPairsQuery): Promise<TalkPairs>;
  map(spaceId: string, query: TalkMapQuery): Promise<TalkMap>;
  list(spaceId: string, query: TalkListQuery): Promise<TalkList>;
  thread(spaceId: string, query: TalkThreadQuery): Promise<TalkThread>;
  record(spaceId: string, on: boolean): Promise<TalkRecording>;
  /** To the agent of a session. tm8 cannot write to a helper: that goes to its agent, and says for whom it is. Absent: nobody can be written to from here. */
  write?(sessionId: string, text: string): Promise<Written>;
  /** Calls back when agents have said something. The answer stops it. */
  onSaid(said: () => void): () => void;
}

export interface TalkWires {
  http: Pick<HttpClient, 'call'>;
  onEvent(cb: (event: DurableWorkspaceEvent) => void): () => void;
  post(input: PostMessageInput): Promise<MessageBatchResult>;
}

let written = 0;

export function createTalkPort({ http, onEvent, post }: TalkWires): TalkPort {
  const get = <T>(op: OperationName, spaceId: string, query: object): Promise<T> => http.call<T>(op, { params: { spaceId }, query: { ...query } });
  return {
    pairs: (spaceId, query) => get('talk.pairs', spaceId, query),
    map: (spaceId, query) => get('talk.map', spaceId, query),
    list: (spaceId, query) => get('talk.list', spaceId, query),
    thread: (spaceId, query) => get('talk.thread', spaceId, query),
    record: (spaceId, on) => http.call('talk.recording.set', { params: { spaceId }, body: { on } }),
    async write(sessionId, text) {
      written += 1;
      const { delivery } = await post({ clientMutationId: `talk:${sessionId}:${Date.now()}:${written}`, anchorIds: [sessionId], body: text });
      const its = delivery?.find((d) => d.targetWorkSessionId === sessionId);
      return its?.status === 'accepted' ? { state: 'on_its_way' } : { state: 'kept', why: its?.detail ?? null };
    },
    // Inside a session it is `session.talk_changed`. What sessions and chats write to each other are tm8's own messages.
    onSaid: (said) => onEvent((event) => { if (event.type === 'session.talk_changed' || event.type === 'message.created') said(); }),
  };
}
