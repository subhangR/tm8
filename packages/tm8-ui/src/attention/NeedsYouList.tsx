/**
 * WHAT WAITS, AS A LIST THAT IS WORKED OFF WHERE IT STANDS: one line for each item, and the open one unfolds under its line
 * with the real way to answer it. The page Needs you and the first list of the agents are both this.
 *
 * The open one lies on the page's one plate (`kit-plate`), large: the question as it was asked, or the job and how it stands.
 * So the thing to do now is the one filled thing on the screen, and a list with nothing open has none.
 *
 * The button at the end of a line says what a press does. What is complete in one press, telling an agent to go on or
 * starting one again, is done right there. Everything else opens the item.
 */
import { useId, useState } from 'react';
import type { AttentionRequest, EntityId } from '@tm8/contract';
import { AgentNeeds, became, eachOf, useAct } from '../agents-board/AgentNeeds';
import { AgentLine, Face, Who } from '../agents-board/row';
import { getKind, plainSentence } from '../domain';
import { typeWords } from '../domain/words';
import { Button, StateMark } from '../kit';
import { instant } from '../observability/words';
import { NO_NAME, levelOf, screenOf } from './attention-selectors';
import { useAttention } from './attention-store';
import type { NeedsYouItem } from './needs-you-items';
import { useNeedsYou } from './needs-you-store';
import { LEVEL, type NeedsYouDoors } from './RequestCard';
import { RequestCards } from './RequestCards';
import { questionOf } from './use-answer';
import './needs-you.css';

export interface NeedsYouListProps {
  /** The name of the list, for whoever hears it. */
  label: string;
  items: readonly NeedsYouItem[];
  /** The open one, by its id. */
  open: string | null;
  onOpen(id: EntityId | null): void;
  doors: NeedsYouDoors;
  /** What was being written on the open item when its request was settled elsewhere. It stays until the person puts it away. */
  unsent?: readonly AttentionRequest[];
  /** `last`: nothing on the item waits for this person any more. */
  onAnswered?(item: EntityId, last: boolean): void;
}

export function NeedsYouList({ label, items, open, onOpen, doors, unsent = [], onAnswered }: NeedsYouListProps) {
  /* A press on an agent takes its item away. What became of it is said here until the next press. An answer has its Undo, which says so itself. */
  const [said, setSaid] = useState('');
  return (
    <>
      <p className="ny-said" role="status">{said}</p>
      <ul className="ny-items ag-list" aria-label={label}>
        {items.map((item, i) => (
          <Item key={item.id} item={item} open={item.id === open} above={items.slice(0, i).map(({ id }) => id).join()} doors={doors} unsent={item.id === open ? unsent : []} onDone={setSaid}
            onToggle={() => { setSaid(''); onOpen(item.id === open ? null : item.id); }} onAnswered={(last) => onAnswered?.(item.id, last)} />
        ))}
      </ul>
    </>
  );
}

