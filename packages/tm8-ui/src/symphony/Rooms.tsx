/** THE VOICE ROOMS OF A SPACE, over its list, where it has more than one: who is in each, and one press to go in. A single one is behind Talk, on the line of the Space. */
import type { EntityId, SpaceId } from '@tm8/contract';
import { call, Face, useCall, useRooms, VoiceIcon } from '../voice';
import type { BarProps } from './Bar';
import { useKindTree } from './kind-tree';
import { IconButton } from './parts';

/** More would push the name away. */
const FACES = 4;

export function Rooms({ data, spaceId, onPeek }: Pick<BarProps, 'data' | 'onPeek'> & { spaceId: SpaceId }) {
  const there = useRooms(spaceId);
  return there ? <RoomList data={data} spaceId={spaceId} onPeek={onPeek} there={there} /> : null;
}

function RoomList({ data, spaceId, onPeek, there }: Parameters<typeof Rooms>[0] & { there: NonNullable<ReturnType<typeof useRooms>> }) {
  const all = useKindTree(data.seam, spaceId, 'voice_channel', true, data.kept);
  const now = useCall();
  const { voice } = data.seam;
  if (!voice || all.roots.length < 2) return null;
  const rooms = [...all.roots].sort((a, b) => a.title.localeCompare(b.title));
  return (
    <ul className="dk-rooms" aria-label="Voice rooms" data-testid="symphony-rooms">
      {rooms.map((room) => {
        const mine = now.room?.id === room.id;
        const people = there.get(room.id) ?? [];
        const names = people.map((one) => one.name).join(', ');
        return (
          <li key={room.id} className="dk-row" data-current={mine || undefined} data-testid="symphony-room" data-room={room.id}>
            <button type="button" className="dk-row__main" aria-current={mine || undefined} title={names || 'Nobody is in it'} aria-label={`${mine ? 'You are in' : 'Join'} ${room.title}: ${names || 'nobody is in it'}`}
              onClick={() => call.join({ id: room.id as EntityId, title: room.title, spaceId, spaceName: data.spaces.find((one) => one.id === spaceId)?.name }, () => voice.pass(room.id as EntityId))}>
              <VoiceIcon art="room" size={15} /><span className="dk-row__title">{room.title}</span>
              {people.length > 0 ? <span className="dk-rooms__faces">{people.slice(0, FACES).map((one) => <Face key={one.memberId} id={one.memberId} name={one.name} size={20} talks={mine && now.talking.has(one.memberId)} mute={mine && (now.others.get(one.memberId)?.muted ?? false)} />)}{people.length > FACES ? <span className="dk-count">+{people.length - FACES}</span> : null}</span> : null}
            </button>
            <IconButton art="open" label={`Open ${room.title}: rename it, or delete it`} onPress={() => onPeek(room.id as EntityId, 'voice_channel', spaceId)} tag="symphony-room-open" />
          </li>
        );
      })}
    </ul>
  );
}
