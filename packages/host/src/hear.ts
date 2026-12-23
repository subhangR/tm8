/** What a terminal prints, to its last byte. */
import { readSync } from 'node:fs';
import type { Socket } from 'node:net';
import type { IPty } from 'node-pty';

/**
 * Once the program has ended, Node reads one more time and takes the terminal for empty. But a terminal
 * gives 4 KB at a time, so the end of a long print-out would be lost. The rest can be read until the
 * descriptor is closed.
 */
export function hear(term: IPty, tell: (data: Buffer) => void): void {
  term.onData((data) => tell(data as unknown as Buffer));
  // node-pty keeps its socket to itself, and package.json holds the version that has it here.
  const { _socket: socket, fd } = term as unknown as { _socket: Socket; fd: number };
  socket.once('end', () => {
    // After `destroy` the number can be another file's.
    while (!socket.destroyed) {
      const rest = Buffer.allocUnsafe(4096);
      let length = 0;
      try { length = readSync(fd, rest); } catch { /* Nothing is left. */ }
      if (length === 0) return;
      tell(rest.subarray(0, length));
    }
  });
}
