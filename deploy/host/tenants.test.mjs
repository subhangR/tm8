// tm8's side of deploy/host/tenants.test.sh: what tm8 does with a tenant's host, with the real code of this commit.
//
//   node tenants.test.mjs hello <socket>                 who the host runs as: <user> <uid> <home>
//   node tenants.test.mjs run <socket> <cwd> <command>   a terminal there, through `sh -c`: its output, then `end=<code>`
//   node tenants.test.mjs door <list> <read|ls|git> <path>  through the door (`Folders`), as tm8 does it: `ok <answer>` or `refused <code>`
//
// REPO names the checkout. It changes nothing but what the command itself does.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const repo = process.env.REPO ?? new URL('../..', import.meta.url).pathname;
const { HostConnection } = await import(`${repo}/packages/host/dist/index.js`);
const [what, ...rest] = process.argv.slice(2);
const fail = (why) => { console.error(why); process.exit(2); };
setTimeout(() => fail('no answer within 20 seconds'), 20_000).unref();

/** A tm8 that looks at a host: it takes it from nobody, and starts what it is asked to. */
function line(path) {
  return new Promise((resolve) => {
    const connection = new HostConnection({
      path, boot: randomUUID(), server: 'tenants-test', drain: false, log: () => undefined,
      here: (hello) => resolve({ connection, hello }), away: () => undefined, taken: () => undefined,
    });
    connection.open();
  });
}

if (what === 'hello') {
  const { connection, hello } = await line(rest[0]);
  console.log(`${hello.user} ${String(hello.uid)} ${hello.home}`);
  await connection.close();
} else if (what === 'run') {
  const [path, cwd, command] = rest, { connection, hello } = await line(path), out = [];
  const env = { HOME: hello.home, USER: hello.user, PATH: hello.path, LANG: 'C.UTF-8', TERM: 'dumb' };
  const code = await new Promise((resolve) => {
    connection.start({ id: randomUUID(), epoch: randomUUID(), tag: { kind: 'shell' }, how: 'terminal', file: '/bin/sh', args: ['-c', command], cwd, env, cols: 200, rows: 50 }, {
      output: (_stream, data) => { out.push(data); }, missing: () => undefined, refused: () => undefined,
      ended: ({ code: ended }) => resolve(ended), failed: (error) => { out.push(Buffer.from(`failed: ${error.message}\n`)); resolve(127); }, lost: () => resolve(null),
    });
  });
  process.stdout.write(Buffer.concat(out).toString('utf8').replace(/\r\n/g, '\n'));
  console.log(`end=${String(code)}`);
  await connection.close();
} else if (what === 'door') {
  const [list, op, path] = rest;
  const { parseTenantUsers } = await import(`${repo}/packages/execution/dist/tenants/index.js`);
  const { Folders } = await import(`${repo}/packages/execution/dist/folders/index.js`);
  const tenants = parseTenantUsers(readFileSync(list, 'utf8')), lines = new Map();
  for (const tenant of tenants.all) lines.set(tenant.user, (await line(tenant.socket)).connection);
  const folders = new Folders(tenants, (tenant) => lines.get(tenant.user) ?? null);
  try {
    const answer = op === 'read' ? (await folders.readFile(path)).toString('utf8').trim()
      : op === 'ls' ? (await folders.readdir(path)).sort().join(',')
      : op === 'git' ? (await folders.git(path, ['log', '-1', '--format=%s', '-p'])).stdout.trim().split('\n').filter(Boolean).join('|')
      : fail(`no such door: ${op}`);
    console.log(`ok ${answer}`);
  } catch (error) {
    console.log(`refused ${error.code ?? error.message}`);
  }
  for (const connection of lines.values()) await connection.close();
} else fail('hello <socket> | run <socket> <cwd> <command> | door <list> <read|ls|git> <path>');
process.exit(0);
