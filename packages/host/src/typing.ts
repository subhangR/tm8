/** What is typed into a terminal. It ends with the terminal. */
import { writeSync } from 'node:fs';
import type { Socket } from 'node:net';
import type { IPty } from 'node-pty';

/** How soon a program that does not read is given the rest, at first and at most. */
const FIRST_WAIT_MS = 2, LONGEST_WAIT_MS = 100;

/**
 * Takes the place of node-pty's own writer. That one writes in a thread and goes on without a pause, so when the
 * terminal closes a write can still be under way. Here a write is over when it returns: none of them waits, because the
 * descriptor of a terminal does not block. What the program has not taken by then is given to it a little later, and
 * when the terminal closes there is no later.
 */
export class Typing {
  private readonly parts: Buffer[] = [];
  private again: NodeJS.Timeout | undefined;
  private waitMs = FIRST_WAIT_MS;
  private closed = false;
  /** How much the program has not taken yet. */
  left = 0;

  constructor(private readonly fd: number) {}

  write(data: string | Buffer): void {
    const part = Buffer.from(data as string);
    if (this.closed || part.length === 0) return;
    this.parts.push(part);
    this.left += part.length;
    if (this.again === undefined) this.go();
  }

  /** Nothing is typed any more. */
  dispose(): void {
    this.closed = true;
    this.forget();
  }

  private forget(): void {
    clearTimeout(this.again);
    this.again = undefined;
    this.parts.length = 0;
    this.left = 0;
  }

  private go(): void {
    this.again = undefined;
    while (this.parts.length > 0) {
      const part = this.parts[0]!;
      let taken = 0;
      try {
        taken = writeSync(this.fd, part);
      } catch (error) {
        // Nobody is there to take it. Whoever reads the terminal tells of that.
        if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') return this.forget();
      }
      if (taken === 0) {
        this.again = setTimeout(() => { this.go(); }, this.waitMs).unref();
        this.waitMs = Math.min(this.waitMs * 2, LONGEST_WAIT_MS);
        return;
      }
      this.waitMs = FIRST_WAIT_MS;
      this.left -= taken;
      if (taken === part.length) this.parts.shift();
      else this.parts[0] = part.subarray(taken);
    }
  }
}

/** From here on `term.write` types with a writer of ours, which is over before the terminal closes. */
export function typeInto(term: IPty): Typing {
  // node-pty keeps both to itself. bun.lock holds the version that has them here, and a test looks at it.
  const own = term as unknown as { _socket: Socket; _writeStream: Typing; fd: number }, { _socket: socket } = own;
  const typing = own._writeStream = new Typing(own.fd);
  const { _destroy: close } = socket;
  socket._destroy = (error, done) => {
    typing.dispose();
    close.call(socket, error, done);
  };
  return typing;
}
