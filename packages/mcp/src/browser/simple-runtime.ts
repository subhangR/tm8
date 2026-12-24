/**
 * Per-session local browser. The guard owns approvals; this transport never accepts secrets.
 *
 * FULL MODE (owner decision 2026-12-07). Website JavaScript RUNS and the agent fills and submits
 * ordinary forms freely, with no per-submit approval: the previous script-less, GET-only browser
 * loaded script-rendered pages (the e-Arrival form) blank, so the capability was unusable.
 * What did NOT change, and must not:
 *  - every request, of every method and resource type, is still checked against
 *    `checkPublicDestination` and the authenticated requester host before it leaves;
 *  - private fields (passport/ID, card, password, OTP) are still entered only through the
 *    authenticated no-save handoff, and a page that took one is masked whole from then on;
 *  - paying, checking out, booking and checking in are still not agent actions: `browser_payment`
 *    delivers a merchant link and the user completes payment in their own browser;
 *  - Chromium keeps its sandbox, a fresh empty profile per child, no downloads and no secrets.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { chromium, type BrowserContext, type ElementHandle } from 'playwright-core';
import { privateChatValue, privateValueShape, paymentPrompt, type GatedKind } from '@tm8/contract';
import {readPaymentCheckout} from './payment-page.js';
import { resolvePublicAddresses, type HostResolver } from '@tm8/integrations';
import { classifyControl } from './approval.js';
import { SignInRefused, type SimpleBrowserHost } from './simple-host.js';
import { addLogin, signIn, type SignInDeps } from './sign-in.js';
import { BrowserGuard, type BrowserGuardOptions, type McpToolResult, type UpstreamMcp } from './guard.js';
import { checkUrl, type BrowserTaskPolicy } from './policy.js';
import { NoAnswer, type OpenCall } from '../patient.js';

export interface SimpleBrowserRuntimeOptions {
  env: NodeJS.ProcessEnv;
  binding: { ownerId: string; sessionId: string; taskId?: string };
  recorder: BrowserGuardOptions['recorder'];
  verifier?: BrowserGuardOptions['verifier'];
  /** Authenticated host; production CLI requires it. Tests may supply a trusted fake. */
  host?: SimpleBrowserHost;
  executablePath?: string;
  /** Normal headed Chrome on the node's virtual display (TM8_BROWSER_HEADED). Same flags, same guard. */
  headed?: boolean;
  /** Trusted host seam for deterministic tests; not part of the model's tools. */
  launch?: typeof chromium.launchPersistentContext;
  resolve?: HostResolver;
}
const INPUTS = 'input, textarea, select, [contenteditable]';
/**
 * Interactive ARIA widgets are controls too: a date picker's days (role=checkbox/gridcell/option),
 * tabs, menu items, radios and switches were invisible to the agent, so no date could be picked on
 * Booking.com (found live, 2026-12-11). They pass the same private-label and money checks as buttons.
 */
const CONTROLS = 'a, button, input, textarea, select, [contenteditable], [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="gridcell"][tabindex], [role="treeitem"], [role="combobox"]';
const PRIVATE_FIELD = /(?:password|passwd|passcode|passport|national.?id|aadhaar|aadhar|social.?security|ssn|credit.?card|debit.?card|card.?number|card.?holder|card.?name|card.?expir|cc-|cvv|cvc|one.?time|verification.?code|security.?code|\botp\b|\bpin\b)/i;
// Private page labels are conservative: suppress even when the value lacks chat punctuation.
/**
 * Labels, titles and pop-up text are private only when they show a private VALUE. A word such as
 * "password" or "credit card" in a label is not a secret, and hiding it hid ordinary sites.
 */
const privatePageContent=(text:string)=>privateArg(text);
/** A field the agent may not type into: secret by its attributes or by its label. */
const privateField=(meta:{sensitive:boolean;name:string})=>meta.sensitive||PRIVATE_FIELD.test(meta.name)||privateArg(meta.name);
/**
 * Page TEXT is prose, not field names: the short codes need word boundaries there, or "Show less"
 * followed by a reviewer called "Natasha" reads as "ssN" and blanks the whole page (found live on
 * Booking.com, 2026-12-11). Field names and labels keep PRIVATE_FIELD's substring match ("user_ssn").
 */
const PRIVATE_TEXT=/(?:password|passwd|passcode|passport|national.?id|aadhaar|aadhar|social.?security|\bssn\b|credit.?card|debit.?card|card.?number|card.?holder|card.?name|card.?expir|\bcvv\b|\bcvc\b|one.?time|verification.?code|security.?code|\botp\b|\bpin\b)/i;
/** Luhn checksum: a 13-19 digit run that fails it cannot be a payment card number. */
function luhn(digits: string): boolean {
  let sum=0;
  for(let i=0;i<digits.length;i++){let d=Number(digits[digits.length-1-i]);if(i%2===1){d*=2;if(d>9)d-=9;}sum+=d;}
  return sum%10===0;
}
/** A card-shaped number: 13-19 digits, issuer prefix 2-6, Luhn-valid, and not an ISBN-13 (978/979). */
const cardNumber=(part:string)=>(part.match(/\b(?:\d[ -]?){12,18}\d\b/g)??[]).some(run=>{
  const digits=run.replace(/\D/g,'');
  return /^[2-6]/.test(digits)&&!(digits.length===13&&/^97[89]/.test(digits))&&luhn(digits);
});
/**
 * A value the agent sends (URL query value, typed text, chosen option) is private when its shape
 * says so on its own: a labelled secret, a passport/PAN id, or a Luhn-valid card number. A bare
 * number is not: the field (`meta.sensitive`, private label) or the query key decides that.
 */
const privateArg=(value:string)=>privateValueShape(value)||cardNumber(value);
/**
 * A private VALUE is judged per text node, and a bare number only counts NEXT TO a private label.
 *
 * Found live after deploy (2026-12-16, en.wikipedia.org/wiki/Chromium): `privateChatValue` reads
 * any text node that is just 4-10 digits as a one-time code, so a year ("1797"), a price ("1299")
 * or a count blanked the whole page AND the whole screenshot. Agents then truthfully reported
 * that they could not browse. A public page's number is public; a code is private because of the
 * label beside it ("Your one-time code" / "482913"), or because the node says so itself
 * ("OTP: 482913"). Card-shaped numbers stay private on their own, but only when they could
 * actually be a card (Luhn, issuer prefix), so ISBNs and order ids do not blank a page.
 * A private WORD alone ("Enter your password", "HDFC Credit Card offer") no longer blanks a page
 * either: it names a field, it is not a secret. The fields themselves are masked in every
 * screenshot, refused for typing, and filled only through the no-save handoff, after which the
 * page is masked whole.
 */
const BARE_CODE=/^\s*\d(?:[ -]?\d){3,9}\s*$/;
const privatePageText=(page:{text:string;parts:string[]})=>page.parts.some((part,i)=>cardNumber(part)
  ||(privateValueShape(part)&&/\d/.test(part))
  ||(BARE_CODE.test(part)&&page.parts.slice(Math.max(0,i-2),i).some(label=>PRIVATE_TEXT.test(label))));
/**
 * Bot walls. A site that refuses automated browsers serves a challenge page, and without a plain
 * notice the agent read it as an empty or broken page and told the user it "cannot browse". The
 * agent cannot solve a CAPTCHA (that would be evading the site's control); it says so and offers
 * another site or the public link instead.
 */
