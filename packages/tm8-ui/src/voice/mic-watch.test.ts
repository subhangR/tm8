import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SILENT_MS, STUCK_MS, watchMic, watchWay } from './mic-watch';

let loud = 0;
let state = 'running';
const closed = vi.fn(async () => undefined);
class Context {
  get state() { return state; }
  createAnalyser() { return { fftSize: 0, getFloatTimeDomainData: (wave: Float32Array) => wave.fill(loud) }; }
  createMediaStreamSource() { return { connect: () => undefined }; }
  resume = async () => undefined;
  close = closed;
}
const mic = () => Object.assign(new EventTarget(), { muted: false }) as unknown as MediaStreamTrack;

beforeEach(() => { vi.useFakeTimers(); loud = 0; state = 'running'; closed.mockClear(); vi.stubGlobal('AudioContext', Context); vi.stubGlobal('MediaStream', class {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says that nothing comes, and takes it back with the first sound', () => {
  const tell = vi.fn();
  watchMic(mic(), tell);
  vi.advanceTimersByTime(SILENT_MS - 300);
  expect(tell).not.toHaveBeenCalled();
  vi.advanceTimersByTime(600);
  expect(tell.mock.calls).toEqual([[true]]);
  loud = 0.1;
  vi.advanceTimersByTime(300);
  expect(tell).toHaveBeenLastCalledWith(false);
  expect(closed).toHaveBeenCalled();
});

it('does not call a microphone silent that it could not listen to, and is quiet once stopped', () => {
  const tell = vi.fn();
  state = 'suspended';
  const stop = watchMic(mic(), tell);
  vi.advanceTimersByTime(SILENT_MS * 2);
  state = 'running';
  stop();
  vi.advanceTimersByTime(SILENT_MS * 2);
  expect(tell).not.toHaveBeenCalled();
});

it('says at once when the computer turns it off', () => {
  const tell = vi.fn();
  const track = mic();
  watchMic(track, tell);
  track.dispatchEvent(new Event('mute'));
  expect(tell).toHaveBeenLastCalledWith(true);
  track.dispatchEvent(new Event('unmute'));
  expect(tell).toHaveBeenLastCalledWith(false);
});

it('says that the sound does not arrive when the server confirms none, and takes it back when it does', async () => {
  const tell = vi.fn();
  let got: { packetsSent: number; packetsLost?: number } | undefined = { packetsSent: 90 };
  watchWay(async () => got, tell);
  await vi.advanceTimersByTimeAsync(STUCK_MS - 100);
  expect(tell).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  expect(tell).toHaveBeenLastCalledWith(true);
  got = { packetsSent: 99, packetsLost: 0 };
  await vi.advanceTimersByTimeAsync(4_000);
  expect(tell).toHaveBeenLastCalledWith(false);
});

it('claims nothing about the way in a browser that does not tell', async () => {
  const tell = vi.fn();
  watchWay(async () => undefined, tell);
  await vi.advanceTimersByTimeAsync(STUCK_MS * 3);
  expect(tell).not.toHaveBeenCalled();
});