function Item({ item, open, above, doors, unsent, onDone, onToggle, onAnswered }: {
  item: NeedsYouItem; open: boolean; above: string; doors: NeedsYouDoors; unsent: readonly AttentionRequest[]; onDone(said: string): void; onToggle(): void; onAnswered(last: boolean): void;
}) {
  const { now, acts } = useNeedsYou();
  const { busy, problem, run } = useAct(onDone);
  const body = useId();
  const at = now || Date.now();
  const atOnce = acts && (item.kind === 'go-on' ? eachOf(item.agents, acts.goOn) : item.kind === 'broken' && item.agents[0]?.word.press === 'again' && item.agents.length === 1 ? () => acts.again(item.agents[0]!.id) : null);
  const told = became(item.agents, item.kind === 'go-on' ? 'was told to go on' : 'was started again');
  return (
    <li className="ny-item" data-open={open || undefined} data-testid="needs-you-item" data-id={item.id} data-kind={item.kind}>
      <div className={open ? 'kit-row kit-plate ny-plate' : 'kit-row'} data-first={open || undefined}>
        <button type="button" className="kit-row__in kit-row__in--open" aria-expanded={open} aria-controls={open ? body : undefined} onClick={onToggle}>
          <span className="kit-row__lead"><Face who={item.who} size={open ? 32 : 24} /></span>
          {open ? <OpenLine item={item} unsent={unsent} at={at} /> : (
            <>
              <span className="kit-row__text"><span className="kit-row__title"><AgentLine name={item.about ?? NO_NAME} word={item.word} rest={item.rest} tone={item.tone} /></span></span>
              <span className="kit-row__aside"><Who name={item.who?.name} since={instant(item.at)} now={at} /></span>
            </>
          )}
        </button>
        {open ? null : (
          <Button look="quiet" className="ny-item__press" refused={busy ? 'It is on its way' : null} aria-label={`${item.press}: ${item.about ?? 'this'}`} onClick={() => (atOnce ? void run('it', atOnce, told) : onToggle())}>
            {busy ? 'On its way…' : item.press}
          </Button>
        )}
      </div>
      {problem ? <p className="an-problem ny-item__problem" role="alert">{problem}</p> : null}
      {open ? (
        <div className="ny-item__body" id={body} data-testid="needs-you-open">
          {item.row ? <Asked item={item} above={above} doors={doors} unsent={unsent} onAnswered={onAnswered} />
            : <AgentNeeds agents={item.agents} now={at} doors={doors} onDone={(said) => { onDone(said); onAnswered(true); }} />}
        </div>
      ) : null}
    </li>
  );
}

/** The one question of an item is its title. Several stand under the name of what they are about, each with its own words. */
const only = (item: NeedsYouItem, unsent: readonly AttentionRequest[]): AttentionRequest | null => {
  const all = item.row ? [...item.row.requests, ...unsent.filter((one) => !item.row!.requests.some((r) => r.id === one.id))] : [];
  return all.length === 1 ? all[0]! : null;
};

/** The head of the open one: what it is, whole, and under it who, about what, and since when. */
function OpenLine({ item, unsent, at }: { item: NeedsYouItem; unsent: readonly AttentionRequest[]; at: number }) {
  const { nameOf } = useAttention();
  const one = only(item, unsent);
  const level = one ? LEVEL[levelOf(one)] : null;
  const title = one ? plainSentence(questionOf(one, item.row?.kind), (id) => nameOf(id as EntityId)?.title) : item.about ?? NO_NAME;
  return (
    <span className="kit-row__text">
      <span className="kit-row__title" data-long={title.length > 160 || undefined}>{title}</span>
      <span className="kit-row__detail">
        {one ? null : <><StateMark tone={item.tone}>{item.word}</StateMark> </>}
        {[item.who?.name, one ? item.about : null].filter(Boolean).map((part) => <span key={part}>{part}<span aria-hidden="true"> · </span></span>)}
        <span><Who since={instant(item.at)} now={at} />{level ? <span aria-hidden="true"> · </span> : null}</span>
        {level ? <span>{level}</span> : null}
      </span>
    </span>
  );
}

/** What is asked on the item. It is done when nothing of it waits for this person any more. */
function Asked({ item, above, doors, unsent, onAnswered }: { item: NeedsYouItem; above: string; doors: NeedsYouDoors; unsent: readonly AttentionRequest[]; onAnswered(last: boolean): void }) {
  const { viewerId } = useAttention();
  const row = item.row!;
  const noun = row.kind ? typeWords(getKind(row.kind)).one.toLowerCase() : 'entry';
  const screen = row.kind ? null : screenOf(row.primary);
  const mine = (request: AttentionRequest) => request.assigneeId === viewerId;
  return (
    <RequestCards requests={row.requests} unsent={unsent} noun={noun} doors={doors} above={above} within={item.agents.map(({ id }) => id)} {...(only(item, unsent) ? { head: 'said' as const } : {})}
      about={<Button look="quiet" onClick={() => (screen ? doors.openView(screen) : doors.openEntity(item.id, row.kind ?? undefined))}>Open the {noun}</Button>}
      onAnswered={(request, left) => onAnswered(!left.some((other) => unsent.includes(other) || mine(other) || !mine(request)))} />
  );
}
