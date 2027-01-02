/** THE MICROPHONE, open only between `openMicrophone` and `close`. It gives sound as the model wants it: one voice, 16,000 times a second. */
const RATE = 16_000;
const CHUNK = RATE / 20;

/** Runs on the thread of the sound, in its own small world, so it is text here and not a file to fetch. */
const TAKES = `registerProcessor('tm8-takes', class extends AudioWorkletProcessor {
  constructor() { super(); this.size = Math.round(sampleRate / 20); this.sound = new Float32Array(this.size); this.n = 0; }
  process([input]) {
    const from = input[0];
    if (from) for (let i = 0; i < from.length; i++) {
      this.sound[this.n++] = from[i];
      if (this.n === this.size) { this.port.postMessage(this.sound, [this.sound.buffer]); this.sound = new Float32Array(this.size); this.n = 0; }
    }
    return true;
  }
});`;

export interface Microphone { close(): void }

/** Each sample is the middle of those it stands for. Only Firefox needs it: the others change the rate themselves. */
export function toRate(sound: Float32Array, size = CHUNK): Float32Array {
  if (sound.length === size) return sound;
  const out = new Float32Array(size);
  const step = sound.length / size;
  for (let i = 0; i < size; i += 1) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let k = from; k < to; k += 1) sum += sound[k] ?? 0;
    out[i] = sum / (to - from);
  }
  return out;
}

export async function openMicrophone(onSound: (sound: Float32Array) => void, onLost: () => void): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const off = () => { for (const track of stream.getTracks()) { track.onended = null; track.stop(); } };
  for (const track of stream.getTracks()) track.onended = onLost;
  try {
    const takes = await takeSound(stream, onSound);
    return { close: () => { off(); takes.close(); } };
  } catch (error) { off(); throw error; }
}

/** From a microphone that is open already. It is left open when this is closed. */
export async function takeSound(stream: MediaStream, onSound: (sound: Float32Array) => void): Promise<Microphone> {
  let context: AudioContext | null = null;
  let closed = false;
  const close = () => { closed = true; void context?.close().catch(() => undefined); };
  const module = URL.createObjectURL(new Blob([TAKES], { type: 'text/javascript' }));
  const wire = async (rate?: number) => {
    context = new AudioContext(rate ? { sampleRate: rate } : {});
    await context.audioWorklet.addModule(module);
    const takes = new AudioWorkletNode(context, 'tm8-takes', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
    takes.port.onmessage = ({ data }: MessageEvent<Float32Array>) => { if (!closed) onSound(toRate(data)); };
    context.createMediaStreamSource(stream).connect(takes);
    await context.resume();
  };
  try {
    try { await wire(RATE); } catch { void (context as AudioContext | null)?.close().catch(() => undefined); await wire(); }
  } catch (error) { close(); throw error; } finally { URL.revokeObjectURL(module); }
  return { close };
}
