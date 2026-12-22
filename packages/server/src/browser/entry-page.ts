/**
 * `/browser-input`: where a one-time link from an agent opens. One small page, on a phone more often
 * than not, for three things: a login for a site, the code a site sent, or one private value.
 *
 * The link's secret is in the fragment. The page reads it, takes it out of the address bar and the
 * history, and sends it only in the body of its own requests. It loads nothing from anywhere else,
 * and the CSP names the hash of the one script and the one stylesheet, so nothing added to it runs.
 *
 * AHEAD OF THE STATIC HANDLER (http/server.ts) and OUTSIDE THE SERVICE WORKER (tm8-ui
 * pwa/service-worker.js). Both answer an address they do not know with the app, which is how every
 * one of these links opened tm8 instead of this page until 2026-12.
 */
import { createHash } from 'node:crypto';

const style = `
:root{color-scheme:light dark;--ink:#16181d;--soft:#5b616e;--line:#d5d9e0;--paper:#fff;--wash:#f3f5f8;--go:#1f5eff;--on:#fff;--bad:#b3261e;--good:#17663a}
@media (prefers-color-scheme:dark){:root{--ink:#eceef2;--soft:#a3a9b6;--line:#3a3f4a;--paper:#16181d;--wash:#1f222a;--go:#7ea2ff;--on:#0c1020;--bad:#ff9d94;--good:#7fd6a3}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:28rem;margin:0 auto;padding:2rem 1.25rem 3rem}
h1{font-size:1.4rem;line-height:1.3;margin:0 0 .5rem}p{margin:0 0 1rem}.soft{color:var(--soft);font-size:.925rem}
.site{display:block;margin:0 0 1.25rem;padding:.75rem 1rem;border-radius:.6rem;background:var(--wash);font-weight:600;overflow-wrap:anywhere}
.site small{display:block;color:var(--soft);font-weight:400}
label{display:block;margin:0 0 .3rem;font-weight:600}.row{position:relative;margin:0 0 1rem}
input{width:100%;min-height:3rem;padding:.6rem .8rem;border:1px solid var(--line);border-radius:.6rem;background:var(--paper);color:var(--ink);font:inherit}
input:focus-visible,button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid var(--go);outline-offset:2px}
#password{padding-right:4.75rem}
button,.button{display:block;width:100%;min-height:3rem;margin:0 0 .75rem;padding:.6rem 1rem;border:1px solid var(--go);border-radius:.6rem;background:var(--go);color:var(--on);font:inherit;font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
button.quiet{background:transparent;color:var(--ink);border-color:var(--line)}button:disabled{opacity:.55;cursor:default}
#show{position:absolute;right:.25rem;top:.25rem;width:auto;min-height:2.5rem;margin:0;padding:.25rem .75rem;border:0;background:transparent;color:var(--go)}
details{margin:0 0 1.25rem}summary{cursor:pointer;padding:.5rem 0;font-weight:600}
#problem{color:var(--bad);font-weight:600}#problem:empty{display:none}#done{color:var(--good);font-weight:600}
`;

const script = `
(() => {
  const secret = location.hash.slice(1);
  history.replaceState(null, '', '/browser-input');
  const el = (id) => document.getElementById(id);
  const screens = ['loading', 'sign-in', 'login', 'code', 'field', 'over'];
  const show = (name) => { for (const id of screens) el(id).hidden = id !== name; };
  /** Said next to what it is about: under the field it names, else above the form's button, else at the end. */
  const problem = (text, form, field) => {
    const place = el('problem');
    if (field) field.closest('.row').after(place); else if (form) form.querySelector('button[type=submit]').before(place); else document.querySelector('main').append(place);
    place.textContent = text || '';
  };
  const over = (title, text) => { show('over'); problem(''); el('over-title').textContent = title; el('done').textContent = text; };
  let kind = '';

  async function call(path, body) {
    const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json', 'x-tm8-client':'browser-private-entry' }, body: JSON.stringify(Object.assign({ id: secret }, body)) });
    const answer = await response.json().catch(() => ({}));
    if (response.ok) return answer;
    throw Object.assign(new Error(typeof answer.message === 'string' ? answer.message : 'That did not work. Try again.'), { code: answer.error, field: answer.field });
  }

  const LATER = ['sign_in', 'wrong_person', 'wrong_space'];
  async function open() {
    if (!secret) return over('This link is not complete', 'Open the whole link from your WhatsApp chat.');
    try {
      const asked = await call('/browser-input/describe', {});
      kind = asked.kind;
      for (const slot of document.querySelectorAll('[data-site]')) slot.textContent = asked.site || '';
      problem(''); show(kind);
      const first = el(kind).querySelector('input'); if (first) first.focus();
    } catch (error) {
      if (LATER.includes(error.code)) { show('sign-in'); problem(error.code === 'sign_in' ? '' : error.message); return; }
      if (error.code === 'expired') return over('This link is no longer open', error.message);
      show('sign-in'); problem('tm8 did not answer. Check your connection, then continue.');
    }
  }

  // Coming back from signing in to tm8 in another tab continues on its own.
  const again = () => { if (document.visibilityState === 'visible' && !el('sign-in').hidden) open(); };
  document.addEventListener('visibilitychange', again); addEventListener('focus', again);
  el('continue').onclick = () => open();
  el('show').onclick = () => {
    const hidden = el('password').type === 'password';
    el('password').type = hidden ? 'text' : 'password'; el('show').textContent = hidden ? 'Hide' : 'Show';
    el('show').setAttribute('aria-pressed', String(hidden));
  };

  async function send(form, path, body, finished) {
    const buttons = form.querySelectorAll('button');
    problem(''); for (const button of buttons) button.disabled = true;
    try {
      const answer = await call(path, body);
      for (const input of form.querySelectorAll('input')) input.value = '';
      finished(answer);
    } catch (error) {
      if (LATER.includes(error.code)) { show('sign-in'); problem(error.message); return; }
      if (error.code === 'expired' || error.code === 'agent_gone') { over('This link is no longer open', error.message); return; }
      const field = error.field && el({ codeKey: 'code-key', code: 'site-code' }[error.field] || error.field);
      problem(error.code === undefined ? 'tm8 did not answer, so nothing was saved. Try again.' : error.message, form, field);
      if (field) field.focus();
    } finally { for (const button of buttons) button.disabled = false; }
  }

  el('login').onsubmit = (event) => {
    event.preventDefault();
    const save = !event.submitter || event.submitter.id !== 'once';
    void send(el('login'), '/browser-input/submit', { login: { username: el('username').value, password: el('password').value, codeKey: save ? el('code-key').value : '', save } }, (answer) => {
      if (answer.saved) over('Saved', answer.agentWaiting ? 'Your agent is signing in now. You can go back to WhatsApp.' : 'Go back to WhatsApp and tell your agent to continue.');
      else over('Sent', 'Your agent is signing in now. Nothing was saved. You can go back to WhatsApp.');
    });
  };
  el('code').onsubmit = (event) => { event.preventDefault(); void send(el('code'), '/browser-input/submit', { code: el('site-code').value }, () => over('Sent', 'Your agent is finishing the sign-in. You can go back to WhatsApp.')); };
  el('field').onsubmit = (event) => { event.preventDefault(); void send(el('field'), '/browser-input/submit', { value: el('value').value }, () => over('Sent', 'Your agent continues on its own. Nothing was saved. You can go back to WhatsApp.')); };
  void open();
})();
`;

