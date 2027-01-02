/**
 * WHO IS IN WHICH VOICE ROOM, NOW.
 *
 * In memory and in no table: a crash of the voice server drops every call it
 * was describing, and a list that survived would be a lie about who is there.
 *
 * THE OWNER OF TRUTH IS LIVEKIT, never a browser. Its webhooks tell of each
 * coming and going at once. A webhook can get lost, and this process restarts
 * while people go on talking, so LiveKit is also ASKED: at the start, and every
 * half minute while somebody is in a room (`check`).
 *
 * The same round puts out who may not be there any more: somebody who has left
 * the Space, or everybody, when the room was deleted. A pass only counts at the
 * door, so without this a removed member could listen on for hours.
 */
import type { EntityId, SpaceId, VoiceParticipant, VoiceRoomsFrame } from '@tm8/contract';

import type { LiveKitRooms } from './livekit-rooms.js';

export const VOICE_CHECK_MS = 30_000;

/** What the database says about one room and those in it. */
export interface VoiceRoomFacts {
  readonly spaceId: SpaceId;
  /** Of those asked about, who may be in it. */
  readonly members: ReadonlySet<string>;
}

export interface VoiceRosterOptions {
  readonly livekit: LiveKitRooms;
  /** Null for a room that is not one of this node's voice channels, or not any more. */
  readonly factsOf: (voiceChannelId: EntityId, memberIds: readonly EntityId[]) => Promise<VoiceRoomFacts | null>;
  /** To everybody who has this Space open. */
  readonly publish: (frame: VoiceRoomsFrame) => void;
  /** Somebody came into this room or went out of it. */
  readonly onRoom?: (voiceChannelId: EntityId) => void;
  readonly log?: (message: string) => void;
}

interface Connected { readonly name: string; readonly sid: string }
interface Room { readonly spaceId: SpaceId; readonly people: Map<EntityId, Connected> }

export class VoiceRoster {
  private readonly rooms = new Map<EntityId, Room>();
  private timer: NodeJS.Timeout | undefined;
  private checking: Promise<void> | undefined;
  /** Goes up with every webhook: an answer that was asked for before one is not newer than it. */
  private told = 0;
  /** What could not be reached is said once, not every half minute. */
  private failing = false;

  constructor(private readonly options: VoiceRosterOptions) {}

  start(): void {
    void this.check();
    this.timer = setInterval(() => void this.check(), VOICE_CHECK_MS);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  /** The whole Space, for a page that opens it now. */
  frameFor(spaceId: SpaceId): VoiceRoomsFrame {
    const rooms = [...this.rooms]
      .filter(([, room]) => room.spaceId === spaceId && room.people.size > 0)
      .map(([voiceChannelId, room]) => ({
        voiceChannelId,
        participants: [...room.people].map(([memberId, { name }]): VoiceParticipant => ({ memberId, name })),
      }));
    return { type: 'voice.rooms', spaceId, rooms };
  }

  who(voiceChannelId: EntityId): VoiceParticipant[] {
    return [...(this.rooms.get(voiceChannelId)?.people ?? [])].map(([memberId, { name }]) => ({ memberId, name }));
  }

  async joined(voiceChannelId: EntityId, memberId: EntityId, name: string, sid: string): Promise<void> {
    this.told += 1;
    const room = await this.roomOf(voiceChannelId);
    if (!room) return;
    room.people.set(memberId, { name, sid });
    this.options.publish(this.frameFor(room.spaceId));
    this.options.onRoom?.(voiceChannelId);
  }

  left(voiceChannelId: EntityId, memberId: EntityId, sid: string): void {
    this.told += 1;
    const room = this.rooms.get(voiceChannelId);
    const there = room?.people.get(memberId);
    // Somebody who comes in on a second device is told as come first and as gone after: only the old connection went.
    if (!room || !there || (sid !== '' && there.sid !== '' && there.sid !== sid)) return;
    room.people.delete(memberId);
    if (room.people.size === 0) this.rooms.delete(voiceChannelId);
    this.options.publish(this.frameFor(room.spaceId));
    this.options.onRoom?.(voiceChannelId);
  }

  /** Asks LiveKit, and sets right what differs. One round at a time. */
  check(): Promise<void> {
    this.checking ??= this.ask().finally(() => { this.checking = undefined; });
    return this.checking;
  }

  private async ask(): Promise<void> {
    const { livekit, factsOf, log } = this.options;
    const before = this.told;
    const found = new Map<EntityId, Room>();
    try {
      for (const name of await livekit.rooms()) {
        const people = await livekit.who(name);
        if (people.length === 0) continue;
        const facts = await factsOf(name, people.map((one) => one.identity));
        const may = people.filter((one) => facts?.members.has(one.identity));
        for (const one of people) if (!may.includes(one)) await livekit.out(name, one.identity);
        if (facts && may.length > 0) {
          found.set(name, { spaceId: facts.spaceId, people: new Map(may.map((one) => [one.identity, { name: one.name, sid: one.sid }])) });
        }
      }
      this.failing = false;
    } catch (cause) {
      if (!this.failing) log?.(`[voice] the voice server could not be asked: ${cause instanceof Error ? cause.message : String(cause)}`);
      this.failing = true;
      return;
    }
    // Somebody came or went meanwhile. That is newer; the next round looks again.
    if (before !== this.told) return;
    const spaces = new Set([...this.rooms.values(), ...found.values()].map((room) => room.spaceId));
    const were = new Map([...spaces].map((id) => [id, JSON.stringify(this.frameFor(id))]));
    const touched = new Set([...this.rooms.keys(), ...found.keys()]);
    this.rooms.clear();
    for (const [id, room] of found) this.rooms.set(id, room);
    for (const id of spaces) {
      const frame = this.frameFor(id);
      if (JSON.stringify(frame) !== were.get(id)) this.options.publish(frame);
    }
    for (const id of touched) this.options.onRoom?.(id);
  }

  private async roomOf(voiceChannelId: EntityId): Promise<Room | null> {
    const known = this.rooms.get(voiceChannelId);
    if (known) return known;
    const facts = await this.options.factsOf(voiceChannelId, []);
    if (!facts) {
      this.options.log?.(`[voice] webhook for unknown room ${voiceChannelId}, dropped`);
      return null;
    }
    // Two may come in at once, and both asked.
    const room = this.rooms.get(voiceChannelId) ?? { spaceId: facts.spaceId, people: new Map() };
    this.rooms.set(voiceChannelId, room);
    return room;
  }
}
