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
