'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { finishUrl, isSignInWindow, mayOpenOutside, stateOf } = require('../src/sign-in.cjs');

const APP = 'http://127.0.0.1:50127/';

test('only the blank sign-in window may open inside the app', () => {
  assert.equal(isSignInWindow({ url: 'about:blank', frameName: 'tm8-mcp-oauth' }), true);
  assert.equal(isSignInWindow({ url: 'about:blank', frameName: '' }), false);
  assert.equal(isSignInWindow({ url: 'https://example.com', frameName: 'tm8-mcp-oauth' }), false);
});

test('only web and mail addresses leave the app', () => {
  for (const url of ['https://a.example', 'http://a.example', 'mailto:a@b.example']) assert.equal(mayOpenOutside(url), true);
  for (const url of ['about:blank', 'file:///etc/hosts', 'javascript:1', 'x']) assert.equal(mayOpenOutside(url), false);
});

test('an answer is taken only for the sign-in that waits for it', () => {
  const state = stateOf('https://id.example/authorize?state=abc&client_id=1');
  assert.equal(finishUrl(APP, '?code=1%2F2&state=abc', state), `${APP}mcp/oauth/callback?code=1%2F2&state=abc&tm8_shell=1`);
  assert.equal(finishUrl(APP, '?code=1&state=other', state), null);
  assert.equal(finishUrl(APP, '?code=1', null), null);
  assert.equal(finishUrl(APP, undefined, state), null);
});