// `off` and the two vendor hints: a password manager would otherwise offer the person's tm8 password
// here, or save the other site's password as tm8's.
const PRIVATE = 'autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore';

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>tm8: private entry</title><style>${style}</style></head>
<body><main>
<section id="loading"><h1>One moment</h1><p class="soft">Opening your link.</p></section>

<section id="sign-in" hidden>
<h1>Sign in to tm8 first</h1>
<p>So that only you can use this link, tm8 needs to know it is you. Sign in, then come back to this page. It continues on its own.</p>
<a class="button" href="/" target="_blank" rel="noopener">Sign in to tm8</a>
<button type="button" class="quiet" id="continue">I am signed in, continue</button>
</section>

<form id="login" autocomplete="off" novalidate hidden>
<h1>Add your login for <span data-site></span></h1>
<p class="soft">Your agent fills it in for you. The password is not shown to it, or in any chat.</p>
<p class="site"><span data-site></span><small>It is only ever filled in on this address. If you do not know this site, close this page.</small></p>
<div class="row"><label for="username">Username, email or phone number</label><input id="username" type="text" maxlength="320" ${PRIVATE}></div>
<label for="password">Password</label><div class="row"><input id="password" type="password" maxlength="1024" ${PRIVATE}><button type="button" id="show" aria-controls="password" aria-pressed="false">Show</button></div>
<details><summary>The site also asks for a code from an authenticator app</summary>
<p class="soft">Paste the setup key the site shows when you turn two-step sign-in on. Your agent can then sign in without asking you for a code. If the site texts you codes, leave this empty.</p>
<div class="row"><label for="code-key">Setup key</label><input id="code-key" type="text" maxlength="1024" ${PRIVATE}></div></details>
<button type="submit" id="save">Save and sign in</button>
<button type="submit" id="once" class="quiet">Use once, don't save</button>
<p class="soft">Your saved logins are in tm8, under Settings, Secure vault. You can delete them there. For your safety, do not save your main email or bank login.</p>
</form>

<form id="code" autocomplete="off" novalidate hidden>
<h1>Enter the code from <span data-site></span></h1>
<p class="soft">The site sent it to your phone or email. It is used once and not saved.</p>
<div class="row"><label for="site-code">Code</label><input id="site-code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="20"></div>
<button type="submit">Send to my agent</button>
</form>

<form id="field" autocomplete="off" novalidate hidden>
<h1>Private browser entry</h1>
<p class="soft">Enter only the value your agent asked for. It goes straight into the site's form. It is used once, and not saved or shown in any chat.</p>
<div class="row"><label for="value">Private value</label><input id="value" type="password" maxlength="4096" ${PRIVATE}></div>
<button type="submit">Use once and continue</button>
</form>

<section id="over" hidden><h1 id="over-title"></h1><p id="done" role="status"></p></section>
<p id="problem" role="alert"></p>
<noscript><p>This page needs JavaScript. Open the link in your phone's own browser.</p></noscript>
</main><script>${script}</script></body></html>
`;

const hash = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/** On every answer the private-entry route gives, the JSON ones included. */
export const ENTRY_HEADERS: Readonly<Record<string, string>> = {
  'cache-control': 'no-store, max-age=0', pragma: 'no-cache', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy': `default-src 'none'; script-src ${hash(script)}; style-src ${hash(style)}; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
};
export const ENTRY_PAGE: string = html;
