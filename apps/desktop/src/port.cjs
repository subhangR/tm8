'use strict';
/**
 * The app opens on the same address every time. A browser keeps what it remembers (who is signed in, the open tabs, the
 * look) per address, port included, so a new port at each start was a new, signed-out browser at each start.
 */
const { readFileSync, writeFileSync } = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const fileOf = (dataDir) => path.join(dataDir, 'http-port');

/** The port of last time, or 0 (any) the first time and when another program has taken it. */
function lastPort(dataDir) {
  let port = 0;
  try {
    port = Number(readFileSync(fileOf(dataDir), 'utf8').trim());
  } catch {
    return Promise.resolve(0);
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65_535) return Promise.resolve(0);
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(0));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(port)));
  });
}

function keepPort(dataDir, url) {
  try {
    writeFileSync(fileOf(dataDir), `${new URL(url).port}\n`, { mode: 0o600 });
  } catch {
    // The next start takes any port. It is a comfort, not a condition.
  }
}

module.exports = { keepPort, lastPort };
