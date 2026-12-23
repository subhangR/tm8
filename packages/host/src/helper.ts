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

  end(): void {
    const { child } = this;
    child?.stdin!.end();
    setTimeout(() => child?.kill('SIGKILL'), END_MS).unref();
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
    child.once('close', () => {
      this.child = null;
      if (this.asked.size > 0) this.log(`the helper for files and commands has ended, with ${String(this.asked.size)} questions open`);
      for (const rid of this.asked) this.tm8.write(encodeMessage({ t: 'error', rid, code: 'helper', message: 'The helper of the host has ended' }));
      this.asked.clear();
    });
    return this.child = child;
  }
}
