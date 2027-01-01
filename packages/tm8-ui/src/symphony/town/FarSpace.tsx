/** A SPACE THE PERSON IS NOT IN, read for its island. Of one where nothing goes on only its board is read, now and then. It draws nothing itself. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AttentionRequest, BoardSession, EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../../data/seam';
import { addTeammateLooks, useTeammateLooks, type TeammateLook } from '../../bots/directory';
import { launchedByOf } from '../../domain';
import type { GateData } from '../../views/useGateData';
import { useSpaceTasks, type SpaceTasks } from '../space-tasks';
import { useExtras, type Extras } from './extras';
import type { Mate } from './land';
import { townOf, type Town } from './model';
import { useRest } from './rest';
import { isActive } from './sea';

/** Events come for one Space only. */
const BUSY_MS = 30_000, STILL_MS = 120_000;
/** At most so many ids go into one read. */
const IDS = 100;
const NOTHING: readonly AttentionRequest[] = [];
const NOBODY: readonly Mate[] = [];

/** What the page knows of an island: its town, the tasks behind it, and what else stands there. */
export interface IsleOf { spaceId: SpaceId; name: string; town: Town; mates: readonly Mate[]; extras: Extras & { opened(id: string): void }; here: SpaceTasks }

/** Who started each of these sessions. It never changes, so each is asked for once. */
export function useLaunchers(seam: Seam, spaceId: SpaceId, sessions: readonly BoardSession[]): ReadonlyMap<string, string | null> {
  const [known, setKnown] = useState<ReadonlyMap<string, string | null>>(new Map());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const fresh = sessions.map((s) => s.id as EntityId).filter((id) => !asked.current.has(id));
    for (let i = 0; i < fresh.length; i += IDS) {
      const ids = fresh.slice(i, i + IDS);
      for (const id of ids) asked.current.add(id);
      seam.query({ spaceId, kinds: ['work_session'], filters: { idIn: ids }, sort: 'activityAt_desc', limit: IDS })
        .then(({ page }) => setKnown((now) => new Map([...now, ...page.items.map((e) => [e.id as string, launchedByOf(e.state)] as const)])), () => { for (const id of ids) asked.current.delete(id); });
    }
  }, [seam, spaceId, sessions]);
  return known;
}

type Props = { data: GateData; /** The person who looks, as a member there. */ me: string | null; spaceId: SpaceId; name: string; now: number; /** Its island is shown also when nothing goes on there. */ quiet: boolean; onIsle(spaceId: SpaceId, isle: IsleOf | null): void; onActive(spaceId: SpaceId, active: boolean): void };

export function FarSpace(props: Props) {
  const { data, spaceId, now, quiet, onActive } = props;
  const [sessions, setSessions] = useState<readonly BoardSession[] | null>(null);
  const board = data.seam.commands.workBoard, active = sessions !== null && isActive(sessions, now);
  useEffect(() => {
    if (!board) return undefined;
    let closed = false;
    /* What cannot be read now keeps its island as it was, and is asked for again. */
    const read = () => { if (!document.hidden) board.board(spaceId).then((b) => { if (!closed) setSessions(b.sessions); }, () => undefined); };
    if (!active) read();
    const timer = setInterval(read, active ? BUSY_MS : STILL_MS);
    return () => { closed = true; clearInterval(timer); };
  }, [board, spaceId, active]);
  const known = sessions !== null;
  useEffect(() => { if (known) onActive(spaceId, active); }, [known, active, spaceId, onActive]);
  return sessions && (active || quiet) ? <FarTown {...props} sessions={sessions} /> : null;
}

function FarTown({ data, me, spaceId, name, now, sessions, onIsle }: Omit<Props, 'quiet' | 'onActive'> & { sessions: readonly BoardSession[] }) {
  const { seam, nodeKey } = data;
  const here = useSpaceTasks(seam, spaceId, sessions, NOTHING, nodeKey, { here: false });
  const { load, ready, tasks } = here;
  useEffect(() => { const timer = setInterval(() => { if (!document.hidden) void load(); }, BUSY_MS); return () => clearInterval(timer); }, [load]);
  const launchedBy = useLaunchers(seam, spaceId, sessions);
  const looks = useTeammateLooks();
  const before = useRef<Town | null>(null);
  const rest = useRest(seam, tasks, sessions, now);
  const town = useMemo(() => { before.current = townOf({ tasks, sessions, launchedBy, looks, now, me, rest, before: before.current }); return before.current; }, [tasks, sessions, launchedBy, looks, now, me, rest]);
  const heads = useMemo(() => town.teams.map((team) => team.head), [town]);
  const extras = useExtras(seam, spaceId, { here: false, me, heads });
  /* A bot can be picked, so the lists beside the map know it too. */
  const { mates } = extras;
  const own = useMemo(() => new Map((mates ?? NOBODY).map(({ id, name: called, model, avatar }): [string, TeammateLook] => [id, { name: called, model, avatar: avatar ?? null }])), [mates]);
  useEffect(() => addTeammateLooks(own), [own]);
  const latest = useRef(here);
  latest.current = here;
  useEffect(() => { if (ready) onIsle(spaceId, { spaceId, name, town, mates: extras.mates ?? NOBODY, extras, here: latest.current }); }, [ready, spaceId, name, town, extras, onIsle]);
  useEffect(() => () => onIsle(spaceId, null), [spaceId, onIsle]);
  return null;
}
