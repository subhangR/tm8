/** THE ROOM OF A SPACE, for who just wants to talk there and has no room in mind. */
import type { EntityId, EntitySummary, SpaceId } from '@tm8/contract';
import { createdIdOf, newEntityInput } from '../authoring';
import type { Seam } from '../data/seam';
import type { RoomRef } from './call';

const FIRST = 'general';

/** Where people are already, most of them first. Else the one called general, and else the first by name. */
export function bestRoom<T extends { id: string; title: string }>(rooms: readonly T[], peopleIn: (id: string) => number): T | null {
  return [...rooms].sort((a, b) => peopleIn(b.id) - peopleIn(a.id) || Number(b.title === FIRST) - Number(a.title === FIRST) || a.title.localeCompare(b.title))[0] ?? null;
}

/** A Space that has no room gets its first one. */
export async function roomOfSpace(seam: Seam, spaceId: SpaceId, peopleIn: (id: string) => number): Promise<RoomRef> {
  const read = async () => bestRoom((await seam.query({ spaceId, kinds: ['voice_channel'], limit: 50 })).page.items as readonly EntitySummary[], peopleIn);
  const refer = (room: EntitySummary): RoomRef => ({ id: room.id, title: room.title, spaceId });
  const there = await read();
  if (there) return refer(there);
  try {
    const id = createdIdOf(await seam.commands.createEntity(newEntityInput(spaceId, 'voice_channel', FIRST, null)));
    if (id) return { id: id as EntityId, title: FIRST, spaceId };
  } catch (error) {
    /* Two pressed at once, and the other one's room is there now. */
    const made = await read();
    if (made) return refer(made);
    throw error;
  }
  const made = await read();
  if (made) return refer(made);
  throw new Error('The room was made, but the server did not say which one it is. Press again.');
}