const BOT_WALL_TEXT=/\b(?:verify (?:that )?you(?: are|'re) (?:a )?human|are you (?:a )?(?:robot|human)|i'?m not a robot|unusual traffic|automated (?:queries|requests|access|traffic)|captcha|just a moment\.{0,3}|checking (?:if the site connection is secure|your browser)|access denied|request (?:was )?blocked|attention required|pardon our interruption|press (?:&|and) hold)\b/i;
/** A title that IS a challenge page, not one that mentions a word: "Just a moment...", "Access Denied". */
const BOT_WALL_TITLE=/^\s*(?:just a moment\.{0,3}|attention required!?(?: \| cloudflare)?|access denied|pardon our interruption|are you a (?:robot|human)\??|verify(?:ing)? you are human|security check|request blocked|captcha|robot check)\s*$/i;
const BOT_WALL_FRAMES='iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha-delivery"], iframe[src*="arkoselabs"]';
export const BOT_WALL_NOTICE='- Notice: this site appears to block automated browsers (CAPTCHA or bot check). Do not try to solve or get around it. Tell the user plainly that this site blocks the browser, and suggest another site with the same information or the public link for them to open themselves.';
/** A challenge page is short: a long article that merely mentions "captcha" is not a wall. */
const botWall=(title:string,text:string,frames:number)=>{
  // Ordinary pages embed an invisible reCAPTCHA badge for their forms (volunteers.ae, dm.gov.ae):
  // a challenge frame or challenge words only mean a wall when the page has little else on it.
  const short=text.replace(/\s+/g,' ').trim().length<1500;
  return BOT_WALL_TITLE.test(title)||(short&&(frames>0||BOT_WALL_TEXT.test(text)));
};
/** Visible page prose: inputs, scripts and styles removed; text nodes kept apart for value checks. */
const PAGE_TEXT=(body:HTMLElement)=>{
  const copy=body.cloneNode(true) as HTMLElement;
  for(const element of copy.querySelectorAll('input,textarea,select,[contenteditable],script,style,noscript,template,iframe'))element.remove();
  const parts:string[]=[];const walker=document.createTreeWalker(copy,NodeFilter.SHOW_TEXT);
  for(let node=walker.nextNode();node&&parts.length<20000;node=walker.nextNode()){const value=(node.textContent??'').trim();if(value)parts.push(value.slice(0,200));}
  return {text:(copy.textContent??'').slice(0,50000),parts};
};
/**
 * The control kinds an agent may activate on its own (owner decision 2026-12-07: forms are
 * submitted freely). Everything else `classifyControl` recognises -- pay, checkout, book,
 * check_in -- stays with the payment-link flow and is refused here and again in the guard.
 */
/** Thrown by the trial-click check: the control could not be acted on and NOTHING was done. */
class NotActionable extends Error { constructor(readonly cover?:string){super();} }
const NOT_ACTIONABLE='Not done: that control is covered (often by a sign-in or cookie pop-up) or not ready yet. Nothing was clicked or typed. Take a snapshot, close the pop-up (for example a Dismiss, Close or Accept button), then retry.';
const FREE_KINDS: readonly GatedKind[] = ['submit'];
const MONEY_REFUSAL = 'read_only: Paying, checking out, booking and checking in are not agent actions. Use browser_payment: it asks the original requester in chat and delivers the merchant link so they pay in their own browser. Ordinary form submission is allowed.';
/** Tools the authenticated host takes part in, with the arguments each accepts. None accepts a private value. */
const HOST_TOOLS:Record<string,readonly string[]>={browser_secure_input:['target'],browser_payment:['action'],browser_login:['login'],browser_add_login:['site']};
const SIGN_IN_TOOLS=[
  {name:'browser_login',description:'Sign in to the website this browser is on, with the login the person saved in tm8. Open the site\'s sign-in page, then call this: it fills in and submits the form, and enters the code a site sends (also after you typed a phone number yourself). You never see the password or the code. With no saved login, the person gets a link in their WhatsApp chat to add one and this waits for them. "login" is only for choosing when the answer lists several.',inputSchema:{type:'object' as const,properties:{login:{type:'string',description:'The id of one of the listed logins.'}}}},
  {name:'browser_add_login',description:'Send the person a link to save their login for a website, when they ask to add one or before you need it. Does not wait. Never ask for a password in the chat.',inputSchema:{type:'object' as const,properties:{site:{type:'string',description:'The address of the page where the person signs in, for example https://account.example.com'}},required:['site']}},
];
const names = ['browser_navigate','browser_snapshot','browser_click','browser_type','browser_select_option','browser_press_key','browser_take_screenshot','browser_close'];
/**
 * Every refusal used to read "private fields require a secure no-save handoff", whatever the cause,
 * so neither the agent nor the user could tell a blocked site from a stale ref or a safety refusal
 * (found live, 2026-12-11). Reasons are fixed strings plus, for a load failure, Chromium's net::ERR
 * code only: never page text, URLs or values.
 */
const REASON={
  // Neutral on purpose: this is the fallback for ANY unexpected error. It used to say "private
  // fields require a secure no-save handoff", so a crash on omanair.com read as a privacy refusal.
  generic:'Not done: the browser could not complete that action. Take a snapshot and try again once, or try another site.',
  destination:'Refused: that address is not on the public internet or failed the safety check. Nothing was opened.',
  dns:'Not opened: that site name does not exist or could not be found (DNS). Check the spelling, or search for the official site address. Nothing was opened.',
  notText:'Not done: that element is not a text field. Take a snapshot and pick the field itself.',
  key:'Not done: that key is not allowed here. Without a target only Escape, Tab, arrows, Home, End, PageUp, PageDown, Backspace and Delete are sent; use browser_click or Enter on a field for anything that activates a control.',
  privateValue:'Refused: that field or value looks private (password, card, ID, OTP). Nothing was typed. Ask the user to use the secure no-save link (browser_secure_input).',
  stale:'Not done: that element reference is stale or no longer visible. Take a new snapshot and use the new ref.',
} as const;
const failure = (reason:string=REASON.generic): McpToolResult => ({ isError:true,content:[{type:'text',text:reason}] });
const loadFailure=(code:string)=>failure(`The site did not load (${code}). ${/HTTP2_PROTOCOL|CONNECTION_(RESET|CLOSED|REFUSED)|BLOCKED|ACCESS_DENIED/.test(code)?'This site appears to block automated browsers; do not retry repeatedly. Try another site, or send the user the link to open themselves.':'Check the address or try again once.'}`);
/** target() refusal: the ref no longer points at a visible, connected element. */
class StaleRef extends Error {}
const unavailable = (text: string): McpToolResult => ({isError:true,content:[{type:'text',text}]});
/** What the agent reads when it was tm8, and not the site. */
const TM8={
  away:'tm8 does not answer; it may be restarting. Nothing was done, and the browser is as it was. Call this again later.',
  went:'tm8 went away in the middle of this; it may be restarting. Neither the site nor a login is at fault. Take a snapshot to see where the page is, then call this again.',
  stopped:'tm8 stopped the page in the middle of this. It may have restarted. The site is not at fault, and what it has done by then is not known: look there before you do this again.',
} as const;

/** Report known launch categories without reflecting Chromium's private arguments or logs. */
function launchFailure(error: unknown): string {
  if(error instanceof NoAnswer)return TM8.away;
  const message=error instanceof Error?error.message:'';
  if(message==='Browser requester/restart host refused')return 'Browser unavailable: authenticated requester/restart host refused. No page was opened. Use the public merchant page while an operator reviews the WhatsApp requester binding.';
  const reason=/executable.*(?:doesn.t exist|does not exist|not found)|ENOENT/i.test(message)
    ? 'Chromium executable is missing'
    : /error while loading shared libraries|missing dependencies|Host system is missing/i.test(message)
      ? 'Chromium system libraries are missing'
      : /sandbox|user.?namespace|operation not permitted|EPERM/i.test(message)
        ? 'Chromium sandbox/user namespaces are blocked'
        : 'Chromium launch failed (cause not identified)';
  return `Browser unavailable: ${reason}. No page was opened. Open the requested public site in your own browser; an operator must restore the browser prerequisite.`;
}

const SECRET_KEY=/(?:token|session|sid$|auth|key|sig|secret|code|state|nonce|ticket|jwt|password|otp)/i;
/**
 * The page URL the agent is shown. Origin-only made navigation impossible to verify (Booking.com
 * dropping dates, 2026-12-16); the full URL can carry tokens. So: path and query are shown, and a
 * value is replaced by [hidden] when its key names a secret or a token, when it is long and opaque,
 * or when it is private by shape. The fragment is dropped. A private page shows its origin only.
 */
export function shownUrl(raw: string, privatePage = false): string {
  let url: URL; try { url = new URL(raw); } catch { return '[unreadable URL]'; }
  if (privatePage || !/^https?:$/.test(url.protocol)) return `${url.origin}/`;
    // Opaque = long, and mixes letters with digits: a token. "Bangalore_Electricity_Supply_Company" is not.
  const hide=(value:string)=>privateArg(value)||(/^[A-Za-z0-9_\-.~%+/=]{32,}$/.test(value)&&/\d/.test(value)&&/[A-Za-z]/.test(value));
  const path=url.pathname.split('/').map(segment=>{let d=segment;try{d=decodeURIComponent(segment);}catch{}return hide(d)?'[hidden]':segment;}).join('/');
  const query=[...url.searchParams].map(([key,value])=>`${encodeURIComponent(key)}=${PRIVATE_FIELD.test(key)||SECRET_KEY.test(key)||hide(value)?'[hidden]':encodeURIComponent(value)}`).join('&');
  return `${url.origin}${path}${query?`?${query}`:''}`;
}
/** Why a destination was refused: DNS (no such site) is not the same as a private address. */
export async function destinationRefusal(raw: string, policy: BrowserTaskPolicy, resolve?: HostResolver): Promise<string|null> {
  if (raw === 'about:blank') return null;
  if (!checkUrl(raw,policy).ok) return REASON.destination;
  try { await resolvePublicAddresses(new URL(raw), resolve ? {resolve} : {}); return null; }
  catch (error) { return error instanceof Error && 'reason' in error && error.reason === 'dns' ? REASON.dns : REASON.destination; }
}
/** DNS preflight is best effort: Chromium resolves again, so this is not network isolation. */
export async function checkPublicDestination(raw: string, policy: BrowserTaskPolicy, resolve?: HostResolver): Promise<boolean> {
  if (raw === 'about:blank') return true;
  if (!checkUrl(raw,policy).ok) return false;
  try { await resolvePublicAddresses(new URL(raw), resolve ? {resolve} : {}); return true; } catch { return false; }
}
const MIN_SCRUB=3;
/** Inputs whose value is page-defined, not typed: never a user secret, so never a scrub term. */
const NON_TEXT_INPUTS=new Set(['checkbox','radio','hidden','submit','button','reset','image','range','color','file']);
/** The decoded query values of the page's URL: the agent sent them, so a field showing one is not a secret. */
export function queryValues(raw: string): string[] {
  try { return [...new URL(raw).searchParams.values()].map(value=>value.trim()).filter(Boolean).slice(0,100); } catch { return []; }
}
/**
 * Runs IN THE PAGE (self-contained). Marks, with `mark`, the fields a screenshot must mask: any
 * field whose type, name, id, autocomplete, aria-label, placeholder or label names a secret
 * (password, card, CVV, OTP, passport, national id…), and any text field or editable region holding
 * a value the agent did not type or send in the URL (a person's or the page's prefilled details).
 * Checkboxes, radios, buttons, empty fields, ordinary dropdowns and the agent's own search text stay
 * visible. Open shadow roots are walked, as the CSS locator it replaces did. Returns the count.
 */
export function markPrivateFields(args:{mark:string;inputs:string;nonText:string[];sensitive:string;agent:string[]}): number {
  const secret=new RegExp(args.sensitive,'i');
  const agent=new Set(args.agent.map(value=>value.trim()));
  const roots:Array<Document|ShadowRoot>=[document];
  let count=0;
  for(let r=0;r<roots.length&&r<1000;r++){
    const all=roots[r]!.querySelectorAll('*');
    for(let i=0;i<all.length&&i<200000;i++){
      const element=all[i]!;
      if(element.shadowRoot)roots.push(element.shadowRoot);
      if(!element.matches(args.inputs))continue;
      const type=(element.getAttribute('type')||'').toLowerCase();
      const labels=element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement||element instanceof HTMLSelectElement
        ? [...(element.labels??[])].map(label=>label.textContent||'').join(' ') : '';
      const attrs=[type,element.getAttribute('name'),element.id,element.getAttribute('autocomplete'),element.getAttribute('aria-label'),
        element.getAttribute('placeholder'),labels].join(' ');
      const sensitive=type==='password'||secret.test(attrs);
      let mask=sensitive;
      if(!mask&&!(element instanceof HTMLSelectElement)&&!(element instanceof HTMLInputElement&&args.nonText.includes(type))){
        const value=(element instanceof HTMLInputElement||element instanceof HTMLTextAreaElement?element.value:element.textContent||'').trim();
        mask=value!==''&&!agent.has(value);
      }
      if(mask){element.setAttribute(args.mark,'');count++;}
    }
  }
  return count;
}
/** Runs IN THE PAGE: how many fields still carry the mark (open shadow roots included). */
export function countMarked(mark:string): number {
  const roots:Array<Document|ShadowRoot>=[document];let count=0;
  for(let r=0;r<roots.length&&r<1000;r++){
    const all=roots[r]!.querySelectorAll('*');
    for(let i=0;i<all.length&&i<200000;i++){const element=all[i]!;if(element.shadowRoot)roots.push(element.shadowRoot);if(element.hasAttribute(mark))count++;}
  }
  return count;
}
/** Runs IN THE PAGE: removes the mark again so the page is left as it was. */
export function unmarkFields(mark:string): void {
  const roots:Array<Document|ShadowRoot>=[document];
  for(let r=0;r<roots.length&&r<1000;r++){
    const all=roots[r]!.querySelectorAll('*');
    for(let i=0;i<all.length&&i<200000;i++){const element=all[i]!;if(element.shadowRoot)roots.push(element.shadowRoot);element.removeAttribute(mark);}
  }
}
function clean(raw: string, values: readonly string[]): string {
  let text=raw;
  // Values shorter than MIN_SCRUB characters are not scrubbed: a page's checkbox default "on" or a
  // select's "en" would otherwise be cut out of every word that contains it ("Champi[input hidden]ship").
  // Private fields never reach here as plain values: they go through the no-save handoff.
  for(const value of [...values].filter(v=>v.length>=MIN_SCRUB).sort((a,b)=>b.length-a.length)) text=text.split(value).join('[input hidden]');
  return text.replace(/\b(?:\d[ -]?){12,18}\d\b/g,run=>cardNumber(run)?'[private details hidden]':run)
    .replace(/\b(?:password|passport(?: number)?|cvv|cvc|otp|verification code)\s*(?:is|:|=)\s*\S+/gi,'[private details hidden]');
}
interface Meta { connected:boolean; visible:boolean; role:string; name:string; sensitive:boolean; input:boolean; submit:boolean }
async function metadata(handle: ElementHandle): Promise<Meta> {
  return handle.evaluate(element=>{
    const el=element as HTMLElement;
    const tag=el.tagName.toLowerCase();
    const type=el.getAttribute('type')?.toLowerCase()??'';
    const input=['input','textarea','select'].includes(tag)||el.isContentEditable;
    const labelled=(el.getAttribute('aria-labelledby')??'').split(/\s+/).map(id=>el.ownerDocument.getElementById(id)?.textContent??'').join(' ');
    const labels='labels' in el ? Array.from((el as HTMLInputElement).labels??[]).map(label=>label.textContent??'').join(' ') : '';
    let name=el.getAttribute('aria-label')||labelled||labels||el.getAttribute('placeholder')||(!input?el.textContent:'')||el.getAttribute('title')||'';
    const nativeSubmit=type==='submit'||(tag==='button'&&type!=='button'&&type!=='reset'&&'form' in el&&Boolean((el as HTMLButtonElement).form));
    const form='form' in el?(el as HTMLButtonElement).form:null;
    const searchForm=form?.getAttribute('role')==='search'||Boolean(form?.querySelector('input[type=search]'));
    if(nativeSubmit&&!searchForm)name=`${name} (submit)`;
    const attrs=[type,el.getAttribute('name'),el.id,el.getAttribute('autocomplete'),name].join(' ');
    // Only a FIELD can hold a secret. A button or link that merely mentions one ("Bank offer on
    // HDFC Credit Card", "Forgot password?") is ordinary page chrome (Amazon.in, 2026-12-16).
    // "ssn" needs a non-letter on both sides: "businessName" and "className" are not SSNs.
    const sensitive=type==='password'||input&&/(?:password|passwd|passcode|passport|national.?id|aadhaar|aadhar|social.?security|(?:^|[^a-z])ssn(?:[^a-z]|$)|credit.?card|debit.?card|card.?number|card.?holder|card.?name|card.?expir|cc-|cvv|cvc|one.?time|verification.?code|security.?code|\botp\b|\bpin\b)/i.test(attrs);
    const role=el.getAttribute('role')||(tag==='a'?'link':tag==='button'||type==='submit'||type==='button'?'button':tag==='select'?'combobox':type==='search'?'searchbox':type==='checkbox'||type==='radio'?type:input?'textbox':'generic');
    return {connected:el.isConnected,visible:el.getClientRects().length>0,role,name:name.trim().slice(0,500),sensitive,input,submit:nativeSubmit};
  });
}

export type SimpleBrowserRuntime=UpstreamMcp&{close():Promise<void>;isClosed():boolean};
export async function createSimpleBrowserRuntime(options: SimpleBrowserRuntimeOptions): Promise<SimpleBrowserRuntime> {
  if(options.env.TM8_BROWSER_SIMPLE!=='1'||!options.binding.ownerId||!options.binding.sessionId
    ||(options.executablePath&&!isAbsolute(options.executablePath))) throw new Error('Simple browser disabled or unavailable: TM8_BROWSER_SIMPLE=1 and authenticated session configuration are required. Open the public site in your own browser.');
  const taskId=options.binding.taskId??options.binding.sessionId;
  const policy:BrowserTaskPolicy={taskId,allowedHosts:[],publicWeb:true};
  let context:BrowserContext|undefined;
  let profile:string|undefined;
  let closed=false;
  let closing:Promise<void>|undefined;
  let tail=Promise.resolve();
  const refs=new Map<string,ElementHandle>();
  let nextRef=1;
  const abort=new AbortController();
  let privatePending=false;
  let privatePage=false;
  let started=false;
  /** A call of the agent is under way, and tm8 has allowed it. */
  let allowed=false;
  /** Since then tm8 has refused the page something. */
  let stopped=false;
  let payment:{id:string;url:string;released?:boolean}|undefined;
  const typedValues=new Set<string>();
  /** Passwords and codes this browser typed for the person. Never shown to the agent, whatever the page does with them. */
  const secrets=new Set<string>();
  const signInLinks:SignInDeps['links']=new Map();
  const active=()=>!closed&&options.env.TM8_BROWSER_SIMPLE==='1';
  const close=()=>{
    if(closing)return closing;
    closed=true;abort.abort();
    closing=(async()=>{
      let failed=false;
      try{await context?.close();}catch{failed=true;}
      try{if(profile)await rm(profile,{recursive:true,force:true});}catch{failed=true;}
      refs.clear();typedValues.clear();secrets.clear();
      try{if(started)await options.host?.finish();}catch{failed=true;}
      if(failed)throw new Error('Simple browser cleanup unavailable');
    })();
    return closing;
  };
  try {
    try{await options.host?.start();started=true;}catch(error){throw error instanceof NoAnswer?error:new Error('Browser requester/restart host refused');}
    profile=await mkdtemp(join(tmpdir(),'tm8-simple-browser-'));
    context=await (options.launch??chromium.launchPersistentContext.bind(chromium))(profile,{
      executablePath:options.executablePath??chromium.executablePath(),
      headless:options.headed!==true,chromiumSandbox:true,javaScriptEnabled:true,
      acceptDownloads:false,serviceWorkers:'block',permissions:[],ignoreHTTPSErrors:false,
      // Headed Chrome needs the X display; it is passed only when headed and only as a validated local ":N".
      env:{PATH:process.env.PATH??'/usr/bin:/bin',HOME:profile,...(options.headed===true&&/^:\d{1,4}$/.test(process.env.DISPLAY??'')?{DISPLAY:process.env.DISPLAY!}:{})},
      args:['--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    const owned=context;
    // Scripts, XHR/fetch and form POSTs are allowed; the DESTINATION check is not. Every request,
    // whatever its method or resource type, still has to be a public internet address (no
    // loopback, private, CGNAT, link-local or cloud-metadata host) and the requester binding
    // still has to hold. A script-rendered page fires hundreds of these, so the per-request
    // authorization is memoised for a second rather than becoming a loopback request storm;
    // every TOOL call re-authorizes unconditionally, so a revoked requester is caught there.
    //
    // While tm8 is away, its yes to the call that is under way still holds: what the page asks for
    // would fail otherwise, and that looks like a fault of the site, or of the login that was just
    // typed. Between two calls of the agent, no answer is no leave.
    let asked:{at:number;answer:Promise<boolean|undefined>}|undefined;
    const authorizeRequest=async()=>{
      if(!options.host)return true;
      const now=Date.now();
      if(!asked||now-asked.at>1000)asked={at:now,answer:options.host.authorize().catch(error=>error instanceof NoAnswer?undefined:false)};
      const answer=await asked.answer;
      if(answer===false&&allowed)stopped=true;
      return answer??allowed;
    };
    await owned.route('**/*',async route=>{
      try{if(active()&&await authorizeRequest()&&await checkPublicDestination(route.request().url(),policy,options.resolve))await route.continue();else await route.abort();}catch{await route.abort().catch(()=>{});}
    });
    await owned.routeWebSocket('**/*',route=>route.close());
    const page=owned.pages()[0]??await owned.newPage();
    /**
     * One tab only, still. But a link that opens a NEW tab (target=_blank: Booking.com's hotel cards)
     * used to be lost: the tab was closed and the agent stayed where it was. Its address is now kept,
     * the tab closed, and the click that opened it continues in the agent's own tab after the same
     * public-destination check (found live, 2026-12-11).
     */
    let popup:Promise<string|undefined>|undefined;
    owned.on('page',other=>{
      if(other===page)return;
      popup=(async()=>{
        // A new tab starts at about:blank; its real address exists once its first navigation commits.
        try{await other.waitForURL(url=>url.href!=='about:blank',{waitUntil:'commit',timeout:5000}).catch(()=>{});const url=other.url();return url&&url!=='about:blank'?url:undefined;}
        finally{await other.close().catch(()=>{});}
      })();
    });
    /**
     * A plain link that opens another tab is followed in this tab instead: same address, same
     * public-destination check, no second tab (deterministic; the popup event can arrive late).
     */
    const newTabHref=async(handle:ElementHandle)=>handle.evaluate(el=>{
      const a=(el as Element).closest('a');const target=a?.getAttribute('target')??'';
      return a&&target&&!['_self','_top','_parent'].includes(target)&&/^https?:/i.test((a as HTMLAnchorElement).href)?(a as HTMLAnchorElement).href:'';
    }).catch(()=>'');
    const followPopup=async()=>{
      const pending=popup;popup=undefined;
      const url=pending?await pending:undefined;
      if(url&&await checkPublicDestination(url,policy,options.resolve)){refs.clear();await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});await settle();}
    };
    page.on('download',download=>{void download.cancel().catch(()=>{});});
    page.on('dialog',dialog=>{void dialog.dismiss().catch(()=>{});});
    page.on('filechooser',()=>{void close().catch(()=>{});});
    const destination=async()=>active()&&await checkPublicDestination(page.url(),policy,options.resolve);
    /**
     * JS runs now, so a page's controls may appear only after its scripts have. Give them a
     * bounded chance before observing. Best effort by construction: every failure is swallowed
     * here so a quiet page never reaches the caller's timeout path, and the snapshot that
     * follows -- not this wait -- is what the agent is told.
     */
    const settle=async()=>{
      for(const state of ['domcontentloaded','networkidle'] as const){
        try{await page.waitForLoadState(state,{timeout:5000});}catch{}
      }
    };
    /**
     * Actionability first, with Playwright's TRIAL click: it waits for the control to be visible,
     * stable and not covered, and performs NO click. A timeout here means nothing happened (typically
     * a sign-in or cookie pop-up over the page), so it is reported as retryable and the browser stays
     * open. Only a timeout during the real action, whose outcome is unknown, still disposes of it.
     */
    const ready=async(handle:ElementHandle)=>{
      try{await handle.click({trial:true,timeout:8000});}
      catch(error){
        if(!(error instanceof Error&&error.name==='TimeoutError'))throw error;
        // Name what sits on top of the control, so the agent knows what to close. Only a short visible
        // label is read, and it goes through the same private-label check as every control name.
        const cover=await handle.evaluate(el=>{
          const r=(el as Element).getBoundingClientRect();const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
          if(!top||(el as Element).contains(top))return '';
          const box=top.closest('[role=dialog],[aria-modal=true],[role=alertdialog],[role=listbox],[role=grid],[aria-label]')??top;
          return (box.getAttribute('aria-label')||box.getAttribute('title')||(box.textContent??'')).replace(/\s+/g,' ').trim().slice(0,60);
        }).catch(()=>'');
        throw new NotActionable(cover&&!privatePageContent(cover)?cover:undefined);
      }
    };
    const target=async(raw:unknown)=>{
      if(typeof raw!=='string'||!/^e\d+$/.test(raw))throw new StaleRef();
      const handle=refs.get(raw);if(!handle)throw new StaleRef();
      const meta=await metadata(handle);if(!meta.connected||!meta.visible)throw new StaleRef();
      return {handle,meta};
    };
    const observations=async()=>{
      // Values are used only for scrubbing, never included in observations or step arguments.
      // Only a SENSITIVE field's value is a scrub term (password, card, OTP, ID by type, name, id or
      // autocomplete). A site's own prefilled "Dubai" in its search box is not a secret, and scrubbing
      // it put 58 "[input hidden]" on one Agoda results page (2026-12-16).
      const values=await page.locator(INPUTS).evaluateAll((elements,args:{nonText:string[];sensitive:string})=>elements.map(element=>{
        const field=element as HTMLInputElement;
        const attrs=[field.type,field.getAttribute('name'),field.id,field.getAttribute('autocomplete'),field.getAttribute('aria-label')].join(' ');
        if(field.type!=='password'&&!new RegExp(args.sensitive,'i').test(attrs))return '';
        return element instanceof HTMLInputElement ? (args.nonText.includes(element.type.toLowerCase()) ? '' : element.value)
          : element instanceof HTMLTextAreaElement||element instanceof HTMLSelectElement ? element.value : element.textContent??'';}),{nonText:[...NON_TEXT_INPUTS],sensitive:PRIVATE_FIELD.source});
      if(values.length>1000||values.some(value=>value.length>65536))throw new Error();
      // What the agent typed came from the agent: hiding it from the agent's own snapshot only
      // turned a search results page into "[input hidden]" everywhere (Wikipedia "Chromium",
      // 2026-12-16). Private values never arrive here as typing: browser_type refuses them and
      // they go through the no-save handoff, which masks the page whole. Values the page or a
      // person put in a field are still scrubbed. Screenshots mask every private or prefilled field (markPrivateFields).
      const hidden=[...values.filter(value=>!typedValues.has(value)),...secrets];
      const pageText=await page.locator('body').evaluate(PAGE_TEXT);const text=pageText.text;
      const previous:Array<[string,ElementHandle]>=[];
      for(const [ref,handle]of refs){try{if((await metadata(handle)).connected)previous.push([ref,handle]);}catch{}}
      const handles=(await page.locator(CONTROLS).elementHandles()).slice(0,300);
      const current=new Map<string,ElementHandle>();
      const lines:string[]=[];
      for(const handle of handles){
        const meta=await metadata(handle);if(!meta.connected||!meta.visible)continue;
        const index=await handle.evaluate((element,old)=>old.findIndex(other=>other===element),previous.map(([,old])=>old));
        const ref=index<0?`e${nextRef++}`:previous[index]![0];
        current.set(ref,index<0?handle:previous[index]![1]);
        const label=privatePage?'[private page control]':meta.sensitive?'Private input (secure handoff required)':privatePageContent(meta.name)?'[private label hidden]':clean(meta.name,hidden);
        lines.push(`- ${meta.role} ${JSON.stringify(label)} [ref=${ref}]`);
      }
      refs.clear();for(const [ref,handle]of current)refs.set(ref,handle);
      const retained=new Set(current.values());
      for(const handle of new Set([...previous.map(([,handle])=>handle),...handles]))if(!retained.has(handle))await handle.dispose().catch(()=>{});
      const safeUrl=new URL(page.url());
      const title=await page.title();
      let frames=0;try{frames=Number(await page.locator(BOT_WALL_FRAMES).count())||0;}catch{}
      const wall=botWall(title,text,frames)?`${BOT_WALL_NOTICE}\n`:'';
      return {content:[{type:'text',text:`${wall}- Page URL: ${clean(shownUrl(safeUrl.href,privatePage),[...secrets])}\n- Page Title: ${privatePage||privatePageContent(title)?'[private title hidden]':clean(title,hidden)}\n### Snapshot\n\`\`\`yaml\n- document ${JSON.stringify(privatePage||privatePageText(pageText)?'[private page content hidden]':clean(text,hidden))}\n${lines.join('\n')}\n\`\`\``}]};
    };
    const upstream:UpstreamMcp={
      async listTools(){return names.map(name=>({name,description:'Local sandboxed browser with website JavaScript enabled: open public sites, fill forms and submit them freely, no per-action approval. Private fields (passport/ID, card, password, OTP) require the authenticated no-save handoff. Paying, checking out and booking are not agent actions: use browser_payment.',inputSchema:{type:'object' as const,properties:name==='browser_navigate'?{url:{type:'string'}}:name==='browser_type'?{target:{type:'string'},text:{type:'string'},submit:{type:'boolean'}}:name==='browser_select_option'?{target:{type:'string'},values:{type:'array',items:{type:'string'}}}:name==='browser_press_key'?{target:{type:'string'},key:{type:'string'}}:name==='browser_click'?{target:{type:'string'}}:{}}}));},
      async callTool(name,args){
        try{
          if(!active())return failure();
          if(name==='browser_close'){await close();return{content:[]};}
          if(name==='browser_navigate'){
            if(typeof args.url!=='string')return failure(REASON.destination);
            const refused=await destinationRefusal(args.url,policy,options.resolve);if(refused)return failure(refused);
            refs.clear();
            // Loading a page has no side effect, so ONE retry on a transient network error is safe.
            // Sites that refuse automated browsers (HTTP/2 resets, blocks) are not retried.
            try{await page.goto(args.url,{waitUntil:'domcontentloaded',timeout:30000});}
            catch(error){
              if(!(error instanceof Error&&/net::ERR_(TIMED_OUT|NETWORK_CHANGED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|EMPTY_RESPONSE)/.test(error.message)))throw error;
              await page.goto(args.url,{waitUntil:'domcontentloaded',timeout:30000});
            }
            await settle();
          }else if(!await destination())return failure(REASON.destination);
          if(name==='browser_click'){const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name))return failure(REASON.privateValue);// A new-tab link is followed by address, not clicked, so a pop-up over it does not matter.
            const href=await newTabHref(handle);
            if(href){if(!await checkPublicDestination(href,policy,options.resolve))return failure(REASON.destination);refs.clear();await page.goto(href,{waitUntil:'domcontentloaded',timeout:30000});await settle();}
            else{await ready(handle);await handle.click({timeout:15000});await settle();await followPopup();}}
          if(name==='browser_type'){
            const {handle,meta}=await target(args.target);if(typeof args.text!=='string')return failure();if(!meta.input)return failure(REASON.notText);if(privateField(meta)||privateArg(args.text))return failure(REASON.privateValue);
            typedValues.add(args.text);await ready(handle);await handle.fill(args.text,{timeout:15000});if(args.submit===true){await handle.press('Enter',{timeout:15000});await settle();}
          }
          if(name==='browser_select_option'){
            const {handle,meta}=await target(args.target);if(!Array.isArray(args.values))return failure();if(privateField(meta)||!args.values.every(v=>typeof v==='string'&&!privateArg(v)))return failure(REASON.privateValue);
            for(const value of args.values)typedValues.add(value as string);await handle.selectOption(args.values as string[],{timeout:15000});
          }
          if(name==='browser_press_key'&&(args.target===undefined||args.target==='')){
            // No target: the key goes to whatever has focus (closing a pop-up with Escape, moving
            // with Tab or arrows). Enter and Space are refused here: they activate a control that
            // was never read, which is how a pay button could be pressed unclassified.
            if(typeof args.key!=='string'||!/^(Tab|Shift\+Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Backspace|Delete)$/.test(args.key))return failure(REASON.key);
            if(await page.evaluate(()=>{const el=document.activeElement as HTMLInputElement|null;return Boolean(el&&(el.type==='password'||/password|otp|one.?time|cvv|cvc|card/i.test([el.name,el.id,el.autocomplete].join(' '))));}).catch(()=>true))return failure(REASON.privateValue);
            await page.keyboard.press(args.key);await settle();
          }else if(name==='browser_press_key'){
            const {handle,meta}=await target(args.target);if(meta.sensitive||privatePageContent(meta.name)||typeof args.key!=='string'||!/^((Control|Meta|Alt|Shift)\+)*(Enter|Tab|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Backspace|Delete|Space)$/.test(args.key)
              ||(args.key.endsWith('Enter')&&args.key!=='Enter')||(args.key.endsWith('Space')&&meta.role==='button'))return failure();
            await handle.press(args.key,{timeout:15000});await settle();
          }
          if(!await destination())return failure(REASON.destination);
          if(name==='browser_take_screenshot'){
            // Judge the page by its visible text, as the snapshot does: script, style and template source
            // often mention "password" or "otp" and used to blank the whole screenshot of ordinary pages.
            const pageText=await page.locator('body').evaluate(PAGE_TEXT);
            const whole=privatePage||privatePageText(pageText)||[...secrets].some(value=>value.length>=MIN_SCRUB&&pageText.text.includes(value));
            // Only the fields that could hold a private value are masked (found live 2026-12-16: every
            // input was painted over, so Booking.com's and Amazon.in's search boxes and filter checkboxes
            // were magenta and the screenshot could not show what the agent had searched for).
            let mark=whole?'':`data-tm8-mask-${randomBytes(6).toString('hex')}`;
            const before=page.url();
            let marked=0;
            // If the fields cannot be judged, every field is masked, as before: never fewer.
            if(mark)try{marked=await page.evaluate(markPrivateFields,{mark,inputs:INPUTS,nonText:[...NON_TEXT_INPUTS],sensitive:PRIVATE_FIELD.source,
              agent:[...typedValues,...queryValues(before)]});}catch{mark='';}
            let shot:Buffer;
            try{
              shot=await page.screenshot({type:'png',mask:[page.locator(whole?'body':mark?`[${mark}]`:INPUTS)]});
              // If the page moved or re-rendered its fields meanwhile, the marks may be gone: never send
              // that frame; mask every field instead, as before.
              if(mark&&(page.url()!==before||await page.evaluate(countMarked,mark).catch(()=>-1)!==marked))
                shot=await page.screenshot({type:'png',mask:[page.locator(INPUTS)]});
            }finally{if(mark)await page.evaluate(unmarkFields,mark).catch(()=>{});}
            // A filename can only be supplied internally by BrowserGuard, never the model.
            let screenshotPath:string|undefined;
            if(typeof args.filename==='string'&&/^\/out\/steps\/step-\d+\.png$/.test(args.filename)){
              const {writeFile}=await import('node:fs/promises');screenshotPath=join(options.recorder.dir,'steps',args.filename.split('/').pop()!);await writeFile(screenshotPath,shot);
            }
            return {content:[{type:'image',data:shot.toString('base64'),mimeType:'image/png'},...(screenshotPath?[{type:'text' as const,text:`Masked screenshot file: ${screenshotPath}`}]:[])]};
          }
          return await observations();
        }catch(error){
          if(error instanceof NotActionable)return unavailable(error.cover?`${NOT_ACTIONABLE} It is covered by: "${clean(error.cover,[])}".`:NOT_ACTIONABLE);
          if(error instanceof Error&&error.name==='TimeoutError'&&name==='browser_navigate'){
            // Loading a page has no side effect, so a slow site fails THIS navigation only. It used
            // to close the browser and delete its profile (bescom, u.ae, globalvillage.ae, 2026-12-16).
            // Bounded: mid-navigation the page may have no context to evaluate in, and an
            // unbounded stop() hung the whole call. If it cannot stop, reset to a blank page.
            const bounded=(work:Promise<unknown>)=>Promise.race([work.then(()=>true,()=>false),new Promise<boolean>(done=>setTimeout(()=>done(false),3000))]);
            const stopped=await bounded((async()=>page.evaluate(()=>window.stop()))());
            if(!stopped)await bounded((async()=>page.goto('about:blank',{waitUntil:'commit',timeout:3000}))());
            return unavailable(`The site did not finish loading within 30 seconds. The browser is still open${stopped?'; take a snapshot to see what did load':''}. Try once more later, or use another site.`);
          }
          if(error instanceof Error&&error.name==='TimeoutError'){
            let cleanup='The disposable browser was closed and its profile deleted.';
            try{await close();}catch{cleanup='Browser cleanup failed; an operator must check the disposable process and profile.';}
            return unavailable(`Browser action timed out. ${cleanup} Completion of any action is unknown; check the site before retrying. Open the public site in your own browser.`);
          }
          if(error instanceof StaleRef)return failure(REASON.stale);
          const code=error instanceof Error?/net::ERR_[A-Z0-9_]+/.exec(error.message)?.[0]:undefined;
          if(code)return loadFailure(code);
          return failure();
        }
      },
    };
    const guard=new BrowserGuard({readOnly:true,freeKinds:FREE_KINDS,policy,upstream,recorder:options.recorder,...(options.verifier?{verifier:options.verifier}:{}),strictTargets:true,redactUrls:true,screenshots:true});
    const keys:Record<string,readonly string[]>={browser_navigate:['url'],browser_snapshot:[],browser_click:['target','approval'],browser_type:['target','text','submit','approval'],browser_select_option:['target','values'],browser_press_key:['target','key','approval'],browser_take_screenshot:[],browser_close:[]};
    return {
      async listTools(){return [...await guard.listTools(),{name:'browser_payment',description:'Payment-link checkout v1: review asks the original requester in chat; handoff waits for the trusted approval, rechecks the live final total and releases the link once; receipt waits up to five minutes through user checkout/challenges, reloads read-only and returns confirmation plus masked screenshot. No card/CVV/OTP or approval values accepted. User completes payment and challenges on the merchant page.',inputSchema:{type:'object' as const,properties:{action:{type:'string',enum:['review','handoff','receipt']}},required:['action']}},{name:'browser_secure_input',description:'Request a one-time authenticated no-save link for a private field. Never pass its value. Resume occurs after the trusted callback; unavailable hosts refuse.',inputSchema:{type:'object' as const,properties:{target:{type:'string'}},required:['target']}},...SIGN_IN_TOOLS];},
      callTool(name,args,call){
        const run=tail.then(async()=>{
          try{
            if(!active()||(!names.includes(name)&&!Object.hasOwn(HOST_TOOLS,name))||Object.keys(args).some(key=>!(HOST_TOOLS[name]??keys[name]!).includes(key)))return failure();
            if(options.host){
              // This is where a call waits while tm8 restarts. By the end of that the agent may have asked again: then nothing begins.
              const may=await options.host.authorize(call).catch(error=>{if(error instanceof NoAnswer)return undefined;throw error;});
              if(call?.givenUp.aborted)return failure();
              if(may===undefined)return unavailable(TM8.away);
              if(!may){await close();return unavailable('Only the authenticated browser requester may drive this task. The disposable browser was closed.');}
              allowed=true;
            }
            if(privatePending&&name!=='browser_close')return unavailable('Private handoff is pending. Only the trusted submission callback can resume this browser.');
            if(privatePage&&name==='browser_click')return unavailable('read_only: Controls on a private page cannot be activated. Finish on the merchant page.');
            if(name==='browser_payment'){
              try {
                const host=options.host;
                if(!host?.openPayment||!host.releasePayment||!host.paymentReceipt)throw new Error('Payment blocked: requester chat approval host is unavailable. No payment was submitted.');
                if(privatePage)throw new Error('Payment blocked: private browser entry cannot be used for payments. Use the merchant payment link in your own browser.');
                if(!['review','handoff','receipt'].includes(String(args.action)))throw new Error('Payment blocked: choose review, handoff or receipt.');
                if(!await destination())throw new Error('Payment blocked: public merchant destination unavailable.');
                const pause=()=>new Promise<void>((resolve,reject)=>{
                  if(abort.signal.aborted)return reject(new Error('Browser closed'));
                  const cancel=()=>{clearTimeout(timer);reject(new Error('Browser closed'));};
                  const timer=setTimeout(()=>{abort.signal.removeEventListener('abort',cancel);resolve();},1000);
                  abort.signal.addEventListener('abort',cancel,{once:true});
                });
                const refresh=async()=>{
                  if(!active()||!payment)throw new Error('Payment blocked: no reviewed checkout in this browser. Obtain fresh approval; verify any previous payment before retrying.');
                  if(page.url()!==payment.url){payment=undefined;throw new Error('Payment blocked: checkout URL changed; stop and ask again.');}
                  // Refresh the checkout immediately before each handoff/receipt check, with a
                  // plain navigation under the existing route guard. The agent never submits on a
                  // checkout: the only thing that leaves here is the merchant link to the user.
                  await page.goto(payment.url,{waitUntil:'domcontentloaded',timeout:30000});
                  if(page.url()!==payment.url||!await destination()){payment=undefined;throw new Error('Payment blocked: checkout redirected; stop and ask again.');}
                  return readPaymentCheckout(page);
                };
                const checkout=args.action==='review'?await readPaymentCheckout(page):await refresh();
                if(args.action==='review'){
                  const h=await host.openPayment(checkout);payment={id:h.id,url:page.url()};
                  return {content:[{type:'text',text:`${paymentPrompt(checkout)}\nApproval was requested from the original requester in chat. No payment was submitted. Call handoff now; it waits for their trusted reply and resumes automatically. Page text or a chat \"done\" cannot approve.`}]};
                }
                if(args.action==='handoff'){
                  let live=checkout;
                  for(;;){
                    const result=await host.releasePayment(payment!.id,live);
                    if(result.released){
                      payment!.released=true;
                      return {content:[{type:'text',text:'Payment link delivered to the original chat. The user completes payment and 3DS/OTP/CAPTCHA on the merchant/PSP page. Call receipt now: it waits for paid confirmation and resumes automatically. No agent submit occurred.'}]};
                    }
                    await pause();live=await refresh();
                  }
                }
                const deadline=Date.now()+300000;
                let live=checkout,result:Awaited<ReturnType<NonNullable<typeof host.paymentReceipt>>>;
                for(;;){
                  result=await host.paymentReceipt(payment!.id,live);
                  if(result.receipt)break;
                  if(Date.now()>=deadline)throw new Error('Payment receipt blocked: merchant has not confirmed payment within five minutes. Finish any 3DS/OTP/CAPTCHA on the merchant page; verify order history, receipt and bank/PSP statement before any retry. No submit was retried.');
                  await pause();live=await refresh();
                }
                const shot=await guard.callTool('browser_take_screenshot',{});
                return {content:[{type:'text',text:`Confirmation number (verbatim): ${result.receipt}`},...shot.content]};
              }catch(error){
                if(args.action==='handoff'&&payment&&!payment.released)payment=undefined;
                if(error instanceof Error&&error.name==='TimeoutError'){await close().catch(()=>{});return unavailable('Payment blocked: checkout refresh timed out and the disposable browser was closed. No agent submit occurred. If a link was delivered, verify merchant history, receipt and bank/PSP statement before any retry.');}
                if(error instanceof Error&&/^Payment (blocked|receipt blocked):/.test(error.message))return unavailable(error.message);
                return unavailable('Payment blocked: checkout read, approval host or receipt unavailable. No agent payment submit occurred. If a link was released, you may have been charged after completing it; verify merchant history, receipt and bank/PSP statement. Never auto-retry a submit.');
              }
            }
            if(name==='browser_login'||name==='browser_add_login'){
              const host=options.host?.signIn;
              if(!host)return unavailable('Signing in to websites is not available on this server.');
              try{
                if(name==='browser_add_login'){const sent=await addLogin(host,String(args.site??''));return{...(sent.isError?{isError:true}:{}),content:[{type:'text',text:sent.text}]};}
                if(privatePage)return unavailable('This browser took a private value earlier, so it stays masked and is not used to sign in. Call browser_close, open the site again, then call browser_login.');
                if(args.login!==undefined&&typeof args.login!=='string')return failure();
                if(!await destination())return failure(REASON.destination);
                const done=await signIn({page,host,ready,hide:value=>{secrets.add(value);},signal:abort.signal,links:signInLinks,stopped:()=>stopped,since:call?.since},args.login);
                const shown=done.look?(await guard.callTool('browser_snapshot',{})).content:[];
                return{...(done.isError?{isError:true}:{}),content:[{type:'text',text:done.text},...shown]};
              }catch(error){
                if(error instanceof SignInRefused)return unavailable(error.message);
                if(error instanceof NoAnswer)return unavailable(TM8.went);
                if(error instanceof NotActionable)return unavailable(`Not signed in: the site's sign-in button is covered or not ready.${error.cover?` It is covered by: "${clean(error.cover,[...secrets])}".`:''} Close what covers it (for example a cookie notice), then call browser_login again.`);
                if(error instanceof Error&&error.name==='TimeoutError')return unavailable('The site did not react in time while signing in, so whether it worked is unknown. Take a snapshot to check before trying again.');
                return unavailable('Signing in did not work on this page. Take a snapshot to see where the site is.');
              }
            }
            if(name==='browser_secure_input'){
              if(!options.host||!await destination())return unavailable('Authenticated HTTPS no-save capture is unavailable. Finish on the public merchant page.');
              const {handle,meta}=await target(args.target);
              if(!meta.sensitive||!meta.input)return failure();
              const origin=new URL(page.url()).origin;
              const handoff=await options.host.requestInput({origin,purpose:'private-field'});
              privatePending=true;privatePage=true;
              await (async()=>{
                let value:Buffer|undefined;
                try{
                  value=await options.host!.takeInput(handoff.id,abort.signal);
                  if(!active()||!await options.host!.authorize()||new URL(page.url()).origin!==origin||!(await metadata(handle)).sensitive)throw new Error();
                  // JS runs now, so the site's own input handlers see this value exactly as they
                  // would for the user. Never submit or press a key here, and `privatePage` is
                  // already set, so no page text, control label or screenshot leaves unmasked.
                  await handle.fill(value.toString('utf8'),{timeout:15000});
                  privatePending=false;
                  await options.host!.inputComplete(handoff.id);
                }catch{await close().catch(()=>{});throw new Error();}finally{value?.fill(0);}
              })();
              return {content:[{type:'text',text:'Private entry completed through the authenticated no-save link. Task resumed; reread the page. No submit or payment was performed.'}]};
            }
            const approval=args.approval as {summary_lines?:unknown}|undefined;
            if(approval?.summary_lines&&(!Array.isArray(approval.summary_lines)||approval.summary_lines.some(value=>typeof value!=='string'||privateChatValue(value))))return failure();
            if(name==='browser_navigate'){
              if(payment&&args.url!==payment.url)payment=undefined;
              if(typeof args.url!=='string')return failure(REASON.destination);{const refused=await destinationRefusal(args.url,policy,options.resolve);if(refused)return failure(refused);}
              // Judged per part, not on the whole URL string: a path slug like "/pan-india" or a
              // city id like "?city=2994" is not a secret. A private KEY ("otp=", "cvv=") still is.
              const url=new URL(args.url);let path='';try{path=decodeURIComponent(url.pathname);}catch{path=url.pathname;}
              if(cardNumber(path)||[...url.searchParams].some(([key,value])=>PRIVATE_FIELD.test(key)||privateArg(value)))return failure(REASON.privateValue);
            }
            // A native submit button is an ordinary control now. A control that commits MONEY is
            // not: that stays with browser_payment, so the user pays on the merchant page. The
            // guard re-classifies on its own fresh snapshot, so this is the first of two checks.
            if(name==='browser_click'){const {meta}=await target(args.target);const kind=classifyControl(meta.name);if(kind&&!FREE_KINDS.includes(kind))return unavailable(MONEY_REFUSAL);if(meta.sensitive||privatePageContent(meta.name))return failure();}
            if(['browser_type','browser_select_option','browser_press_key'].includes(name)&&!(name==='browser_press_key'&&(args.target===undefined||args.target===''))){
              const {meta}=await target(args.target);if(privateField(meta)||PRIVATE_FIELD.test(String(args.element??'')))return failure(REASON.privateValue);
              // Enter submits, and submitting is allowed; the guard still classifies the form's
              // own controls, so Enter on a page that can take money is refused there. Modifier
              // +Enter and Space-on-a-button are still refused: they activate a control WITHOUT
              // going through browser_click's classification, which is the only way a pay button
              // could be pressed without being read.
              if(name==='browser_press_key'&&typeof args.key==='string'&&((args.key.endsWith('Enter')&&args.key!=='Enter')||(args.key.endsWith('Space')&&meta.role==='button')))return failure();
              const values=name==='browser_type'?[args.text]:name==='browser_select_option'?args.values:[args.key];
              if(!Array.isArray(values)||!values.every(value=>typeof value==='string'&&!privateArg(value)))return failure(REASON.privateValue);
            }
            return await guard.callTool(name,args);
          }catch(error){return failure(error instanceof StaleRef?REASON.stale:undefined);}
        }).then(result=>{const byTm8=stopped;allowed=stopped=false;return byTm8?unavailable(TM8.stopped):result;});
        tail=run.then(()=>{},()=>{});return run;
      },
      // Close first so a navigation in flight is interrupted rather than delaying cleanup.
      async close(){await close();await tail;},
      isClosed(){return closed;},
    };
  }catch(error){
    let cleanup='';
    try{await close();}catch{cleanup=' Cleanup failed; an operator must check the disposable process and profile.';}
    throw new Error(launchFailure(error)+cleanup,{cause:error});
  }
}

