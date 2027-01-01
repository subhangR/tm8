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

/** On the address the desktop shell loads itself, so that one request gets the app's page. */
export const OAUTH_RETURN_SHELL_PARAM = 'tm8_shell';

/**
 * On the desktop a sign-in happens in the person's own browser, which has no tm8 session. Its return
 * is handed to the shell, and the browser gets this page instead of the app's sign-in.
 */
export function oauthReturnForShell(method: string, url: URL): string | null {
  if (method !== 'GET' || url.pathname !== OAUTH_RETURN_PAGE_PATH) return null;
  return url.searchParams.has(OAUTH_RETURN_SHELL_PARAM) ? null : url.search;
}

export const OAUTH_RETURN_SHELL_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Back to tm8</title><style>body{font:16px/1.5 system-ui;display:grid;place-content:center;min-height:90vh;text-align:center;color-scheme:light dark}</style>
<h1>Go back to tm8</h1><p>The app is finishing the connection. You can close this tab.</p></html>`;
