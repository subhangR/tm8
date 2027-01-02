import { describe, expect, it, vi } from 'vitest';
import type { SpaceId } from '@tm8/contract';
import type { Seam } from '../data/seam';
import { bestRoom, roomOfSpace } from './space-room';

const space = 's' as SpaceId;
const room = (id: string, title = id) => ({ id, title });
function server(answers: { id: string; title: string }[][], create = vi.fn(async () => ({ patches: [{ id: 'new', kind: 'voice_channel' }] }))) {
  const query = vi.fn(async () => ({ page: { items: answers.length > 1 ? answers.shift()! : answers[0]! } }));
  return { seam: { query, commands: { createEntity: create } } as unknown as Seam, create };
}

describe('the room of a Space', () => {
  it('is where people are, else general, else the first', () => {
    const all = [room('b'), room('g', 'general'), room('a')];
    expect(bestRoom(all, (id) => (id === 'b' ? 2 : 0))?.id).toBe('b');
    expect(bestRoom(all, () => 0)?.id).toBe('g');
    expect(bestRoom([room('b'), room('a')], () => 0)?.id).toBe('a');
    expect(bestRoom([], () => 0)).toBeNull();
  });
  it('is not made again when there is one', async () => {
    const { seam, create } = server([[room('g', 'general')]]);
    expect(await roomOfSpace(seam, space, () => 0)).toEqual({ id: 'g', title: 'general', spaceId: space });
    expect(create).not.toHaveBeenCalled();
  });
  it('is the other one’s when two press at once', async () => {
    const { seam } = server([[], [room('theirs', 'general')]], vi.fn(async () => { throw new Error('duplicate'); }));
    expect((await roomOfSpace(seam, space, () => 0)).id).toBe('theirs');
  });
  it('says why when it may not be made', async () => {
    const { seam } = server([[]], vi.fn(async () => { throw new Error('You may not make rooms here'); }));
    await expect(roomOfSpace(seam, space, () => 0)).rejects.toThrow('You may not make rooms here');
  });
});
