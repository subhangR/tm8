'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inheritedEnv, withoutPackageManagerBins } = require('../src/server-env.cjs');

test('drops an agent lane\'s TM8_* identity and keeps ordinary variables', () => {
  const env = inheritedEnv({
    HOME: '/Users/a', TM8_AGENT_TOKEN: 'lane-token', TM8_SESSION_ID: 's', TM8_BASE_URL: 'http://127.0.0.1:1', TM8_DATABASE_URL: 'postgres://x',
  });
  assert.deepEqual(env, { HOME: '/Users/a' });
});

test('keeps the connector OAuth clients set in desktop.env', () => {
  const env = inheritedEnv({
    TM8_MCP_CLIENT_ID_GITHUB: 'id', TM8_MCP_CLIENT_SECRET_GITHUB: 'secret',
    TM8_MCP_CLIENT_ID_FIGMA_API: 'fid', TM8_MCP_CLIENT_SECRET_FIGMA_API: 'fsecret',
    TM8_GOOGLE_OAUTH_CLIENT_ID: 'gid', TM8_MCP_CLIENT_SECRET_GOOGLE: 'gsecret',
  });
  assert.deepEqual(Object.keys(env).sort(), [
    'TM8_GOOGLE_OAUTH_CLIENT_ID', 'TM8_MCP_CLIENT_ID_FIGMA_API', 'TM8_MCP_CLIENT_ID_GITHUB',
    'TM8_MCP_CLIENT_SECRET_FIGMA_API', 'TM8_MCP_CLIENT_SECRET_GITHUB', 'TM8_MCP_CLIENT_SECRET_GOOGLE',
  ]);
});

test('admits no near-miss of those names', () => {
  const env = inheritedEnv({
    TM8_MCP_CLIENT_ID_: 'x', TM8_MCP_CLIENT_ID_github: 'x', TM8_MCP_CLIENT_TOKEN_GITHUB: 'x',
    TM8_MCP_CLIENT_SECRET_GITHUB__X: 'x', TM8_GOOGLE_OAUTH_CLIENT_SECRET: 'x', XTM8_MCP_CLIENT_ID_GITHUB: 'kept',
  });
  assert.deepEqual(env, { XTM8_MCP_CLIENT_ID_GITHUB: 'kept' });
});

test('removes package-manager bin dirs from PATH', () => {
  assert.equal(inheritedEnv({ PATH: '/repo/node_modules/.bin:/opt/homebrew/bin:/node_modules/.bin/:/usr/bin' }).PATH, '/opt/homebrew/bin:/usr/bin');
  assert.equal(withoutPackageManagerBins(undefined), undefined);
});
