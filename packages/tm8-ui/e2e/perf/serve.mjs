/**
 * THE SERVER THE LOAD TIMES ARE MEASURED AGAINST: a real build, in front of a running node, with the distance of tm8.sh put in.
 *
 *   node e2e/perf/serve.mjs --dist dist --port 7830 --node http://127.0.0.1:7778 [--rtt 65] [--mbit 30] [--br]
 *
 * IT ONLY READS. A request passes when the operation catalog calls it a read (plus the ones named in `ALSO`), whatever its
 * method. Every other one is answered 403 here, so a browser that is driven through the app marks nothing as seen and
 * changes nothing in the Space of the person whose node this is. `measure.mjs` keeps the sockets to the same rule.
 *
 * HTTP/2 over TLS, as nginx does on tm8.sh: over HTTP/1.1 a page of many small scripts waits for its six connections, and
 * the number would say something about this file and not about the app.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { OPERATIONS } from '@tm8/contract';

const arg = (name, none) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? none : process.argv[at + 1]; };
const dist = resolve(arg('dist', 'dist'));
const port = Number(arg('port', 7830));
const node = new URL(arg('node', 'http://127.0.0.1:7778'));
const rtt = Number(arg('rtt', 0));
const bytesPerMs = Number(arg('mbit', 0)) * 125;
const br = process.argv.includes('--br');

const ALSO = [/^GET /];
const reads = OPERATIONS.filter((op) => op.kind === 'read').map((op) => new RegExp(`^${op.method} ${op.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`));
const passes = (method, path) => [...ALSO, ...reads].some((rule) => rule.test(`${method} ${path}`));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const packed = new Map();
const pack = (file) => {
  const key = `${file}:${statSync(file).mtimeMs}`;
  if (!packed.has(key)) packed.set(key, gzipSync(readFileSync(file), { level: 6 }));
  return packed.get(key);
};

/* One line to the browser, shared by everything that is on its way. */
let lineFree = 0;
async function send(res, body) {
  if (!bytesPerMs) return res.end(body);
  for (let at = 0; at < body.length; at += 16_384) {
    const piece = body.subarray(at, at + 16_384);
    const now = performance.now();
    lineFree = Math.max(lineFree, now) + piece.length / bytesPerMs;
    if (lineFree - now > 2) await new Promise((go) => setTimeout(go, lineFree - now));
    if (res.destroyed) return;
    res.write(piece);
  }
  res.end();
}
const far = () => (rtt ? new Promise((go) => setTimeout(go, rtt)) : Promise.resolve());

async function onRequest(req, res) {
  const path = new URL(req.url, 'https://x').pathname;
  if (!path.startsWith('/v2/') && path !== '/health') {
    await far();
    const wanted = join(dist, decodeURIComponent(path));
    const file = wanted.startsWith(dist) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : extname(path) ? null : join(dist, 'index.html');
    if (!file) { res.writeHead(404); return res.end(); }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    const head = { 'content-type': type, 'cache-control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (/javascript|css|html|json|svg/.test(type)) {
      const asBr = br && existsSync(`${file}.br`);
      res.writeHead(200, { ...head, 'content-encoding': asBr ? 'br' : 'gzip' });
      return send(res, asBr ? readFileSync(`${file}.br`) : pack(file));
    }
    res.writeHead(200, head);
    return send(res, readFileSync(file));
  }
  const body = [];
  for await (const piece of req) body.push(piece);
  if (!passes(req.method, path)) {
    res.writeHead(403, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { code: 'forbidden', message: 'measuring only reads', requestId: 'perf', retryable: false } }));
  }
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => !name.startsWith(':') && name !== 'connection'));
  headers.host = `127.0.0.1:${port}`;
  if (headers.origin) headers.origin = `http://127.0.0.1:${port}`;
  const ask = http.request({ host: node.hostname, port: node.port, method: req.method, path: req.url, headers }, async (back) => {
    const all = [];
    for await (const piece of back) all.push(piece);
    await far();
    const plain = Buffer.concat(all);
    const out = Object.fromEntries(Object.entries(back.headers).filter(([name]) => !['connection', 'keep-alive', 'transfer-encoding', 'content-length'].includes(name)));
    const small = plain.length < 1_000 || out['content-encoding'];
    if (!res.destroyed) {
      res.writeHead(back.statusCode, small ? out : { ...out, 'content-encoding': 'gzip' });
      await send(res, small ? plain : gzipSync(plain, { level: 5 }));
    }
  });
  ask.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  ask.end(Buffer.concat(body));
}

const keys = mkdtempSync(join(tmpdir(), 'tm8-perf-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(keys, 'k'), '-out', join(keys, 'c')], { stdio: 'ignore' });
const server = http2.createSecureServer({ key: readFileSync(join(keys, 'k')), cert: readFileSync(join(keys, 'c')), allowHTTP1: true }, (req, res) => void onRequest(req, res).catch(() => res.destroy?.()));
rmSync(keys, { recursive: true });
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(Number(node.port), node.hostname, () => {
    const lines = [`GET ${req.url} HTTP/1.1`];
    for (const [name, value] of Object.entries(req.headers)) lines.push(`${name}: ${name === 'host' ? `127.0.0.1:${port}` : name === 'origin' ? `http://127.0.0.1:${port}` : value}`);
    up.write(`${lines.join('\r\n')}\r\n\r\n`);
    up.write(head);
    socket.pipe(up).pipe(socket);
  });
  const stop = () => { up.destroy(); socket.destroy(); };
  up.on('error', stop);
  socket.on('error', stop);
});
server.listen(port, '127.0.0.1', () => console.log(`${dist} on https://127.0.0.1:${port}, node ${node.origin}, ${rtt} ms away, ${bytesPerMs ? `${bytesPerMs / 125} Mbit/s` : 'full speed'}`));
