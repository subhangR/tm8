import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { encodeBytes, encodeMessage, FrameReader, MAX_FRAME, PROTOCOL, TM8_SPEAKS, type Frame, type ToHost } from '../src/protocol.js';

/** The frames that come of these bytes, given in pieces of this many. */
function read(bytes: Buffer, piece: number): Array<Frame<ToHost>> {
  const reader = new FrameReader<ToHost>();
  const frames: Array<Frame<ToHost>> = [];
  for (let at = 0; at < bytes.length; at += piece) frames.push(...reader.push(bytes.subarray(at, at + piece)));
  return frames;
}

/** The size of each frame, as the line to another machine would see it. */
function sizes(bytes: Buffer): number[] {
  const all: number[] = [];
  for (let at = 0; at < bytes.length; at += all.at(-1)!) all.push(4 + bytes.readUInt32BE(at));
  return all;
}

describe('frames', () => {
  const hello: ToHost = { t: 'hello', protocol: 1, boot: 'ünï 🙂' };
  const typed = { key: 'epoch-1', stream: 'in' as const, offset: 2 ** 40, data: Buffer.from([0, 255, 10, 13, 0]) };

  it.each([1, 2, 3, 7, 64, 10_000])('come out as they went in, however they are cut: pieces of %i', (piece) => {
    const bytes = Buffer.concat([encodeMessage(hello), encodeBytes(typed.key, typed.stream, typed.offset, typed.data), encodeMessage(hello)]);
    expect(read(bytes, piece)).toEqual([{ message: hello }, { bytes: typed }, { message: hello }]);
  });

  it('carry a message and bytes of any size, and none is over the limit', () => {
    const note = '"\n🙂'.repeat(200_000);
    const mark: ToHost = { t: 'mark', epoch: 'e', at: 7, note };
    const message = encodeMessage(mark);
    expect(sizes(message).length).toBeGreaterThan(4);
    expect(Math.max(...sizes(message))).toBeLessThanOrEqual(MAX_FRAME);
    expect(read(message, 65_536)).toEqual([{ message: mark }]);

    const data = Buffer.alloc(1_000_000, 'tm8');
    const bytes = encodeBytes('epoch-1', 'out', 100, data);
    expect(Math.max(...sizes(bytes))).toBeLessThanOrEqual(MAX_FRAME);
    let next = 100;
    const parts = read(bytes, 65_536).map((frame) => {
      expect(frame.bytes).toMatchObject({ key: 'epoch-1', stream: 'out', offset: next });
      next += frame.bytes!.data.length;
      return frame.bytes!.data;
    });
    expect(Buffer.concat(parts).equals(data)).toBe(true);
  });

  it.each([
    ['a length of nothing', Buffer.from([0, 0, 0, 0])],
    ['a length over the limit', Buffer.from([0, 4, 0, 1])],
    ['a kind nobody knows', Buffer.from([0, 0, 0, 2, 9, 0])],
    ['no JSON', Buffer.from([0, 0, 0, 2, 1, 0x7b])],
    ['JSON that is no message', Buffer.from([0, 0, 0, 5, 1, ...Buffer.from('null')])],
    ['bytes without their head', Buffer.from([0, 0, 0, 4, 3, 1, 0x61, 1])],
  ])('%s is refused', (_name, bytes) => {
    expect(() => read(bytes, 1)).toThrow();
  });

  it('a message without an end is refused before it fills the memory', () => {
    const part = Buffer.alloc(MAX_FRAME, 0x20);
    part.writeUInt32BE(MAX_FRAME - 4, 0);
    part[4] = 2;
    const reader = new FrameReader<ToHost>();
    expect(() => { for (let i = 0; i < 100; i += 1) reader.push(part); }).toThrow('without an end');
  });
});

it('the numbers that deploy.sh reads from package.json are the ones in the code', () => {
  const { tm8Host } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { tm8Host: unknown };
  expect(tm8Host).toEqual({ protocol: PROTOCOL, tm8Speaks: TM8_SPEAKS });
});
