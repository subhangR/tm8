/** TALK IN THIS SPACE, on its line in the bar and always in sight: who is there, and one press to be with them. The next press leaves. */
import { useState } from 'react';
import type { SpaceId } from '@tm8/contract';
import { call, Face, roomOfSpace, useCall, useRooms, VoiceIcon } from '../voice';
import type { BarProps } from './Bar';

/** The name of the Space comes first. */
const FACES = 2;

export function TalkButton({ data, spaceId, spaceName }: Pick<BarProps, 'data'> & { spaceId: SpaceId; spaceName: string }) {
  const now = useCall();
  const there = useRooms(spaceId);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { seam } = data;
  const { voice } = seam;
  if (!voice) return null;
  const mine = now.room?.spaceId === spaceId;
  const people = [...(there?.values() ?? [])].flat();
  const names = people.map((one) => one.name).join(', ');
  const press = async () => {
    if (mine) return call.leave();
    setBusy(true);
    setProblem(null);
    try {
      const room = await roomOfSpace(seam, spaceId, (id) => there?.get(id as never)?.length ?? 0);
      call.join({ ...room, spaceName }, () => voice.pass(room.id));
    } catch (error) { setProblem(String((error as { message?: string } | null)?.message ?? error)); } finally { setBusy(false); }
  };
  const label = mine ? `Leave the talk in ${spaceName}` : `Talk in ${spaceName}${names ? ` with ${names}` : ''}`;
  return (
    <button type="button" className="dk-talkin" data-in={mine || undefined} data-bad={problem ? '' : undefined} disabled={busy} aria-pressed={mine} aria-label={problem ? `${label}. ${problem}` : label} title={problem ?? label} onClick={() => void press()} data-testid="symphony-talk-in">
      {people.slice(0, FACES).map((one) => <Face key={one.memberId} id={one.memberId} name={one.name} size={20} talks={mine && now.talking.has(one.memberId)} />)}
      {people.length > FACES ? <span className="dk-count">+{people.length - FACES}</span> : null}
      <VoiceIcon art={mine ? 'leave' : 'ears'} size={15} />{people.length === 0 && !mine ? <span>{busy ? '…' : problem ? 'Again' : 'Talk'}</span> : null}
    </button>
  );
}
