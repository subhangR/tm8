/** What a terminal prints, to its last byte. */
import { readSync } from 'node:fs';
import type { Socket } from 'node:net';
import type { IPty } from 'node-pty';

/** Several times what Linux holds of a terminal. It ends the last reading also when a child goes on printing there. */
const MOST_LEFT = 64 * 1024;

/** How much there was. It never waits: the descriptor of a terminal does not block. */
const read = (fd: number, into: Buffer): number => { try { return readSync(fd, into); } catch { return 0; } };

/**
 * When a program has ended, Node reads its terminal once more, 4 KB at most, and closes it. The rest would
 * be lost, and with it the end of a long print-out. So it is read before the terminal is closed.
 */
export function hear(term: IPty, tell: (data: Buffer) => void): void {
  term.onData((data: string | Buffer) => { tell(Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')); });
  // node-pty keeps its socket to itself. bun.lock holds the version that has it here, and a test looks at it.
  const { _socket: socket, fd } = term as unknown as { _socket: Socket; fd: number };
  const { _destroy: close } = socket;
  socket._destroy = (error, done) => {
    try {
      for (let left = MOST_LEFT; left > 0;) {
        const data = Buffer.allocUnsafe(4096), length = read(fd, data);
        if (length === 0) break;
        left -= length;
        tell(data.subarray(0, length));
      }
    } finally {
      close.call(socket, error, done);
    }
  };
}
