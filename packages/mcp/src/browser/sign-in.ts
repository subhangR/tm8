/**
 * Signing in, for the simple browser (`browser_login`): fills a saved login into the page's own
 * sign-in form, submits it once, and enters the code a site sends. The agent gives no value and is
 * shown none; every reply here is a fixed sentence plus the site's name.
 *
 * WHERE A PASSWORD MAY GO. Into a visible sign-in form, in the page itself or a frame of the same
 * site, on the https address the login was saved for, when that form sends to the same site. The
 * address is read again right before each value is typed. A page asking for a NEW password, a card or
 * a payment is not a sign-in form.
 *
 * ONE SUBMIT PER CALL. Sites lock accounts that keep failing, so a refused sign-in is reported, never
 * retried here; the server stops a login that failed 3 times in a row.
 */
import type { ElementHandle, Frame, Page } from 'playwright-core';
import { loginSite, maskUsername, siteName } from '@tm8/contract';
import { classifyControl } from './approval.js';
import { SignInRefused, type SignInHost, type SignInLogin } from './simple-host.js';

type Stage = 'username' | 'password' | 'code' | 'new_password' | 'payment' | 'none';
interface Form {
  stage: Stage; frame: Frame;
  username?: ElementHandle; password?: ElementHandle; submit?: ElementHandle;
  /** One field, or the first of four to eight single-character boxes. */
  code?: ElementHandle; boxes: boolean;
  /** Where the form's own markup sends it. Null when scripts handle it. */
  sendsTo: string | null; submitLabel: string;
}

export interface SignInReply { text: string; isError?: boolean; /** The page may have changed: show it to the agent. */ look?: boolean }

export interface SignInDeps {
  page: Page;
  host: SignInHost;
  /** Playwright's trial click: throws when the control is covered or not ready, and does nothing else. */
  ready(handle: ElementHandle): Promise<void>;
  /** From now on this value is cut out of everything the agent is shown. */
  hide(value: string): void;
  signal: AbortSignal;
  /** Links already sent and still open, by kind and site, so a second call waits instead of sending another. */
  links: Map<string, { id: string; until: number }>;
  /** How long one call waits for the person, */
  waitMs?: number;
  /** counted from when it came in: it may have waited for tm8 already. */
  since?: number | undefined;
  /** tm8 has refused the page something meanwhile, so how this ends says nothing about the login. */
  stopped?(): boolean;
}

const WAIT_MS = 240_000;
const reply = (text: string, look = false): SignInReply => ({ text, ...(look ? { look } : {}) });
const refuse = (text: string, look = false): SignInReply => ({ text, isError: true, ...(look ? { look } : {}) });
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Runs IN THE PAGE (self-contained). Finds the sign-in form a person would see, by what its fields
 * and buttons say about themselves. It reads the page and changes nothing.
 */
