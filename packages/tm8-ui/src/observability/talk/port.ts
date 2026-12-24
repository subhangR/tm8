/**
 * THE PORT OF TALK: the reads behind the page (contract `talk.ts`), word that there is something new, and the switch of the
 * recording. Every call the page makes is in this file.
 */
import type {
  DurableWorkspaceEvent, OperationName, TalkList, TalkListQuery, TalkMap, TalkMapQuery, TalkPairs, TalkPairsQuery, TalkRecording, TalkThread, TalkThreadQuery,
} from '@tm8/contract';
import type { HttpClient } from '../../data/real/http';

export interface TalkPort {
  pairs(spaceId: string, query: TalkPairsQuery): Promise<TalkPairs>;
  map(spaceId: string, query: TalkMapQuery): Promise<TalkMap>;
  list(spaceId: string, query: TalkListQuery): Promise<TalkList>;
  thread(spaceId: string, query: TalkThreadQuery): Promise<TalkThread>;
  record(spaceId: string, on: boolean): Promise<TalkRecording>;
  /** Calls back when agents have said something. The answer stops it. */
  onSaid(said: () => void): () => void;
}

export function createTalkPort(http: Pick<HttpClient, 'call'>, onEvent: (cb: (event: DurableWorkspaceEvent) => void) => () => void): TalkPort {
  const get = <T>(op: OperationName, spaceId: string, query: object): Promise<T> => http.call<T>(op, { params: { spaceId }, query: { ...query } });
  return {
    pairs: (spaceId, query) => get('talk.pairs', spaceId, query),
    map: (spaceId, query) => get('talk.map', spaceId, query),
    list: (spaceId, query) => get('talk.list', spaceId, query),
    thread: (spaceId, query) => get('talk.thread', spaceId, query),
    record: (spaceId, on) => http.call('talk.recording.set', { params: { spaceId }, body: { on } }),
    // Inside a session it is `session.talk_changed`. What sessions and chats write to each other are tm8's own messages.
    onSaid: (said) => onEvent((event) => { if (event.type === 'session.talk_changed' || event.type === 'message.created') said(); }),
  };
}