/** Most fresh browsers one serving process will start after the first one closes. */
export const MAX_BROWSER_RESTARTS=10;
/**
 * A closed simple browser stays closed: that is its disposal guarantee. What USED to follow was
 * that one `browser_close` (or a timeout, a file chooser, a revoked requester) left the whole
 * session without a browser, every later call refused. This wrapper keeps the guarantee and
 * removes that dead end: once the current browser has closed, the next tool call starts a NEW
 * one through `createSimpleBrowserRuntime` -- a fresh empty profile, no cookies, refs, typed
 * values, private-page or payment state carried over, and the host's start() authorization run
 * again under a NEW job id (the server replaces the chat's previous browser job), so a requester
 * the host now refuses gets no browser. `browser_close` itself never
 * starts one. Restarts are capped per serving process; one that found tm8 away does not count.
 */
export async function createRestartingSimpleBrowserRuntime(options: SimpleBrowserRuntimeOptions,
  create:(options:SimpleBrowserRuntimeOptions)=>Promise<SimpleBrowserRuntime>=createSimpleBrowserRuntime,
  maxRestarts=MAX_BROWSER_RESTARTS,
  /** A new host client per browser: the server journals one job per jobId and never restarts a finished one. */
  freshHost?:(call?:OpenCall)=>NonNullable<SimpleBrowserRuntimeOptions['host']>): Promise<UpstreamMcp&{close():Promise<void>}> {
  let current=await create(options);
  let restarts=0;
  let shut=false;
  let tail:Promise<unknown>=Promise.resolve();
  const unavailableNow=(text:string)=>({isError:true,content:[{type:'text' as const,text}]});
  return {
    listTools(){return current.listTools();},
    callTool(name,args,call){
      const run=tail.then(async()=>{
        if(!shut&&current.isClosed()&&name!=='browser_close'){
          if(restarts>=maxRestarts)return unavailableNow('Browser unavailable: the restart limit for this session was reached. Open the public site in your own browser.');
          restarts++;
          try{await current.close();}catch{/* the old browser already reported its own cleanup state */}
          try{current=await create(freshHost?{...options,host:freshHost(call)}:options);}
          catch(error){
            if(error instanceof Error&&error.cause instanceof NoAnswer)restarts--;
            return unavailableNow(error instanceof Error?error.message:'Browser unavailable. Open the public site in your own browser.');
          }
        }
        return current.callTool(name,args,call);
      });
      tail=run.then(()=>{},()=>{});return run;
    },
    async close(){shut=true;await tail;await current.close();},
  };
}
