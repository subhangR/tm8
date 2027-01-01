import { describe, expect, it } from 'vitest';
import { oauthReturnForShell, oauthReturnRedirect } from '../src/http/oauth-return.js';

describe('an app sign-in that returns to the server address', () => {
  it('goes on to the web page that finishes the connection, with the same query', () => {
    expect(oauthReturnRedirect('GET', new URL('https://tm8.sh/v2/mcp/oauth/callback?code=c&state=s'))).toBe('/mcp/oauth/callback?code=c&state=s');
    expect(oauthReturnRedirect('HEAD', new URL('https://tm8.sh/v2/mcp/oauth/callback'))).toBe('/mcp/oauth/callback');
  });
  it('leaves the real operation and every other path alone', () => {
    expect(oauthReturnRedirect('POST', new URL('https://tm8.sh/v2/mcp/oauth/callback'))).toBeNull();
    expect(oauthReturnRedirect('GET', new URL('https://tm8.sh/mcp/oauth/callback?code=c'))).toBeNull();
    expect(oauthReturnRedirect('GET', new URL('https://tm8.sh/v2/mcp/oauth/callbacks'))).toBeNull();
  });
});

describe('the return of a sign-in on the desktop', () => {
  const at = (path: string) => new URL(path, 'http://127.0.0.1:1');
  it('goes to the shell with its query, and the page the shell loads stays the app\'s', () => {
    expect(oauthReturnForShell('GET', at('/mcp/oauth/callback?code=1&state=2'))).toBe('?code=1&state=2');
    expect(oauthReturnForShell('GET', at('/mcp/oauth/callback?code=1&state=2&tm8_shell=1'))).toBeNull();
    expect(oauthReturnForShell('POST', at('/mcp/oauth/callback?code=1'))).toBeNull();
    expect(oauthReturnForShell('GET', at('/'))).toBeNull();
  });
});
