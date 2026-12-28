// @tm8/execution: one conversation file, plain or compressed.
//
// A Codex conversation lies on disk in one of two forms: `rollout-….jsonl`, or
// the same bytes as zstd in `rollout-….jsonl.zst`. Codex itself reads both
// (`open_rollout_line_reader`, codex-rs/rollout/src/compression.rs, seen at
// 0.177.4), prefers the plain file when both are there, and writes the plain
// one back when it resumes. Its own worker makes the second form out of
// conversations that nobody touched for 7 days. That worker is off by default
// (`local_thread_store_compression`), and its note says that every reader of
// the Codex home has to know the form first. tm8 is such a reader: without
// this file a compressed conversation reads as "the agent never wrote a word".
//
// EVERY POSITION IS A POSITION IN THE CONVERSATION, never in the compressed
// file. The page cursor of `read-transcript.ts` is a byte offset, so it names
// the same record before and after a file is compressed.
//
// There is no seeking in zstd, so a window is found by decoding from the
// start. What is kept in memory is bounded by the window, not by the
// conversation, which can have hundreds of megabytes.
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { pipeline, type Readable, type Transform } from 'node:stream';
import * as zlib from 'node:zlib';

const COMPRESSED = '.zst';
const KIB = 1024;
/** Pieces of 16 KiB, zlib's own choice, decode at a third of the speed. */
const PIECE_OUT = 1024 * KIB;
const PIECE_IN = 256 * KIB;

/** `zlib.createZstdDecompress` came with Node 22.15; the types here are older. */
type ZstdDecoder = (options: { chunkSize: number }) => Transform;
const createZstdDecompress = (zlib as unknown as { createZstdDecompress?: ZstdDecoder }).createZstdDecompress;

const isCompressed = (path: string): boolean => path.endsWith(COMPRESSED);

/** Whether a file name is a Codex conversation, in either form. */
export function isRolloutFile(name: string): boolean {
  return name.endsWith('.jsonl') || name.endsWith(`.jsonl${COMPRESSED}`);
}

/** The conversations in a listing, each of them once: the plain file wins over its compressed twin, as in Codex. */
export function rolloutFiles(names: readonly string[]): string[] {
  const all = new Set(names);
  return names.filter((name) => isRolloutFile(name)
    && !(isCompressed(name) && all.has(name.slice(0, -COMPRESSED.length))));
}

/** The conversation from its beginning. An error of either file or decoder ends the stream that is returned. */
export function conversationStream(path: string): Readable {
  if (!isCompressed(path)) return createReadStream(path);
  if (!createZstdDecompress) throw new Error('reading a compressed conversation needs Node 22.15 or newer');
  const decoder = createZstdDecompress({ chunkSize: PIECE_OUT });
  // `pipeline` hands an error of the file on to the decoder. The caller reads the decoder and sees it there.
  pipeline(createReadStream(path, { highWaterMark: PIECE_IN }), decoder, () => undefined);
  return decoder;
}

/** The first `bytes` of a conversation as utf8, or null when it cannot be read. */
export async function readConversationHead(path: string, bytes: number): Promise<string | null> {
  try {
    if (isCompressed(path)) return (await decode(path, 0, bytes, { toTheEnd: false })).kept.toString('utf8');
    const handle = await open(path, 'r');
    try {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/**
 * How many bytes the conversation has by the header of its first zstd frame (RFC 8878, 3.1.1.1), or null when whoever
 * made the file left that out. Codex and the zstd tool write it. It is the only sign of a file that was cut off: Node's
 * decoder ends there without an error, and half a conversation would pass for the whole.
 */
async function promisedSize(path: string): Promise<number | null> {
  const handle = await open(path, 'r');
  try {
    const head = Buffer.alloc(18);
    await handle.read(head, 0, head.length, 0);
    const descriptor = head[4]!;
    const singleSegment = (descriptor & 0x20) !== 0;
    const at = 5 + (singleSegment ? 0 : 1) + [0, 1, 2, 4][descriptor & 3]!;
    switch (descriptor >> 6) {
      case 0: return singleSegment ? head[at]! : null;
      case 1: return head.readUInt16LE(at) + 256;
      case 2: return head.readUInt32LE(at);
      default: return Number(head.readBigUInt64LE(at));
    }
  } finally {
    await handle.close();
  }
}

/** A conversation that is read at positions. */
export interface ConversationFile {
  /** Bytes of the conversation. For a compressed file that is what it decodes to. */
  readonly size: number;
  /** Bytes [from, to), fewer when the conversation ends before. */
  read(from: number, to: number): Promise<Buffer>;
}

/**
 * Open a conversation for reading around `before`, or at its end.
 *
 * For a compressed file one pass finds the size and keeps the last `reach`
 * bytes before that point, so a caller that stays within them costs one pass.
 * A read outside them decodes again.
 */
export async function openConversation(
  path: string,
  { before, reach }: { before?: number | undefined; reach: number },
): Promise<ConversationFile> {
  if (!isCompressed(path)) {
    return {
      size: (await stat(path)).size,
      read: async (from, to) => {
        const handle = await open(path, 'r');
        try {
          const buffer = Buffer.alloc(Math.max(0, to - from));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, from);
          return buffer.subarray(0, bytesRead);
        } finally {
          await handle.close();
        }
      },
    };
  }
  const near = await decode(path, null, before ?? Infinity, { reach, toTheEnd: true });
  const promised = await promisedSize(path);
  if (promised !== null && near.size < promised) throw new Error('the compressed conversation is cut off');
  const end = near.from + near.kept.length;
  return {
    size: near.size,
    read: async (from, to) => (from >= near.from && Math.min(to, near.size) <= end
      ? near.kept.subarray(from - near.from, Math.max(from, to) - near.from)
      : (await decode(path, from, to, { toTheEnd: false })).kept),
  };
}

/**
 * Decode a conversation and keep [from, to) of it, or with `from` null the
 * last `reach` bytes before `to`. `size` is the whole conversation only when it
 * was read to the end.
 */
async function decode(
  path: string,
  from: number | null,
  to: number,
  { reach = Infinity, toTheEnd }: { reach?: number; toTheEnd: boolean },
): Promise<{ kept: Buffer; from: number; size: number }> {
  const pieces: Buffer[] = [];
  let first = from ?? 0;
  let held = 0;
  let at = 0;
  for await (const piece of conversationStream(path) as AsyncIterable<Buffer>) {
    const start = Math.max(0, first - at);
    const stop = Math.min(piece.length, to - at);
    if (stop > start) {
      pieces.push(piece.subarray(start, stop));
      held += stop - start;
      // Whole pieces go from the front, as long as `reach` bytes stay.
      while (from === null && pieces.length > 0 && held - pieces[0]!.length >= reach) {
        const gone = pieces.shift()!.length;
        held -= gone;
        first += gone;
      }
    }
    at += piece.length;
    if (!toTheEnd && at >= to) break;
  }
  return { kept: Buffer.concat(pieces, held), from: first, size: at };
}
