/** WHETHER ANY SOUND COMES OUT OF AN OPEN MICROPHONE. A wrong one, or one that is off at the computer, is open and gives nothing, and no browser says so. */
export const SILENT_MS = 6_000;
const LOOK_MS = 150;
/** Speech is far above it, also from far away. */
export const SOUND = 0.002;

/** Looks until the first sound. Says at once what the computer itself tells, and never that it is silent when it could not listen. */
export function watchMic(track: MediaStreamTrack, tell: (silent: boolean) => void): () => void {
  let heard = false;
  let over = false;
  let quiet = 0;
  let context: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const rest = () => { clearInterval(timer); void context?.close().catch(() => undefined); context = null; };
  const muted = () => tell(true);
  const unmuted = () => { if (heard || quiet < SILENT_MS) tell(false); };
  track.addEventListener('mute', muted);
  track.addEventListener('unmute', unmuted);
  if (track.muted) tell(true);
  try {
    context = new AudioContext();
    const look = context.createAnalyser();
    look.fftSize = 8192;
    context.createMediaStreamSource(new MediaStream([track])).connect(look);
    void context.resume().catch(() => undefined);
    const wave = new Float32Array(look.fftSize);
    timer = setInterval(() => {
      if (over || context?.state !== 'running') return;
      look.getFloatTimeDomainData(wave);
      if (wave.some((one) => Math.abs(one) > SOUND)) { heard = true; rest(); return tell(false); }
      quiet += LOOK_MS;
      if (quiet >= SILENT_MS && quiet - LOOK_MS < SILENT_MS) tell(true);
    }, LOOK_MS);
  } catch { rest(); }
  return () => { over = true; rest(); track.removeEventListener('mute', muted); track.removeEventListener('unmute', unmuted); };
}

/** So long the voice server has to confirm what it got. It does so every few seconds. */
export const STUCK_MS = 16_000;
const ASK_MS = 4_000;

/** WHETHER THE SOUND ARRIVES. A network can let a person into the room and hold back their sound. Asks until the server has confirmed some. */
export function watchWay(ask: () => Promise<{ packetsSent?: number; packetsLost?: number; roundTripTime?: number } | undefined>, tell: (stuck: boolean) => void): () => void {
  let over = false;
  let waited = 0;
  const stop = () => { over = true; clearInterval(timer); };
  const timer = setInterval(() => {
    void ask().then((got) => {
      /* A browser that tells nothing is no reason to say that something is wrong. */
      if (over || !got) return;
      if (got.packetsLost !== undefined || got.roundTripTime !== undefined) { stop(); return tell(false); }
      waited += ASK_MS;
      if (waited >= STUCK_MS) tell(true);
    }, () => undefined);
  }, ASK_MS);
  return stop;
}
