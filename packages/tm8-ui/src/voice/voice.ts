/** The one call, and who is in the rooms of the Spaces this page has open. */
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { EntityId, SpaceId, VoiceParticipant } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { dictation } from '../dictation/state';
import { createCall, type Call } from './call';
import { followCall } from './room-talk';

export const call = createCall(() => import('./livekit').then((file) => file.livekit));
export const useCall = (): Call => useStore(call.store);

/** By Space, then by room. A Space that is not in it is one whose server has not said that it has voice. */
type Rooms = ReadonlyMap<SpaceId, ReadonlyMap<EntityId, readonly VoiceParticipant[]>>;
const rooms = createStore<{ of: Rooms }>(() => ({ of: new Map() }));

/** Null: no voice here, as far as the server has said. */
export const useRooms = (spaceId: SpaceId | null): ReadonlyMap<EntityId, readonly VoiceParticipant[]> | null =>
  useStore(rooms, (now) => (spaceId ? now.of.get(spaceId) ?? null : null));

export const tellRooms = (spaceId: SpaceId, all: readonly { voiceChannelId: EntityId; participants: readonly VoiceParticipant[] }[]): void =>
  rooms.setState(({ of }) => ({ of: new Map(of).set(spaceId, new Map(all.map((room) => [room.voiceChannelId, room.participants]))) }));

/** The server this page is signed in to: what a card does is done there. */
let here: Seam | null = null;
export const seamHere = (): Seam | null => here;

/** In the app's own frame, which stands as long as the person is signed in to this server. When it goes, they are out of the room. */
export function useVoiceHere(seam: Seam): void {
  const { voice } = seam;
  useEffect(() => { here = seam; return () => { here = null; }; }, [seam]);
  useEffect(() => (voice ? followCall(call, voice) : undefined), [voice]);
  useEffect(() => voice?.onRooms((frame) => tellRooms(frame.spaceId, frame.rooms)), [voice]);
  useEffect(() => () => { call.leave(); rooms.setState({ of: new Map() }); }, [voice]);
  useEffect(() => dictation.subscribe(({ phase }) => call.lend(phase === 'opening' || phase === 'hearing')), []);
}