export function readSignInForm(): Record<string, unknown> {
  const CODE = /one-time-code|\botp\b|one.?time.?(?:code|pass|pin)|(?:verification|security|authentication|authenticator|confirmation|login|sign.?in).?code|\b(?:2fa|mfa|totp)\b|two.?(?:factor|step)|\bpasscode\b|\d.?digit code|enter (?:the |your )?code/;
  const NOT_CODE = /cvv|cvc|card|coupon|promo|gift|voucher|discount|referral|invite|zip|postal|pin.?code|country|dial/;
  // Not "card number" alone: libraries and health services sign people in with one.
  const CARD = /cvv|cvc|\bcc-|card.?(?:holder|expir|security)|\biban\b/;
  const SIGN_IN = /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b|\bsignin\b|\blogon\b/i;
  const SIGN_UP = /\bsign[ -]?up\b|\bregist(?:er|ration)\b|\bcreate (?:an? |your |my )?(?:new |free )?account\b|\bjoin (?:now|free)\b/i;
  const GO = /\b(?:sign|log)[ -]?(?:in|on)\b|\blogin\b|\bcontinue\b|\bnext\b|\bsubmit\b|\bverify\b|\bconfirm\b|\bproceed\b|\bunlock\b/i;
  const OTHER = /google|apple|facebook|microsoft|github|linkedin|twitter|whatsapp|\bsso\b|passkey|\bqr\b|forgot|reset|trouble|help|create|sign[ -]?up|register|\bjoin\b|guest|\bshow\b|\bhide\b|cancel|\bback\b|close|resend|send (?:a |the |me )?(?:new |another )?code|request|another|different|change|\bedit\b|instead|\botp\b/i;

  const fields: HTMLInputElement[] = []; const buttons: HTMLElement[] = []; const headings: string[] = [];
  const roots: Array<Document | ShadowRoot> = [document];
  for (let r = 0; r < roots.length && r < 500; r += 1) {
    for (const el of roots[r]!.querySelectorAll('*')) {
      if (el.shadowRoot) roots.push(el.shadowRoot);
      if (el instanceof HTMLInputElement && !['hidden', 'submit', 'button', 'image', 'reset', 'checkbox', 'radio', 'file', 'range', 'color', 'search'].includes(el.type)) fields.push(el);
      else if (el.matches('button, input[type=submit], input[type=button], input[type=image], [role=button]')) buttons.push(el as HTMLElement);
      else if (/^H[1-3]$/.test(el.tagName) && headings.length < 40) headings.push((el.textContent ?? '').slice(0, 120));
    }
  }
  const visible = (el: HTMLElement, faint = false): boolean => {
    if ((el as HTMLInputElement).disabled || el.closest('[aria-hidden=true], [inert]')) return false;
    const box = el.getBoundingClientRect(); const css = getComputedStyle(el);
    if (box.width < 2 || box.height < 2 || css.visibility !== 'visible' || css.display === 'none') return false;
    // A field moved off the page or made see-through is a trap for form-filling robots.
    if (box.right + scrollX <= 0 || box.bottom + scrollY <= 0) return false;
    if (faint) return true;
    for (let at: Element | null = el; at; at = at.parentElement) if (Number(getComputedStyle(at).opacity) < 0.05) return false;
    return true;
  };
  const says = (el: HTMLInputElement): string => [el.type, el.name, el.id, el.getAttribute('autocomplete'), el.placeholder, el.getAttribute('aria-label'),
    ...[...(el.labels ?? [])].map(label => label.textContent), ...(el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => (id && document.getElementById(id)?.textContent) || '')]
    .join(' ').replace(/\s+/g, ' ').toLowerCase().slice(0, 600);
  const buttonSays = (el: HTMLElement): string => (el.getAttribute('aria-label') || (el as HTMLInputElement).value || el.textContent || el.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  /** The form, or the nearest part of the page around the field that has a button in it. */
  const around = (el: HTMLElement): Element => {
    const form = (el as HTMLInputElement).form; if (form) return form;
    for (let at = el.parentElement; at; at = at.parentElement) if (buttons.some(button => at!.contains(button) && visible(button))) return at;
    return document.body;
  };
  const submitOf = (scope: Element): HTMLElement | null => {
    const near = buttons.filter(button => (scope.contains(button) || (button as HTMLButtonElement).form === scope) && visible(button) && !OTHER.test(buttonSays(button)));
    const native = near.filter(button => (button as HTMLButtonElement).type === 'submit' || (button as HTMLInputElement).type === 'image');
    return native.find(button => GO.test(buttonSays(button))) ?? native[0] ?? near.find(button => GO.test(buttonSays(button))) ?? null;
  };
  const answer = (stage: string, found: Record<string, HTMLElement | null>, extra: Record<string, unknown> = {}): Record<string, unknown> => {
    const at = found.password ?? found.username ?? found.code ?? null;
    const scope = at ? around(at) : null; const submit = scope ? submitOf(scope) : null;
    // getAttribute, not the properties: a field NAMED "action" would answer for the form's own.
    const action = submit?.getAttribute('formaction') ?? (scope instanceof HTMLFormElement ? scope.getAttribute('action') : null);
    let sendsTo: string | null = null;
    if (action) { try { sendsTo = new URL(action, document.baseURI).href; } catch { sendsTo = 'invalid:'; } }
    return { stage, ...found, submit, submitLabel: submit ? buttonSays(submit) : '', sendsTo, boxes: false, ...extra };
  };

  const shown = fields.filter(el => visible(el));
  const boxes = fields.filter(el => visible(el, true) && el.maxLength === 1);
  const code = fields.find(el => visible(el, true) && el.maxLength !== 1 && CODE.test(says(el)) && !NOT_CODE.test(says(el)));
  const passwords = shown.filter(el => el.type === 'password' && el.maxLength !== 1 && el !== code && !CARD.test(says(el)));
  const about = [document.title, location.pathname, ...headings, ...buttons.filter(button => visible(button)).slice(0, 60).map(buttonSays)].join(' \n ');

  if (shown.some(el => CARD.test(says(el)))) return answer('payment', {});
  if (passwords.length > 1) return answer('new_password', {});
  if (passwords.length === 1) {
    const password = passwords[0]!; const scope = around(password); const go = submitOf(scope);
    const signIn = SIGN_IN.test(`${go ? buttonSays(go) : ''} ${headings.join(' ')} ${document.title} ${location.pathname}`);
    if (!signIn && (/new-password/.test(password.autocomplete) || SIGN_UP.test(`${go ? buttonSays(go) : ''} ${headings.join(' ')}`))) return answer('new_password', {});
    const score = (el: HTMLInputElement): number => {
      const text = says(el); if (el.type === 'password' || CODE.test(text) || /search|coupon|promo/.test(text)) return -1;
      return (/username|\bemail\b|webauthn/.test(el.getAttribute('autocomplete') ?? '') ? 8 : 0) + (el.type === 'email' ? 5 : 0)
        + (/user|e-?mail|phone|mobile|log.?in|account|member|customer|identifier|\bid\b/.test(text) ? 4 : 0)
        + (scope.contains(el) ? 4 : 0) + (el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING ? 2 : 0);
    };
    const best = shown.filter(el => el !== password && (!password.form || el.form === password.form)).map(el => ({ el, points: score(el) })).sort((a, b) => b.points - a.points)[0];
    return answer('password', { password, username: best && best.points >= 6 ? best.el : null });
  }
  if (code) return answer('code', { code });
  if (boxes.length >= 4 && boxes.length <= 8 && (CODE.test(about.toLowerCase()) || boxes.some(el => CODE.test(says(el))) || CODE.test((around(boxes[0]!).textContent ?? '').toLowerCase()))) {
    return answer('code', { code: boxes[0]! }, { boxes: true });
  }
  // The first step of a two-step form shows only the username, so the page has to say it is signing in.
  if (SIGN_IN.test(about)) {
    const username = shown.find(el => /username|\bemail\b/.test(el.getAttribute('autocomplete') ?? '')
      || /user.?(?:name|id)|e-?mail|identifier|log.?in|mobile|phone/.test(says(el)));
    if (username && SIGN_IN.test([document.title, location.pathname, location.hash, ...headings, buttonSays(submitOf(around(username)) ?? document.createElement('i'))].join(' '))
      && !/newsletter|subscribe/.test(says(username))) return answer('username', { username });
  }
  return answer('none', {});
}

async function readFrame(frame: Frame): Promise<Form> {
  const found = await frame.evaluateHandle(readSignInForm);
  try {
    const parts = await found.getProperties();
    const element = (name: string): ElementHandle | undefined => parts.get(name)?.asElement() ?? undefined;
    const value = async <T>(name: string): Promise<T> => await parts.get(name)?.jsonValue() as T;
    return { stage: await value<Stage>('stage'), frame, boxes: await value<boolean>('boxes') === true, sendsTo: await value<string | null>('sendsTo') ?? null,
      submitLabel: await value<string>('submitLabel') ?? '', username: element('username'), password: element('password'), submit: element('submit'), code: element('code') };
  } finally { await found.dispose().catch(() => {}); }
}

/** The page's own form first, then one in a frame of the SAME site. `framed`: only another site's frame has one. */
async function readForm(page: Page): Promise<{ form: Form; framed: boolean }> {
  const main = await readFrame(page.mainFrame());
  if (main.stage !== 'none') return { form: main, framed: false };
  const site = loginSite(page.url()); let framed = false;
  for (const frame of page.frames().slice(1, 30)) {
    if (!/^https?:/.test(frame.url())) continue;
    // A hidden or tiny frame is not a form a person could see.
    const box = await (await frame.frameElement().catch(() => null))?.boundingBox().catch(() => null);
    if (!box || box.width < 80 || box.height < 40) continue;
    const inside = await readFrame(frame).catch(() => null);
    if (!inside || !['username', 'password'].includes(inside.stage)) continue;
    if (site !== null && loginSite(frame.url()) === site) return { form: inside, framed: false };
    framed = true;
  }
  return { form: main, framed };
}

/** The form once the page has stopped changing, or as it is when time is up. Null while it will not hold still. */
async function settled(page: Page, done: (form: Form) => boolean, ms: number): Promise<Form | null> {
  const until = Date.now() + ms; let last: Form | null = null; let same = 0;
  while (Date.now() < until) {
    await pause(500);
    // A page between two documents cannot be read, and a blank one is not an answer yet.
    const now = await readForm(page).then(found => found.form).catch(() => null);
    const loaded = now && await page.evaluate(() => document.readyState === 'complete' && document.body !== null && document.body.innerText.trim() !== '').catch(() => false);
    if (!now || !loaded) { same = 0; continue; }
    same = last?.stage === now.stage ? same + 1 : 0; last = now;
    if (same >= 2 && done(now)) return now;
  }
  return last;
}

/** Why this form does not get a login; null when it may. Asked again right before each value is typed. */
function notHere(page: Page, form: Form, site: string): string | null {
  if (loginSite(page.url()) !== site || loginSite(form.frame.url()) !== site) return `The page moved away from ${siteName(site)}, so nothing more was filled in. Take a snapshot to see where it is.`;
  if (form.sendsTo !== null && !form.sendsTo.startsWith('javascript:') && loginSite(form.sendsTo) !== site) {
    const other = loginSite(form.sendsTo);
    return `Not filled in: this form sends the login to ${other ? siteName(other) : 'an address that is not secure'}, not to ${siteName(site)}.${other ? ` Look for a sign-in page on ${siteName(other)} itself.` : ''}`;
  }
  const kind = classifyControl(form.submitLabel);
  if (kind !== null && kind !== 'submit') return 'Not filled in: this button pays, books or checks in. That stays with the person.';
  return null;
}

/** Presses the form's own button, or Enter in the field when it has none. Once. */
async function submit(d: SignInDeps, form: Form, field: ElementHandle): Promise<void> {
  if (form.submit) { await d.ready(form.submit); await form.submit.click({ timeout: 15_000 }); } else await field.press('Enter', { timeout: 15_000 });
}

const linkKey = (kind: 'login' | 'code', site: string): string => `${kind} ${site}`;

/** Sends the person a link, or picks up the one already open, and waits. A string is the reply for "not yet". */
async function askPerson(d: SignInDeps, kind: 'login' | 'code', site: string): Promise<{ login: SignInLogin } | { code: string } | string> {
  const key = linkKey(kind, site); const name = siteName(site); const what = kind === 'login' ? 'add their login' : 'enter the code';
  let link = d.links.get(key);
  if (!link || link.until <= Date.now()) {
    const sent = await d.host.ask(site, kind);
    link = { id: sent.id, until: Date.now() + sent.minutes * 60_000 }; d.links.set(key, link);
  }
  try {
    const answer = await d.host.wait(link.id, d.signal, Math.max(0, Math.min((d.since ?? Date.now()) + (d.waitMs ?? WAIT_MS), link.until) - Date.now()));
    if (answer) { d.links.delete(key); return answer; }
  } catch (error) {
    // Someone else asked in between: the answer is kept for this link until its person asks again. And when nobody
    // has said that the link is over, the person still has it: tm8 went away, or the agent waits no longer.
    if (error instanceof SignInRefused && error.code !== 'asked_since' && error.code !== 'asked_by_outsider') d.links.delete(key);
    if (error instanceof SignInRefused && error.code === 'expired') return `The link to ${what} for ${name} ran out before the person used it. Tell them, and call browser_login again to send a new one.`;
    throw error;
  }
  const minutes = Math.max(1, Math.round((link.until - Date.now()) / 60_000));
  return `The person has a link in their WhatsApp chat to ${what} for ${name}, and has not used it yet. It stays open for about ${minutes} more minute${minutes === 1 ? '' : 's'}. Tell them you are waiting, and call browser_login again when they say it is done. Never ask them to send it in the chat.`;
}

/** Where a person adds a login by hand, for an agent that has no chat to send a link to. */
const addByHand = (site: string, addAt: string | null): string =>
  `There is no saved login for ${siteName(site)}. Ask the person to add one in tm8 under Settings, Secure vault${addAt ? ` (${addAt})` : ''}, with exactly this address: ${site}. Then call browser_login again. Never ask them to send you a password.`;

async function chooseLogin(d: SignInDeps, site: string, chosen: string | undefined): Promise<SignInLogin | string> {
  const { logins, askedBy, canAsk, addAt } = await d.host.find(site);
  const list = (): string => logins.map(login => `- ${login.id}: "${login.label}" (${login.username}${login.mine ? '' : ', shared with the space'})`).join('\n');
  if (chosen !== undefined) {
    const named = logins.filter(login => login.id === chosen || login.label.toLowerCase() === chosen.toLowerCase());
    if (named.length === 1) return d.host.open(named[0]!.id, site);
    if (logins.length > 0) return `No saved login for ${siteName(site)} matches that. These do:\n${list()}`;
  }
  const mine = logins.filter(login => login.mine);
  const only = logins.length === 1 ? logins[0] : mine.length === 1 ? mine[0] : undefined;
  if (only) return d.host.open(only.id, site);
  if (logins.length > 1) return `There are ${logins.length} saved logins for ${siteName(site)}. Ask the person which one to use, then call browser_login with its id as "login":\n${list()}`;
  if (askedBy === 'member') return `The last request came from another member of the space, not from the person this agent works for, so only logins shared with the space are used, and there is none for ${siteName(site)}. Either that person asks, in the group or in a message to this session (what is typed in its terminal does not count), or someone adds a login in tm8 under Settings, Secure vault${addAt ? ` (${addAt})` : ''}, with exactly this address: ${site}, and shares it with the space.`;
  if (!canAsk) return addByHand(site, addAt);
  const answer = await askPerson(d, 'login', site);
  return typeof answer === 'string' ? answer : 'login' in answer ? answer.login : addByHand(site, addAt);
}

type Outcome = 'signed_in' | 'not_signed_in' | 'needs_code' | 'refused';

export async function signIn(d: SignInDeps, chosen?: string): Promise<SignInReply> {
  const site = loginSite(d.page.url());
  if (site === null) return refuse('This page is not a secure (https) website, so no login is used on it.');
  const { form, framed } = await readForm(d.page);
  if (form.stage === 'payment') return refuse('This page asks for card details. Paying stays with the person: use browser_payment.');
  if (form.stage === 'new_password') return refuse('This form asks for a new password: it creates an account or changes a password, and a saved login is not used there. Open the page for signing in to an existing account.');
  if (form.stage === 'none') {
    return refuse(framed ? 'The sign-in form is inside a frame that belongs to another website, so no login is used in it. Look for a link to that site\'s own sign-in page.'
      : 'There is no sign-in form on this page. Open the site\'s sign-in page first (often a "Sign in" or "Log in" button), then call browser_login. If the page already shows an account, you are signed in.');
  }
  // The site is asking for a code by itself, for example after the agent typed a phone number.
  if (form.stage === 'code') return enterCode(d, site, form, undefined);
  const blocked = notHere(d.page, form, site); if (blocked) return refuse(blocked);

  const login = await chooseLogin(d, site, chosen);
  if (typeof login === 'string') return refuse(login);
  d.hide(login.password); d.hide(encodeURIComponent(login.password));
  let outcome: Outcome = 'refused';
  try {
    const result = await fillLogin(d, site, login);
    outcome = result.outcome;
    return result.reply;
  } finally {
    if (login.useId) await d.host.finish(login.useId, d.stopped?.() ? 'refused' : outcome).catch(() => {});
  }
}

async function fillLogin(d: SignInDeps, site: string, login: SignInLogin): Promise<{ outcome: Outcome; reply: SignInReply }> {
  const name = siteName(site); const as = maskUsername(login.username);
  const stop = (text: string): { outcome: Outcome; reply: SignInReply } => ({ outcome: 'refused', reply: refuse(text, true) });
  // Read again: waiting for the person can take minutes, and pages move on.
  let form: Form | null = (await readForm(d.page)).form;
  let blocked = notHere(d.page, form, site); if (blocked) return stop(blocked);
  if (form.username) await form.username.fill(login.username, { timeout: 15_000 });
  if (form.stage === 'username') {
    await submit(d, form, form.username!);
    form = await settled(d.page, now => now.stage !== 'username', 20_000);
    const at = loginSite(d.page.url());
    if (at !== null && at !== site) return stop(`After the username, ${name} moved to ${siteName(at)} to finish signing in. Call browser_login again there: it needs a login saved for ${at}.`);
    if (form?.stage === 'code') return codeAfterLogin(d, site, form, login);
    if (form?.stage !== 'password') return stop(`${name} did not ask for a password after the username. Take a snapshot to read what it says.`);
  }
  if (form.stage !== 'password' || !form.password) return stop(`The sign-in form on ${name} is gone. Take a snapshot to see the page.`);
  blocked = notHere(d.page, form, site); if (blocked) return stop(blocked);
  await form.password.fill(login.password, { timeout: 15_000 });
  // Many forms switch their button on only now.
  const filled = (await readForm(d.page).catch(() => null))?.form;
  if (filled?.stage === 'password' && filled.password) {
    blocked = notHere(d.page, filled, site);
    if (blocked) { await filled.password.fill('', { timeout: 5_000 }).catch(() => {}); return stop(blocked); }
    form = filled;
  }
  await submit(d, form, form.password!);

  const after = await settled(d.page, now => now.stage === 'none' || now.stage === 'code', 15_000);
  if (after?.stage === 'code') return codeAfterLogin(d, site, after, login);
  if (after === null) return stop(`${name} is still loading after the sign-in. Take a snapshot in a moment to see whether it worked.`);
  if (after.stage === 'password' || after.stage === 'username') {
    const at = loginSite(d.page.url());
    if (at !== null && at !== site) return stop(`${name} moved to ${siteName(at)}, which asks for a login of its own. Call browser_login again there if the person wants that.`);
    return { outcome: 'not_signed_in', reply: refuse(`${name} did not accept the sign-in as ${as}: it is still showing the sign-in form. The page below may say why. Tell the person, and do not try again until they have checked the login; repeated failures can lock an account.`, true) };
  }
  return { outcome: 'signed_in', reply: reply(`Signed in to ${name} as ${as}. The sign-in form is gone; the page below shows where you are.`, true) };
}

/** The site wants a second step. The saved two-step key makes the code; otherwise the person enters it. */
async function codeAfterLogin(d: SignInDeps, site: string, form: Form, login: SignInLogin): Promise<{ outcome: Outcome; reply: SignInReply }> {
  if (login.useId) await d.host.finish(login.useId, 'needs_code').catch(() => {});
  const result = await enterCode(d, site, form, login);
  return { outcome: result.isError ? 'needs_code' : 'signed_in', reply: result };
}

async function enterCode(d: SignInDeps, loginAt: string, form: Form, login: SignInLogin | undefined): Promise<SignInReply> {
  const site = loginSite(d.page.url());
  if (site === null) return refuse('This page is not a secure (https) website, so no code is entered on it.', true);
  const name = siteName(site);
  // A bank's approval page asks for a code too, and that code is the payment.
  const text = await d.page.evaluate(() => document.body.innerText.slice(0, 20_000)).catch(() => '');
  if (/\b(?:pay|payment|paying|transaction|purchase|debit(?:ed)?|merchant|3-?d ?secure|order total)\b|(?:₹|\$|€|£|\b(?:inr|usd|aed|eur|gbp|rs)\b\.?) ?\d/i.test(text)) {
    return refuse(`${name} seems to be asking for a code to approve a payment. That stays with the person: they finish it themselves on the site.`);
  }
  let code: string | undefined;
  if (login?.useId && login.hasCodeKey && site === loginAt) code = await d.host.code(login.useId).catch(() => undefined);
  if (code === undefined) {
    if (!(await d.host.find(site)).canAsk) {
      return refuse(`${name} wants the code it sent to the person. There is no WhatsApp chat to ask them through from here, so they need to sign in to ${name} themselves${login ? ', or save its authenticator setup key with the login in tm8 under Settings, Secure vault' : ''}.`, true);
    }
    const answer = await askPerson(d, 'code', site);
    if (typeof answer === 'string') return refuse(answer);
    if (!('code' in answer)) return refuse('The person did not enter a code.');
    code = answer.code;
  }
  d.hide(code);
  const now = (await readForm(d.page)).form;
  if (now.stage !== 'code' || !now.code) return refuse(`${name} is no longer asking for a code. Take a snapshot to see the page.`, true);
  const blocked = notHere(d.page, now, site); if (blocked) return refuse(blocked, true);
  if (now.boxes) { await now.code.click({ timeout: 15_000 }); await d.page.keyboard.type(code, { delay: 40 }); } else await now.code.fill(code, { timeout: 15_000 });
  // Many sites go on by themselves once the last digit is in; pressing the button too would send it twice.
  const alone = await settled(d.page, form_ => form_.stage !== 'code', 4_000);
  if (alone === null || alone.stage === 'code') {
    const still = (await readForm(d.page).catch(() => null))?.form;
    if (still?.stage === 'code' && still.code && !notHere(d.page, still, site)) await submit(d, still, still.code);
  }
  const after = await settled(d.page, form_ => form_.stage !== 'code', 12_000);
  if (after === null || after.stage === 'code') return refuse(`${name} did not accept the code, or is still checking it. The page below may say why. Codes run out quickly: call browser_login again to ask for a new one.`, true);
  if (after.stage === 'password' || after.stage === 'username') return refuse(`${name} went back to its sign-in form after the code. The page below may say why.`, true);
  return reply(login ? `Signed in to ${name} as ${maskUsername(login.username)}, with the code it asked for. The page below shows where you are.`
    : `The code was entered on ${name}. The page below shows where you are.`, true);
}

/** `browser_add_login`: a link for a site the agent is not on yet. Does not wait. */
export async function addLogin(host: SignInHost, typed: string): Promise<SignInReply> {
  const site = loginSite(typed);
  if (site === null) return refuse('That is not a website address. Give the address of the page where the person signs in, for example https://account.example.com.');
  const { canAsk, addAt } = await host.find(site);
  if (!canAsk) return refuse(addByHand(site, addAt).replace(/^There is no saved login for [^.]+(?:\.[^. ]+)*\. /, ''));
  const { minutes } = await host.ask(site, 'login');
  return reply(`The person got a link in their WhatsApp chat to add their login for ${siteName(site)}. It works for ${minutes} minutes. Once they say it is done, open the site and call browser_login. A login works only on its exact address, so if signing in happens on another one, browser_login asks for that one there.`);
}
