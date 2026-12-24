/**
 * THE FIRST SCREEN OF TALK: one sentence, one graph of everybody who talked in the last hour, and one conversation. A press on a
 * line or on an agent shows that conversation instead. What is older, and every single message, are one press away.
 *
 * It is live. What is new appears by itself, and what somebody reads stays: the conversation on screen grows, but another one
 * takes its place only when they choose it, and when the graph above it grows, the page moves along with it.
 */
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { parseTalkParty, type TalkPair, type TalkPairsQuery } from '@tm8/contract';
import { useNow } from '../../kit';
import { count, lasted } from '../words';
import { Drawn } from './Drawn';
import { Graph } from './Graph';
import { NAMES_MAX, graphOf, newestOf } from './nodes';
import { useConversations, useTalkRead, type Ask } from './reads';
import { useRoom } from './room';
import { Older, Recording, unread } from './states';
import { ending, isOf, whoIn, type Who } from './words';

/** "9 agents talked in the last hour. 1 waits for an answer." */
function sentence(pairs: readonly TalkPair[], agents: number, who: Who, now: number): string {
  const waits = newestOf(pairs).filter((p) => ending(p, who, null, now).tone === 'wait').length;
  return `${count(agents, 'agent')} talked in the last hour. ${waits === 0 ? 'Nobody waits' : waits === 1 ? '1 waits' : `${waits} wait`} for an answer.`;
}

/** Keeps what stands under a box in its place on the screen while the box changes its height. */
function useSteady(box: RefObject<HTMLElement | null>): void {
  const height = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const grown = el.offsetHeight - height.current; const page = el.closest('.ob-page');
    if (height.current > 0 && grown !== 0 && page && page.scrollTop > 0) page.scrollTop += grown;
    height.current = el.offsetHeight;
  });
}

type Hour = Ask<TalkPairsQuery>;
const HOUR: Hour = { since: 'hour', limit: 100 };
/** The one session whose agent and helpers all of these are, when there is only one. */
function onlySession(pairs: readonly TalkPair[]): string | null {
  const ids = new Set(pairs.flatMap((p) => [p.a, p.b]).map((s) => (s.kind === 'session' || s.kind === 'helper' ? parseTalkParty(s.key)!.id : s.key)));
  return ids.size === 1 ? [...ids][0]! : null;
}
const idOf = (pair: TalkPair): string => pair.messages[0]!.id;

export function Home() {
  const { reads, me, place: { a, b, group, session }, go } = useRoom();
  const now = useNow();
  const ask = useMemo<Hour>(() => ({ ...HOUR, ...(session ? { session } : {}), ...(group ? { group } : {}) }), [session, group]);
  const all = useConversations(reads, ask);
  const { data } = all.live;
  // Too many for their names, and all of one session: then the groups are those of its helpers.
  const crowd = data && !session && !group && data.agents > NAMES_MAX ? onlySession(all.items) : null;
  const within = useConversations(reads, useMemo<Hour>(() => (crowd ? { ...ask, session: crowd } : ask), [ask, crowd]));
  const { live: { data: shownData }, items } = crowd && within.live.data ? within : all;
  const who = useMemo(() => whoIn(shownData?.parties ?? []), [shownData]);
  const graph = useMemo(() => graphOf({ pairs: items, groups: shownData?.groups ?? [], who, me, now }), [items, shownData, who, me, now]);

  /*
   * WHICH CONVERSATION. The one the address names, or the newest one when the page opened. From then on it is this very
   * conversation, also when the two begin a new one or when an hour has gone by.
   */
  const named = a && b ? `${a} ${b}` : '';
  const isNamed = (p: TalkPair): boolean => !a || !b || isOf(p, a, b);
  const nowhere = data !== null && !items.some(isNamed);
  const old = useConversations(reads, useMemo<Hour>(() => (nowhere ? { since: null, limit: 40, ...(a ? { who: a } : {}) } : HOUR), [nowhere, a]));
  const [kept, keep] = useState<{ named: string; pair: TalkPair } | null>(null);
  const mine = kept?.named === named ? kept.pair : undefined;
  const found = [...items, ...(nowhere ? old.items : [])].find((p) => (mine ? idOf(p) === idOf(mine) : isNamed(p)));
  if (found && found !== mine) keep({ named, pair: found });
  const shown = found ?? mine;
  const whoShown = useMemo(() => whoIn([...(old.live.data?.parties ?? []), ...(shownData?.parties ?? [])]), [old.live.data, shownData]);

  const top = useRef<HTMLDivElement>(null);
  useSteady(top);
  const closed = useTalkRead(reads.map, useMemo(() => ({ since: 'hour' as const }), []), reads.onSaid).data?.parties.filter((p) => !p.open).length ?? 0;

  const nothing = unread(all.live);
  if (nothing || !data) return <>{nothing}</>;
  const nobody = items.length === 0;
  if (nobody && old.live.answered && !shown) {
    return (
      <>
        <h1 className="tk-says">No agent has written to another yet.</h1>
        <p className="tk-note">The first conversation stands here as soon as it begins.</p>
        <Recording recording={data.recording} />
      </>
    );
  }
  const name = group ? data.groups.find((g) => g.key === group)?.name : undefined;
  const words = !nobody ? sentence(items, data.agents, who, now)
    : `Nobody talked in the last hour.${shown ? ` This is the last conversation, ${lasted(now - Date.parse(shown.messages.at(-1)!.at))} ago.` : ''}`;
  return (
    <>
      <div ref={top} className="tk-top">
        {(group ?? session) && <button type="button" className="tk-up" onClick={() => go({})}>Everybody</button>}
        <h1 className="tk-says">{name ? `${name}: ${words}` : words}</h1>
        <Older live={all.live} at={data.readAt} />
        {!nobody && (
          <Graph
            graph={graph} lit={shown} onShow={(pair) => go({ view: 'line', a: pair.a.key, b: pair.b.key, ...(session ? { session } : {}), ...(group ? { group } : {}) }, { replace: true })}
            onGroup={(key) => go({ group: key, ...(crowd ? { session: crowd } : session ? { session } : {}) })}
          />
        )}
        {graph.more > 0 && <p className="tk-note">{count(graph.more, 'more agent')} talked. They stand under Earlier.</p>}
      </div>
      <div className="tk-talk">{shown && <Drawn key={idOf(shown)} pair={shown} who={whoShown} writable />}</div>
      <div className="tk-foot">
        {closed > 0 && <p className="tk-note">{closed === 1 ? '1 session talks' : `${closed} sessions talk`} where you may not read.</p>}
        <Recording recording={data.recording} />
        <nav className="tk-ways" aria-label="More of Talk">
          <button type="button" className="ob-door" onClick={() => go({ view: 'earlier' })}>Earlier</button>
          <button type="button" className="ob-door" onClick={() => go({ view: 'messages' })}>All messages</button>
        </nav>
      </div>
    </>
  );
}
