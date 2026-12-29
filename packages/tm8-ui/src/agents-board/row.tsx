/**
 * ONE LINE FOR ONE AGENT, the same in every list: its job, how it stands, whose work it is and since when. The words come
 * from `agents.ts`, the row and its sizes from the kit.
 */
import { AGENT_TYPE, KindIcon } from '../domain';
import { Avatar, StateMark } from '../kit';
import type { StateTone } from '../domain/words';
import { absTime } from '../kit/time';
import { roughly } from './agents';
import './row.css';

export interface AgentLineProps {
  name: string;
  /** Stands with the dot. Empty: what follows says it, and `spoken` is read out in its place. */
  word: string;
  rest?: string | null;
  tone: StateTone;
  spoken?: string;
}
export function AgentLine({ name, word, rest, tone, spoken }: AgentLineProps) {
  return (
    <span className="ag-line">
      <span className="ag-line__name" title={name}>{name}</span>
      <span className="ag-line__says">
        <StateMark tone={tone}>{word}</StateMark>
        {word === '' && spoken ? <span className="kit-hidden">{spoken}</span> : null}
        {rest ? <span className="ag-line__rest" title={rest}>{rest}</span> : null}
      </span>
    </span>
  );
}

/** At the front: who works on it or asks, by their face. Several, or nobody by name, have the sign of the agents. */
export interface Faced { id: string; name: string; isAgent: boolean; avatar?: string | null | undefined }
export const Face = ({ who, size = 24 }: { who: Faced | null | undefined; size?: 24 | 32 }) => (who
  ? <Avatar actorId={who.id} provenance={who.isAgent ? 'agent' : 'human'} label={who.name} src={who.avatar ?? null} size={size} />
  : <KindIcon kind={AGENT_TYPE} size={size === 32 ? 24 : 18} />);

/** At the far end: whose work it is, where there is room, and since when it stands like this. */
export function Who({ name, since, now }: { name?: string | null | undefined; since: number; now: number }) {
  return (
    <span className="ag-who">
      {name ? <><span className="ag-who__name" title={name}>{name}</span><span className="ag-who__dot" aria-hidden="true"> · </span></> : null}
      <time dateTime={new Date(since).toISOString()} title={absTime(since)}>{roughly(now - since)}</time>
    </span>
  );
}
