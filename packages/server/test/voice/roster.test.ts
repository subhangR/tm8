import type { VoiceRoomsFrame } from '@tm8/contract';
import { describe, expect, it, vi } from 'vitest';

import type { LiveKitParticipant } from '../../src/voice/livekit-rooms.js';
import { VoiceRoster } from '../../src/voice/roster.js';

const SPACE = 'space-1';

function setUp(open: Record<string, LiveKitParticipant[]> = {}) {
  const frames: VoiceRoomsFrame[] = [];
  const outs: string[] = [];
  const members = new Set(['ada', 'bo']);
  const channels = new Set(['room-1', 'room-2']);
  const livekit = {
    rooms: vi.fn(async () => Object.keys(open)),
    who: vi.fn(async (room: string) => open[room] ?? []),
    out: vi.fn(async (room: string, who: string) => { outs.push(`${room} ${who}`); }),
  };
  const roster = new VoiceRoster({
    livekit,
    factsOf: async (id, ids) => (channels.has(id) ? { spaceId: SPACE, members: new Set(ids.filter((one) => members.has(one))) } : null),
    publish: (frame) => { frames.push(frame); },
  });
  const who = () => roster.frameFor(SPACE).rooms.map((room) => `${room.voiceChannelId}: ${room.participants.map((one) => one.name).join(', ')}`);
  return { roster, frames, outs, members, channels, open, livekit, who };
}

describe('who is in a voice room', () => {
  it('tells everybody of each coming and going, and always the whole Space', async () => {
    const { roster, frames, who } = setUp();
    await roster.joined('room-1', 'ada', 'Ada', 'c1');
    await roster.joined('room-2', 'bo', 'Bo', 'c2');
    expect(who()).toEqual(['room-1: Ada', 'room-2: Bo']);
    expect(frames).toHaveLength(2);
    roster.left('room-1', 'ada', 'c1');
    expect(frames.at(-1)).toEqual({ type: 'voice.rooms', spaceId: SPACE, rooms: [{ voiceChannelId: 'room-2', participants: [{ memberId: 'bo', name: 'Bo' }] }] });
  });

  it('keeps somebody who came in on a second device when the first connection is told as gone', async () => {
    const { roster, who } = setUp();
    await roster.joined('room-1', 'ada', 'Ada', 'phone');
    await roster.joined('room-1', 'ada', 'Ada', 'laptop');
    roster.left('room-1', 'ada', 'phone');
    expect(who()).toEqual(['room-1: Ada']);
    roster.left('room-1', 'ada', 'laptop');
    expect(who()).toEqual([]);
  });

  it('keeps both who come into an empty room at once', async () => {
    const { roster, who } = setUp();
    await Promise.all([roster.joined('room-1', 'ada', 'Ada', 'c1'), roster.joined('room-1', 'bo', 'Bo', 'c2')]);
    expect(who()).toEqual(['room-1: Ada, Bo']);
  });

  it('says nothing of a room that is not one of this node', async () => {
    const { roster, frames } = setUp();
    await roster.joined('elsewhere', 'ada', 'Ada', 'c1');
    expect(frames).toEqual([]);
  });

  it('finds again who talks after a restart, and lets go of who went while a webhook was lost', async () => {
    const { roster, open, frames, who } = setUp({ 'room-1': [{ identity: 'ada', name: 'Ada', sid: 'c1' }] });
    await roster.check();
    expect(who()).toEqual(['room-1: Ada']);
    await roster.check();
    expect(frames).toHaveLength(1);
    open['room-1'] = [];
    await roster.check();
    expect(who()).toEqual([]);
    expect(frames).toHaveLength(2);
  });

  it('puts out who has left the Space, and everybody when the room was deleted', async () => {
    const { roster, members, channels, outs, who } = setUp({
      'room-1': [{ identity: 'ada', name: 'Ada', sid: 'c1' }, { identity: 'bo', name: 'Bo', sid: 'c2' }],
    });
    await roster.check();
    expect(outs).toEqual([]);
    members.delete('bo');
    await roster.check();
    expect(outs).toEqual(['room-1 bo']);
    expect(who()).toEqual(['room-1: Ada']);
    channels.delete('room-1');
    await roster.check();
    expect(outs).toContain('room-1 ada');
    expect(who()).toEqual([]);
  });

  it('does not undo a webhook that came while it was asking', async () => {
    const { roster, livekit, who } = setUp();
    let answer: (rooms: string[]) => void = () => undefined;
    livekit.rooms.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const round = roster.check();
    await roster.joined('room-1', 'ada', 'Ada', 'c1');
    answer([]);
    await round;
    expect(who()).toEqual(['room-1: Ada']);
  });

  it('keeps what it knew when the voice server does not answer', async () => {
    const { roster, livekit, who } = setUp();
    await roster.joined('room-1', 'ada', 'Ada', 'c1');
    livekit.rooms.mockRejectedValueOnce(new Error('down'));
    await roster.check();
    expect(who()).toEqual(['room-1: Ada']);
  });
});
