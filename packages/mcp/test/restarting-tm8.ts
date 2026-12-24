/** A stand-in for tm8 that goes away and comes back on the same port, as in a deploy, and writes down what reached it. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Answer = (body: Record<string, any>, res: ServerResponse, req: IncomingMessage) => void;

export class RestartingTm8 {
  /** Every request that was read to its end, in order. */
  readonly got: Record<string, any>[] = [];
  answer: Answer = (_body, res) => { res.end('{}'); };
  private server?: Server;
  private port = 0;

  get url(): string { return `http://127.0.0.1:${this.port}`; }

  async up(): Promise<void> {
    const server = createServer((req, res) => {
      let text = '';
      req.on('data', chunk => { text += String(chunk); });
      req.on('end', () => { const body = JSON.parse(text) as Record<string, any>; this.got.push(body); this.answer(body, res, req); });
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(this.port, '127.0.0.1', resolve); });
    this.port = (server.address() as AddressInfo).port;
  }

  /** From now on its port refuses, and who is connected is cut off. */
  async down(): Promise<void> {
    const server = this.server; this.server = undefined;
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
  }

  /** The next request breaks in the middle: it has arrived, and no answer comes. After that `answer` is as before. */
  breaksOnce(): void {
    const { answer } = this;
    this.answer = (_body, _res, req) => { this.answer = answer; req.socket.destroy(); };
  }
}

export const after = (ms: number): Promise<void> => new Promise(resolve => { setTimeout(resolve, ms); });
