import { describe, expect, it } from 'vitest';
import { oauthReturnRedirect } from '../src/http/oauth-return.js';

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
