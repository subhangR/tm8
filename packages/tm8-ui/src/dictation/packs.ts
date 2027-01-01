/**
 * WHAT HAS TO BE ON THE DEVICE BEFORE IT CAN LISTEN: the file that finds speech in sound, and one for the language.
 * Each is named by the revision it was tested in and by its checksum, so what runs here is what was checked.
 */
const AT = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/688bb321efd4609a4ff1378647faba0a6ce4e48e/models/';

export interface Piece { url: string; sha256: string; bytes: number }

/** Silero VAD. */
export const FINDS_SPEECH: Piece = { url: `${AT}silero_vad.onnx.gz`, sha256: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13', bytes: 1_936_861 };

export const LANGUAGES = {
  en: { name: 'English', piece: { url: `${AT}en-ru-uk.tzf.gz`, sha256: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53', bytes: 33_400_935 } },
  hi: { name: 'Hindi', piece: { url: `${AT}hi-mr-ur.tzf.gz`, sha256: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed', bytes: 31_845_582 } },
  te: { name: 'Telugu', piece: { url: `${AT}ta-te-kn-ml.tzf.gz`, sha256: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853', bytes: 38_749_394 } },
} as const satisfies Record<string, { name: string; piece: Piece }>;

export type Language = keyof typeof LANGUAGES;

export const piecesOf = (language: Language): readonly Piece[] => [FINDS_SPEECH, LANGUAGES[language].piece];
export const megabytes = (pieces: readonly Piece[]) => Math.round(pieces.reduce((sum, { bytes }) => sum + bytes, 0) / 1e6);

/** Where the browser keeps them. Not a name the service worker clears. */
export const KEPT = 'tm8-dictation';

/** Which of them still have to be fetched. A browser that keeps nothing (a private window) fetches all, each time. */
export async function missing(language: Language): Promise<readonly Piece[]> {
  const pieces = piecesOf(language);
  try {
    const kept = await caches.open(KEPT);
    const has = await Promise.all(pieces.map(({ url }) => kept.match(url)));
    return pieces.filter((_, index) => !has[index]);
  } catch { return pieces; }
}
