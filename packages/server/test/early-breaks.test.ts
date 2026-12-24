/** Terminals, events and the way to another server begin as one upgrade. A connection that breaks before anybody has it is closed, and that is all. */
import { once } from 'node:events';
import { connect } from 'node:net';
import type { Duplex } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';

import { HandlerRegistry } from '../src/facade/index.js';
import { createFacadeServer, type FacadeServer, type FacadeServerOptions } from '../src/http/server.js';
import { autoOwnerResolver } from '../src/http/security.js';

describe('a connection that breaks early', () => {
  let server: FacadeServer;
  afterEach(() => server.close());

  /** Asks for an upgrade, and resets the connection while the server does not have an answer yet. */
  async function breaks(options: Partial<FacadeServerOptions>, path: string): Promise<Duplex> {
    server = createFacadeServer({ config: { host: '127.0.0.1', port: 0, uiDir: undefined, maxBodyBytes: 1024 }, registry: new HandlerRegistry(), ...options });
    const { port } = await server.listen(), arrived = once(server.http, 'upgrade');
    const socket = connect(port, '127.0.0.1');
    socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    const [, here] = await arrived as [unknown, Duplex];
    // Not `once`: that would listen for the error, too.
    const gone = new Promise((resolve) => { here.on('close', resolve); });
    socket.resetAndDestroy();
    await gone;
    return here;
  }
  const goesOn = async () => {
    const { port } = server.http.address() as { port: number };
    expect((await fetch(`http://127.0.0.1:${String(port)}/health`)).status).toBe(200);
  };

  it('is closed quietly while the server looks up who it is', async () => {
    let known!: () => void;
    const seen: Duplex[] = [];
    const socket = await breaks({
      identityResolver: async (...args) => { await new Promise<void>((resolve) => { known = resolve; }); return autoOwnerResolver(...args); },
      upgrades: { handleUpgrade: (_req, late) => { seen.push(late); } },
    }, '/v2/ws?sessionId=1');
    expect(socket.errored).toMatchObject({ code: 'ECONNRESET' });
    known();
    await goesOn();
    // Whoever takes it then finds it closed.
    expect(seen.map(({ destroyed }) => destroyed)).toEqual([true]);
  });

  it('is closed quietly while a named server is being dialled', async () => {
    const socket = await breaks({
      remoteServerProxy: { matches: () => true, handleHttp: () => Promise.resolve(), handleUpgrade: () => new Promise(() => undefined) },
    }, '/servers/far/v2/ws');
    expect(socket.errored).toMatchObject({ code: 'ECONNRESET' });
    await goesOn();
  });
});
