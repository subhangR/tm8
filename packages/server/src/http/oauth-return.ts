/**
 * An app's sign-in returns the browser to `/mcp/oauth/callback`, a page of the web app, which then
 * finishes the connection. Some providers still hold the server's own address for it,
 * `/v2/mcp/oauth/callback`, and that answered 404 (ten times in a week on production), so the person
 * saw an error and the app never connected. Send those browsers to the page, with the same query.
 */
export const OAUTH_RETURN_API_PATH = '/v2/mcp/oauth/callback';
export const OAUTH_RETURN_PAGE_PATH = '/mcp/oauth/callback';

export function oauthReturnRedirect(method: string, url: URL): string | null {
  if ((method !== 'GET' && method !== 'HEAD') || url.pathname !== OAUTH_RETURN_API_PATH) return null;
  return `${OAUTH_RETURN_PAGE_PATH}${url.search}`;
}
