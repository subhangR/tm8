import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityId, SpaceId, VoiceTokenGrant } from '@tm8/contract';
import { AGAIN_MS, createCall, isMute, type RoomRef } from './call';
import type { Engine, Heard } from './engine';
import { standing, unheard } from './words';

const room = (id: string): RoomRef => ({ id: id as EntityId, title: id, spaceId: 's' as SpaceId });
const grant = { voiceChannelId: 'a', url: 'ws://x', token: 't', roomName: 'a', identity: 'me', expiresAt: '' } as VoiceTokenGrant;
const pass = async () => grant;
const settle = () => vi.advanceTimersByTimeAsync(0);

function setUp() {
  const lines: { heard: Heard; mic: ReturnType<typeof vi.fn>; leave: ReturnType<typeof vi.fn>; deaf: ReturnType<typeof vi.fn>; hush: ReturnType<typeof vi.fn> }[] = [];
  let answer: 'on' | 'denied' | 'none' = 'on';
  const connect = vi.fn(async (_: VoiceTokenGrant, heard: Heard) => {
    const line = { heard, mic: vi.fn(async (open: boolean) => (open ? answer : 'on')), leave: vi.fn(), deaf: vi.fn(), hush: vi.fn(), hear: vi.fn(), sound: () => null, mics: async () => ({ all: [], now: null }), take: vi.fn(async () => 'on' as const) };
    lines.push(line);
    return line;
  });
  const call = createCall(async () => ({ connect }) as Engine);
  return { call, connect, lines, now: call.store.getState, says: (next: typeof answer) => { answer = next; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the call of this page', () => {
  it('asks for nothing before the person presses a room', () => {
    const { connect, now } = setUp();
    expect(connect).not.toHaveBeenCalled();
    expect(now().phase).toBe('off');
  });

  it('goes in with the microphone open, and lets go of it when the person leaves', async () => {
    const { call, lines, now } = setUp();
    call.join(room('a'), pass);
    expect(now().phase).toBe('joining');
    await settle();
    expect(now()).toMatchObject({ phase: 'on', me: 'me', mic: 'on' });
    expect(lines[0]!.mic).toHaveBeenCalledWith(true);
    call.leave();
    expect(lines[0]!.leave).toHaveBeenCalled();
    expect(now()).toMatchObject({ phase: 'off', room: null });
  });

  it('is in one room at a time, and a press on the same one changes nothing', async () => {
    const { call, connect, lines, now } = setUp();
    call.join(room('a'), pass);
    await settle();
    call.join(room('a'), pass);
    expect(connect).toHaveBeenCalledTimes(1);
    call.join(room('b'), pass);
    await settle();
    expect(lines[0]!.leave).toHaveBeenCalled();
    expect(now().room?.id).toBe('b');
  });

  it('drops a connection that arrives after the person has left', async () => {
    const { call, lines, now } = setUp();
    call.join(room('a'), pass);
    call.leave();
    await settle();
    expect(now().phase).toBe('off');
    for (const line of lines) expect(line.leave).toHaveBeenCalled();
  });

  it('stays mute from room to room', async () => {
    const { call, lines } = setUp();
    call.mute(true);
    call.join(room('a'), pass);
    await settle();
    expect(lines[0]!.mic).not.toHaveBeenCalled();
    call.join(room('b'), pass);
    await settle();
    expect(lines[1]!.mic).not.toHaveBeenCalled();
  });

  it('leaves who refuses the microphone in the room to listen, and asks again only when told to', async () => {
    const { call, lines, now, says } = setUp();
    says('denied');
    call.join(room('a'), pass);
    await settle();
    expect(now()).toMatchObject({ phase: 'on', mic: 'denied' });
    expect(isMute(now())).toBe(true);
    call.mute(true); call.mute(false);
    await settle();
    expect(lines[0]!.mic.mock.calls.filter(([open]) => open)).toHaveLength(1);
    says('on');
    call.askMic();
    await settle();
    expect(now().mic).toBe('on');
  });

  it('opens the microphone of the next room although the question of the last one was never answered', async () => {
    const { call, connect, now } = setUp();
    const usual = connect.getMockImplementation()!;
    connect.mockImplementationOnce(async (grant, heard) => Object.assign(await usual(grant, heard), { mic: vi.fn(() => new Promise<'on'>(() => undefined)) }));
    call.join(room('a'), pass);
    await settle();
    expect(now().mic).toBe('asking');
    call.leave();
    call.join(room('a'), pass);
    await settle();
    expect((await connect.mock.results[1]!.value).mic).toHaveBeenCalledWith(true);
    expect(now().mic).toBe('on');
  });

  it('says when no sound comes from an open microphone, and lets another one be taken', async () => {
    const { call, lines, now, says } = setUp();
    call.join(room('a'), pass);
    await settle();
    expect(unheard(now())).toBeNull();
    lines[0]!.heard.silent(true);
    expect(unheard(now())).toBe('Nobody hears you');
    expect(standing(now())).toMatch(/No sound comes from your microphone/);
    lines[0]!.heard.silent(false);
    expect(standing(now())).toBeNull();
    lines[0]!.heard.way('none');
    expect(unheard(now())).toBe('Nobody hears you');
    expect(standing(now())).toMatch(/does not get out of this network/);
    lines[0]!.heard.way('good');
    says('none');
    call.askMic();
    await settle();
    expect(unheard(now())).toBe('Nobody hears you');
    says('on');
    await call.takeMic('other');
    await settle();
    expect(now().mic).toBe('on');
    call.mute(true);
    expect(unheard(now())).toBeNull();
  });

  it('closes the microphone while dictation has it, and opens it after', async () => {
    const { call, lines, now } = setUp();
    call.join(room('a'), pass);
    await settle();
    call.lend(true);
    await settle();
    expect(lines[0]!.mic).toHaveBeenLastCalledWith(false);
    expect(isMute(now())).toBe(true);
    call.lend(false);
    await settle();
    expect(lines[0]!.mic).toHaveBeenLastCalledWith(true);
    expect(now().muted).toBe(false);
  });

  it('does not open a microphone that was muted before it was lent', async () => {
    const { call, lines } = setUp();
    call.join(room('a'), pass);
    await settle();
    call.mute(true);
    call.lend(true);
    call.lend(false);
    await settle();
    expect(lines[0]!.mic).toHaveBeenLastCalledWith(false);
  });

  it('hears nobody and is not heard; to unmute is to hear again', async () => {
    const { call, lines, now } = setUp();
    call.join(room('a'), pass);
    await settle();
    call.deafen(true);
    await settle();
    expect(lines[0]!.deaf).toHaveBeenLastCalledWith(true);
    expect(isMute(now())).toBe(true);
    call.mute(false);
    expect(lines[0]!.deaf).toHaveBeenLastCalledWith(false);
    expect(now().deaf).toBe(false);
  });

  it('tries a lost connection again with a new pass, keeps who is silenced, and gives up in the end', async () => {
    const { call, connect, lines, now } = setUp();
    const passes = vi.fn(pass);
    call.join(room('a'), passes);
    await settle();
    call.hush('bo', true);
    lines[0]!.heard.ended('lost');
    expect(now().phase).toBe('again');
    await vi.advanceTimersByTimeAsync(AGAIN_MS[0]);
    expect(now().phase).toBe('on');
    expect(passes).toHaveBeenCalledTimes(2);
    expect(lines[1]!.hush).toHaveBeenCalledWith('bo', true);
    connect.mockRejectedValue(new Error('down'));
    lines[1]!.heard.ended('lost');
    await vi.advanceTimersByTimeAsync(AGAIN_MS.reduce((a, b) => a + b, 0));
    expect(now()).toMatchObject({ phase: 'off', problem: 'failed' });
  });

  it('says why it is over, and does not go back in by itself', async () => {
    const { call, connect, lines, now } = setUp();
    for (const why of ['elsewhere', 'out'] as const) {
      call.join(room('a'), pass);
      await settle();
      lines.at(-1)!.heard.ended(why);
      expect(now()).toMatchObject({ phase: 'off', problem: why });
    }
    const tried = connect.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(tried);
  });

  it('says at once that a server has no voice, or that the room is gone', async () => {
    const { call, now } = setUp();
    for (const [code, problem] of [['not_implemented', 'unset'], ['not_found', 'gone'], ['no_sound', 'blocked']] as const) {
      call.join(room('a'), () => Promise.reject(Object.assign(new Error(code), { code })));
      await settle();
      expect(now().problem).toBe(problem);
    }
  });
});
