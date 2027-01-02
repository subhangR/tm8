'use strict';
/**
 * Connecting an app (Gmail, Notion, ...) from the desktop.
 *
 * The page opens a blank window named `tm8-mcp-oauth`, points it at the provider and waits for it to report back. Here
 * that window stays hidden, and the provider opens in the person's own browser: they are signed in there already, and
 * Google refuses a sign-in inside an app's window. The browser comes back to this server, which passes the answer to the
 * shell, and the hidden window finishes on tm8's own page as a popup does on the web.
 */
const CALLBACK_PATH = '/mcp/oauth/callback';
const WINDOW_NAME = 'tm8-mcp-oauth';

const parse = (url) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};

const isSignInWindow = ({ url, frameName }) => frameName === WINDOW_NAME && url === 'about:blank';

/** Only a web or mail address may leave the app. */
const mayOpenOutside = (url) => ['https:', 'http:', 'mailto:'].includes(parse(url)?.protocol);

/** The `state` of an address the browser was sent to; only an answer that carries the same one is ours. */
const stateOf = (url) => parse(url)?.searchParams.get('state') ?? null;

/** Where the hidden window finishes, or null when the answer is not for the sign-in that is waiting. */
function finishUrl(appUrl, search, waitingState) {
  const query = new URLSearchParams(typeof search === 'string' ? search : '');
  if (!waitingState || query.get('state') !== waitingState) return null;
  query.set('tm8_shell', '1');
  return `${new URL(appUrl).origin}${CALLBACK_PATH}?${query}`;
}

module.exports = { finishUrl, isSignInWindow, mayOpenOutside, stateOf };
