/** A VOICE ROOM BY ITS ADDRESS: who is in it, and the press that goes in. Nobody is put in by opening it. */
import type { EntityId, SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { Face, VoiceIcon } from './parts';
import { call, useCall, useRooms } from './voice';
import { VoiceCard } from './VoiceCard';
import { WHY } from './words';
import './voice.css';

export function RoomPage({ seam, spaceId, id, name }: { seam: Pick<Seam, 'voice'>; spaceId: SpaceId; id: EntityId; name: string }) {
  const now = useCall();
  const rooms = useRooms(spaceId);
  const there = rooms?.get(id) ?? [];
  const { voice } = seam;
  return (
    <div className="vc vc-page" data-testid="voice-page">
      <h1><VoiceIcon art="room" size={22} />{name}</h1>
      {now.room?.id === id ? <VoiceCard /> : rooms && voice ? (
        <>
          {there.length > 0 ? <ul className="vc-there-list">{there.map((one) => <li key={one.memberId}><Face id={one.memberId} name={one.name} />{one.name}</li>)}</ul> : <p className="vc-quiet">Nobody is in this room.</p>}
          <button type="button" className="vc-join" onClick={() => call.join({ id, title: name, spaceId }, () => voice.pass(id))} data-testid="voice-join">Join and talk</button>
          <p className="vc-quiet">{now.room ? `You are in ${now.room.title}. Joining leaves it. ` : ''}Your browser asks for the microphone. Nothing is recorded.</p>
        </>
      ) : <p className="vc-quiet">{WHY.unset}</p>}
    </div>
  );
}
