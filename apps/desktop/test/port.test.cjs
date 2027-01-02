'use strict';
const assert = require('node:assert/strict');
const { mkdtempSync, writeFileSync } = require('node:fs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { keepPort, lastPort } = require('../src/port.cjs');
const { windowChromeCss } = require('../src/window-chrome.cjs');

const fresh = () => mkdtempSync(path.join(tmpdir(), 'tm8-port-'));
const listen = (port) => new Promise((resolve) => { const s = net.createServer().listen(port, '127.0.0.1', () => resolve(s)); });

test('the first start takes any port, and the next one the same', async () => {
  const dir = fresh();
  assert.equal(await lastPort(dir), 0);
  const held = await listen(0);
  const { port } = held.address();
  keepPort(dir, `http://127.0.0.1:${port}`);
  assert.equal(await lastPort(dir), 0, 'another program has it');
  await new Promise((done) => held.close(done));
  assert.equal(await lastPort(dir), port);
});

test('a file that holds no port is no port', async () => {
  const dir = fresh();
  for (const words of ['', 'x', '80', '70000']) {
    writeFileSync(path.join(dir, 'http-port'), words);
    assert.equal(await lastPort(dir), 0);
  }
});

test('the page is never pushed down, and full screen changes nothing', () => {
  const css = windowChromeCss();
  assert.doesNotMatch(css, /(body|#root|shell-root)[^{]*\{[^}]*padding/);
  for (const rule of css.trim().split('\n')) assert.match(rule, /^html\[data-tm8-window\]/);
});
