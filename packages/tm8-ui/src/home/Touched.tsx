/**
 * WHAT WAS TOUCHED LAST, of one type and by anybody: one line each, what it is called, where it stands where it stands
 * somewhere, and since when. Whatever moves an entry brings it here, so this is where a person sees what the others and the
 * agents do. Home has it of the tasks, and the place of a type on the bar while nothing from its list is open.
 */
import { useMemo } from 'react';
import type { EntitySummary } from '@tm8/contract';
import { isAgentType, KindIcon, plainName, TASK_TYPE, taskStateWord, type StateTone } from '../domain';
import { listTime, Row, Rows, StateMark, useNow } from '../kit';
import { useMobileSurface } from '../mobile/surface';
import type { GateData } from '../views/useGateData';
import { agentLine } from './agent-line';

/** The order in which the server gives them. Asked for as such: its first page of any other order would miss the newest. */
const LAST_TOUCHED = 'activityAt_desc' as const;

export interface TouchedList {
  readonly rows: readonly EntitySummary[];
  /** How many there are of the type; null while the server has not said. */
  readonly total: number | null;
  readonly loading: boolean;
}

export function useTouched(data: GateData, type: string, most: number): TouchedList {
  const rows = data.rowsFor(type)(undefined, LAST_TOUCHED);
  const { total, loading } = data.pageStateOf(type)(undefined, LAST_TOUCHED);
  return useMemo(() => ({ rows: rows.slice(0, most), total: total ?? null, loading }), [rows, most, total, loading]);
}

export function Touched({ rows, name, data, onOpen, testId }: { rows: readonly EntitySummary[]; name: string; data: GateData; onOpen(id: string): void; testId: string }) {
  const now = useNow();
  /* On the phone its title has the whole width, and how it stands is under it. */
  const { oneSurface: phone } = useMobileSurface();
  return (
    <Rows label={name}>
      {rows.map((entry) => {
        const { word, tone } = standsOf(entry, data, now);
        const since = listTime(entry.activityAt, now);
        const stands = <StateMark tone={tone}>{word ? `${word} · ${since}` : since}</StateMark>;
        const title = plainName(entry);
        return (
          <Row
            key={entry.id}
            lead={<KindIcon kind={entry.kind} size={18} />}
            title={<span title={title}>{title}</span>}
            {...(phone ? { detail: stands } : { aside: stands })}
            onOpen={() => onOpen(entry.id)}
            testId={testId}
          />
        );
      })}
    </Rows>
  );
}

/** A doc and most other things stand nowhere: they have only the time. */
function standsOf(entry: EntitySummary, data: GateData, now: number): { word: string | null; tone: StateTone } {
  if (entry.kind === TASK_TYPE) return taskStateWord((entry.state as { status?: string }).status);
  if (isAgentType(entry.kind)) return agentLine(entry, data.livenessOf(entry.id), now);
  return { word: null, tone: 'quiet' };
}
