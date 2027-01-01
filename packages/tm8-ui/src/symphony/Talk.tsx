/**
 * THE CHAT BESIDE A THING THAT WAS MADE: with the very session or chat that made it, as on the page of a task. What the person
 * writes stands on the thing and goes to the one that is chosen, so it knows which thing is meant, and its answer comes back
 * here. Where several worked on it, the person chooses who hears. One that has ended is woken by what is sent.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { BoardSession, EntityId, MessageView } from '@tm8/contract';
import { doing } from '../agents-board/agents';
import { useWork, type WorkReads } from '../agents-board/reads';
import type { Seam } from '../data/seam';
import { Markdown } from '../kit';
import { useNow } from '../kit/time';
import type { EmbeddedChrome } from '../panels/EntityDetailPanel';
import { useLastWords } from '../transcript/last-words';
import { createCoalescedTrigger } from '../views/event-refresh';
import { HostedEntityColumn, type HostedColumnBundle } from '../views/hostedEntityColumn';
import { Long } from './parts';
import { Robot } from './Robot';
import { Ago, Reply, Said } from './said';
import { DID_WORDS, firstOf, type Worker } from './workers';

const ROOTS = 60;
const ANSWERS = 50;

/** What was said on it, with the answers, in the order it was said. */
export async function readTalk(seam: Seam, id: EntityId): Promise<MessageView[]> {
  const roots = (await seam.messages(id, { order: 'newest', limit: ROOTS })).items;
  const answers = await Promise.all(roots.filter((one) => one.replyCount > 0).map((one) => seam.messages(id, { rootMessageId: one.id, limit: ANSWERS }).then((p) => p.items, () => [])));
  const all = new Map([...roots, ...answers.flat()].filter((one) => !one.deletedAt).map((one) => [one.id, one]));
  return [...all.values()].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
}

function useTalk(seam: Seam, id: EntityId) {
  const [state, setState] = useState<{ said: readonly MessageView[] | null; failed: boolean }>({ said: null, failed: false });
  const run = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    let closed = false;
    const load = async () => {
      try { const said = await readTalk(seam, id); if (!closed) setState({ said, failed: false }); } catch { if (!closed) setState((now) => ({ ...now, failed: true })); }
    };
    run.current = load;
    void load();
    const trigger = createCoalescedTrigger({ quietMs: 300, maxWaitMs: 1_500, run: load });
    const stop = seam.onEvent((event) => { if ((event.type === 'message.created' || event.type === 'message.updated' || event.type === 'message.deleted') && event.anchorId === id) trigger.note(); });
    return () => { closed = true; stop(); trigger.dispose(); };
  }, [seam, id]);
  return { ...state, again: useCallback(() => run.current(), []) };
}

export interface TalkProps {
  about: { id: EntityId; noun: string };
  workers: readonly Worker[];
  sessions: readonly BoardSession[];
  host: HostedColumnBundle;
  reads: WorkReads;
  onBringBack(sessionId: string): Promise<unknown>;
  onOpen(id: EntityId, kind?: string): void;
}

export function Talk({ about, workers, sessions, host, reads, onBringBack, onOpen }: TalkProps) {
  const [chosen, setChosen] = useState<EntityId | null>(null);
  const to = workers.find((one) => one.id === chosen) ?? firstOf(workers);
  if (!to) return null;
  const line = (one: Worker) => `${one.name}, ${[DID_WORDS[one.did], one.live ? null : 'ended'].filter(Boolean).join(', ')}`;
  return (
    <section className="dk-talk" aria-label={`Chat about this ${about.noun}`} data-testid="symphony-talk">
      <header className="dk-talk__head">
        {to.teammateId ? <Robot id={to.teammateId} name={to.name} size={22} model={to.model} /> : null}
        {workers.length > 1 ? (
          <select aria-label="Who you write to" value={to.id} onChange={(event) => setChosen(event.target.value as EntityId)} data-testid="symphony-talk-to">
            {workers.map((one) => <option key={one.id} value={one.id}>{line(one)}</option>)}
          </select>
        ) : <><strong>{to.name}</strong><span className="dk-quiet">{[DID_WORDS[to.did], to.live ? null : 'ended'].filter(Boolean).join(', ')}</span></>}
        <span className="dk-gap" />
        <button type="button" className="dk-link" onClick={() => onOpen(to.id, to.kind === 'chat' ? 'chat' : 'work_session')}>{to.kind === 'chat' ? 'Chat' : 'Session'}</button>
      </header>
      {to.kind === 'chat' ? <TheChat key={to.id} id={to.id} host={host} onOpen={onOpen} />
        : <WithSession key={to.id} to={to} about={about} board={sessions.find((one) => one.id === to.id) ?? null} host={host} reads={reads} onBringBack={onBringBack} onOpen={onOpen} />}
    </section>
  );
}

