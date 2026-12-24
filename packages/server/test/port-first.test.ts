/**
 * Whoever serves the port has the agents of a server. So a tm8 takes the port first, then does what has to be done before it
 * answers anybody, and whoever comes meanwhile waits.
 */
import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HandlerRegistry } from '../src/facade/index.js';
import { createFacadeServer, type FacadeServer } from '../src/http/server.js';

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

describe('the port comes first', () => {
  const open: FacadeServer[] = [];
  afterEach(async () => { for (const server of open.splice(0)) await server.close().catch(() => undefined); });

  function tm8(beforeServing: () => Promise<void>, port = 0, work = () => Promise.resolve()) {
    const answered: string[] = [];
    const server = createFacadeServer({
      config: { host: '127.0.0.1', port, uiDir: undefined, maxBodyBytes: 1024 },
      registry: new HandlerRegistry().register('spaces.list', async () => {
        answered.push('request');
        await work();
        return { page: { items: [], nextCursor: null } };
      }),
      upgrades: { handleUpgrade: (_req, socket) => { answered.push('terminal'); socket.end('HTTP/1.1 101 Switching Protocols\r\n\r\n'); } },
      healthProbe: () => Promise.resolve(),
      beforeServing,
    });
    open.push(server);
    return { server, answered, address: () => server.http.address() as AddressInfo };
  }
  /** Asks for a terminal, as a browser does. Gives the first bytes of the answer, or null when the connection ends without one. */
  function terminal(port: number) {
    const socket = connect(port, '127.0.0.1');
    socket.on('error', () => undefined);
    socket.write(`GET /v2/ws HTTP/1.1\r\nHost: 127.0.0.1:${String(port)}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`);
    return { socket, answer: Promise.race([once(socket, 'data').then(([chunk]) => String(chunk)), once(socket, 'close').then(() => null)]) };
  }

  it('lets everybody wait who comes before tm8 is ready, and says so where a deploy looks', async () => {
    let ready!: () => void;
    const before = vi.fn(() => new Promise<void>((resolve) => { ready = resolve; }));
    const { server, answered, address } = tm8(before), listening = server.listen();
    await vi.waitFor(() => { expect(before).toHaveBeenCalled(); });
    const { port } = address(), base = `http://127.0.0.1:${String(port)}`;

    const health = await fetch(`${base}/health`), said = await health.json() as object;
    expect([health.status, said]).toEqual([503, expect.objectContaining({ ok: false, starting: true, server: 'tm8-server' })]);
    // The deploy takes `db: ok` for the sign that tm8 is up.
    expect(said).not.toHaveProperty('db');

    const request = fetch(`${base}/v2/spaces`), { answer } = terminal(port);
    // One that does not want to wait, and tears its connection.
    const impatient = terminal(port).socket;
    const connections = () => new Promise<number>((resolve, reject) => { server.http.getConnections((error, count) => { if (error) reject(error); else resolve(count); }); });
    await wait(100);
    const all = await connections();
    impatient.resetAndDestroy();
    await vi.waitFor(async () => { expect(await connections()).toBe(all - 1); });
    expect(answered).toEqual([]);

    ready();
    expect(await listening).toMatchObject({ port });
    expect([(await request).status, await answer]).toEqual([200, expect.stringContaining('101')]);
    expect([...answered].sort()).toEqual(['request', 'terminal']);
    expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ ok: true, db: 'ok' });
  });

  it('does nothing of it when somebody else has the port', async () => {
    const first = tm8(() => Promise.resolve());
    const { port } = await first.server.listen();
    const before = vi.fn(() => Promise.resolve()), second = tm8(before, port);
    await expect(second.server.listen()).rejects.toMatchObject({ code: 'EADDRINUSE' });
    expect(before).not.toHaveBeenCalled();
    expect((await fetch(`http://127.0.0.1:${String(port)}/v2/spaces`)).status).toBe(200);
  });

  it('is given up with the last answers: whoever goes on asking finds nobody there, and knows that nothing was begun', async () => {
    let done!: () => void;
    const { server, answered } = tm8(() => Promise.resolve(), 0, () => new Promise<void>((resolve) => { done = resolve; }));
    const { port } = await server.listen(), ask = () => fetch(`http://127.0.0.1:${String(port)}/v2/spaces`);
    const last = ask();
    await vi.waitFor(() => { expect(answered).toEqual(['request']); });
    server.closePort();
    done();
    expect(await (await last).json()).toMatchObject({ data: { page: { items: [] } } });
    // A program that lives on, as a connector does, sends the next one over the same connection when that is still open.
    await wait(20);
    await expect(ask()).rejects.toMatchObject({ cause: { code: 'ECONNREFUSED' } });
    expect(answered).toEqual(['request']);
  });
});
