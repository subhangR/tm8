/**
 * The host's side of its helper, the process that does files and commands (hands.ts). One for each tm8:
 * it starts with the first question, again with the next one if it has died, and ends with its tm8.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import type { Socket } from 'node:net';

import { execClean } from './exec-clean.js';
import { OOM_SCORE } from './program.js';
import { encodeBytes, encodeMessage, FrameReader, type Bytes, type FromHost, type ToHands } from './protocol.js';

/** It ends with its input. If it does not, it is ended after this time. */
const END_MS = 5_000;

export class Helper {
  private child: ChildProcess | null = null;
  private readonly asked = new Set<number>();

  constructor(private readonly tm8: Socket, private readonly log: (line: string) => void) {}

  ask(message: ToHands): void {
    // It has no answer of its own, and without a helper there is nothing to call off.
    if (message.t === 'cancel') return void this.child?.stdin!.write(encodeMessage(message));
    this.asked.add(message.rid);
    this.process().stdin!.write(encodeMessage(message));
  }

  give({ key, stream, offset, data }: Bytes): void {
    this.child?.stdin!.write(encodeBytes(key, stream, offset, data));
  }

  /** Ends it, and with it what still runs there. It settles when all of that has ended. */
  async end(): Promise<void> {
    const { child } = this;
    if (!child) return;
    child.stdin!.end();
    const late = setTimeout(() => child.kill('SIGKILL'), END_MS);
    await new Promise((resolve) => { child.once('close', resolve); });
    clearTimeout(late);
  }

  private process(): ChildProcess {
    if (this.child) return this.child;
    const frames = new FrameReader<FromHost>();
    const clean = execClean({ file: process.execPath, args: [process.argv[1]!, '--hands'], env: process.env, place: { oomScore: OOM_SCORE } });
    const child = spawn(clean.file, clean.args, { env: clean.env, stdio: ['pipe', 'pipe', 'inherit'] });
    child.stdin!.on('error', () => undefined); // Its end is what counts.
    child.stdout!.on('data', (chunk: Buffer) => {
      // Whole frames only: the host speaks on the same connection in between.
      let taken = true;
      for (const { message, bytes } of frames.push(chunk)) {
        if (message && 'rid' in message) this.asked.delete(message.rid!);
        taken = this.tm8.write(bytes ? encodeBytes(bytes.key, bytes.stream, bytes.offset, bytes.data) : encodeMessage(message));
      }
      if (taken) return;
      child.stdout!.pause();
      this.tm8.once('drain', () => { child.stdout!.resume(); });
    });
    const gone = ({ code = 'helper', message }: NodeJS.ErrnoException) => {
      if (this.child !== child) return; // The questions are another one's by now.
      this.child = null;
      if (this.asked.size > 0) this.log(`the helper for files and commands is gone, with ${String(this.asked.size)} questions open: ${message}`);
      for (const rid of this.asked) this.tm8.write(encodeMessage({ t: 'error', rid, code, message }));
      this.asked.clear();
    };
    child.on('error', gone); // It could not start.
    child.on('close', () => gone(new Error('The helper of the host has ended')));
    return this.child = child;
  }
}
