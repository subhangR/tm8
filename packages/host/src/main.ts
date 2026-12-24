/**
 * The host as a program. As a service it takes its socket from systemd, so the kernel decides who may
 * connect, and connecting works while it is still starting.
 */
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect, createServer } from 'node:net';

import { Groups } from './groups.js';
import { serveHands } from './hands.js';
import { Host } from './host.js';
import { encodeMessage, FrameReader, PROTOCOL, type FromHost, type Held } from './protocol.js';

const NAME = `tm8-host, protocol ${String(PROTOCOL)}`;
/** systemd hands over its first socket as this descriptor. */
const FROM_SYSTEMD = 3;
const ASK_MS = 5_000;

/** To the journal, which adds the time. Never an environment, an argument, or what a program printed. */
const log = (line: string) => console.log(line);
const fail = (why: string): never => { console.error(`tm8-host: ${why}`); process.exit(1); };

function serve(on: { path: string } | { fd: number }): void {
  // An agent that ends every node, with `pkill node`, does not mean this one.
  process.title = 'tm8-host';
  const { version } = createRequire(import.meta.url)('../package.json') as { version: string };
  const groups = Groups.open();
  if (!groups) log('programs run without limits of their own: this process may make no groups');
  const host = new Host(version, groups, log);
  const server = createServer((socket) => host.connect(socket));
  server.on('error', (error) => fail(error.message));
  server.listen(on, () => log(`${NAME} is ready`));

  // Whatever goes wrong with one program, the others go on. Where it went wrong stands in the journal, and not what was said of it.
  process.on('uncaughtException', (error: NodeJS.ErrnoException) => {
    log(`unexpected: ${error.code ?? error.name}\n${(error.stack ?? '').split('\n').filter((line) => /^ {4}at /.test(line)).join('\n')}`);
  });
  process.stdout.on('error', () => undefined);
  process.on('SIGHUP', () => undefined);
  const stop = () => {
    server.close();
    void host.stop().finally(() => process.exit(0));
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

/** One line about a running host, for scripts and for people. Asking changes nothing there. */
function ask(path: string): void {
  const socket = connect(path);
  const frames = new FrameReader<FromHost>();
  setTimeout(() => fail(`no answer within ${String(ASK_MS / 1000)} seconds`), ASK_MS);
  socket.on('error', (error) => fail(error.message));
  socket.on('close', () => fail('the connection was closed without an answer'));
  socket.write(encodeMessage({ t: 'hello', protocol: PROTOCOL }));
  socket.on('data', (chunk) => {
    for (const { message } of frames.push(chunk)) {
      if (message?.t === 'error') fail(message.message);
      if (message?.t !== 'hello') continue;
      const { protocol, programs, left, draining, tm8 } = message;
      const count = (is: (program: Held) => boolean) => programs.filter(is).length;
      const agent = ({ tag }: Held) => (tag as { kind?: string } | null)?.kind === 'agent';
      console.log([
        `protocol=${String(protocol)}`,
        `agents=${String(count((program) => !program.ended && agent(program)))}`,
        // What an ended agent has left running counts: whoever switches the host off would end it.
        `others=${String(count((program) => !program.ended && !agent(program)) + left)}`,
        `ended=${String(count((program) => program.ended !== null))}`,
        `draining=${draining ? 'yes' : 'no'}`,
        `tm8=${tm8 ? 'yes' : 'no'}`,
      ].join(' '));
      process.exit(0);
    }
  });
}

const [option, path] = process.argv.slice(2);
if (option === '--version') log(NAME);
else if (option === '--hands') serveHands(process.stdin, process.stdout);
else if (option === '--ask' && path) ask(path);
else if (option === '--listen' && path) {
  rmSync(path, { force: true });
  // For the socket only. What the programs make is theirs to protect.
  const umask = process.umask(0o077);
  serve({ path });
  process.umask(umask);
} else if (option === undefined && process.env['LISTEN_FDS'] === '1' && process.env['LISTEN_PID'] === String(process.pid)) serve({ fd: FROM_SYSTEMD });
else fail('its socket comes from systemd. By hand: --listen <path>, --ask <path>, --version');