const BARE: EmbeddedChrome = { titleSlot: null, verbsSlot: null, kindSlot: null, statsSlot: null, commonVerbsSlot: null, menuSlot: null, dangerSlot: null, omitFooter: true, onPhone: true };
/** A chat is a chat already: it stands here as it does on its own page. */
function TheChat({ id, host, onOpen }: { id: EntityId; host: HostedColumnBundle; onOpen: TalkProps['onOpen'] }) {
  return <div className="dk-talk__chat"><HostedEntityColumn {...host} entityId={id} omitConnectors embeddedChrome={BARE} onOpenEntity={(one) => onOpen(one)} onClose={() => undefined} /></div>;
}

function WithSession({ to, about, board, host, reads, onBringBack, onOpen }: Omit<TalkProps, 'workers' | 'sessions'> & { to: Worker; board: BoardSession | null }) {
  const { data } = host;
  const { said, failed, again } = useTalk(data.seam, about.id);
  const now = useNow();
  const does = useWork(reads.doing, null, reads.onStep).data;
  const { words, known } = useLastWords(data.seam, to.id, to.live);
  /* What it said in its own window counts from when the person last wrote: an answer that is there already is not said twice. */
  const last = said?.[said.length - 1];
  const newer = words && said && (!last || (words.at !== null && words.at > last.createdAt)) ? words : null;

  const scroller = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useLayoutEffect(() => { const box = scroller.current; if (box && atEnd.current) box.scrollTop = box.scrollHeight; }, [said, newer]);

  const send = async (body: string) => {
    if (!to.live) await onBringBack(to.id);
    await data.postMessage({ clientMutationId: crypto.randomUUID(), anchorIds: [about.id, to.id], conversationAnchorId: about.id, body });
    atEnd.current = true;
    await again();
  };
  const state = useMemo(() => (to.live && board ? doing(board, now, does?.get(board.id)) : null), [to.live, board, now, does]);
  return (
    <>
      <div className="dk-talk__scroll" ref={scroller} onScroll={(event) => { const b = event.currentTarget; atEnd.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }}>
        {said === null ? <p className="dk-note" role="status">{failed ? <>tm8 could not read what was said here. <button type="button" className="dk-link" onClick={() => void again()}>Try again</button></> : 'Reading what was said here.'}</p> : null}
        {said && said.length === 0 && known && !newer ? <p className="dk-note">Nothing was said about this yet.</p> : null}
        <ol className="dk-moments">
          {said?.map((one) => <Said key={one.id} flat message={one} mine={one.createdBy.id === host.viewerMemberId} now={now} runsOn={one.createdBy.id === to.teammateId ? to.model : null} onOpen={onOpen} />)}
        </ol>
        {newer ? (
          <section className="dk-last" aria-label="Last words of the session">
            <p className="dk-quiet">{to.live ? 'Last said in the session' : 'The last words of the session'}{newer.at ? <>, <Ago at={newer.at} now={now} /></> : null}</p>
            <Long text={newer.text}><Markdown source={newer.text} onOpenEntity={(id) => onOpen(id as EntityId)} /></Long>
          </section>
        ) : null}
        {state ? <p className="dk-quiet" role="status">{state}</p> : null}
      </div>
      <Reply key={about.id} draft={`${about.id} talk`} placeholder={`Write to ${to.name}`} note={to.live ? null : 'This session has ended. What you send wakes it up.'} onSend={send} />
    </>
  );
}
