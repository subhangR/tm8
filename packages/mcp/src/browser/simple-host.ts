import { randomUUID } from 'node:crypto';
import type {PaymentCheckout} from '@tm8/contract';
import { NoAnswer, patienceMs, postToTm8, type OpenCall } from '../patient.js';

/**
 * What tm8 may be asked a second time when no answer came back. The others send somebody a link, use up a login or a
 * value, or release a payment: whether they were done, nobody can say then, and they are not sent again.
 */
const TWICE:ReadonlySet<string>=new Set(['start','authorize','login-find','login-wait','login-code','login-finish']);

/** One sign-in's worth of a login. `useId` is absent for one the person gave for this time only. */
export interface SignInLogin { useId?: string; username: string; password: string; hasCodeKey: boolean }
/** A fixed sentence from the server that the agent may be shown. */
export class SignInRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'SignInRefused'; }
}
/** Saved logins, for sign-in.ts. A site is always `loginSite`'s form of the page's own address. */
export interface SignInHost {
  /** `askedBy: 'member'`: someone else in the space asked last, so only logins shared with it are listed. */
  find(site: string): Promise<{ logins: Array<{ id: string; label: string; username: string; mine: boolean }>; askedBy: 'launcher' | 'member'; canAsk: boolean; addAt: string | null }>;
  open(id: string, site: string): Promise<SignInLogin>;
  /** Sends the person a one-time link in their chat. */
  ask(site: string, kind: 'login' | 'code'): Promise<{ id: string; minutes: number }>;
  /** Their answer, or null when `ms` passed without one. Refuses once the link has run out. */
  wait(id: string, signal: AbortSignal, ms: number): Promise<{ login: SignInLogin } | { code: string } | null>;
  code(useId: string): Promise<string>;
  finish(useId: string, outcome: 'signed_in' | 'not_signed_in' | 'needs_code' | 'refused'): Promise<void>;
}

/** Host-only capabilities. No secret value or identity assertion is accepted from MCP arguments. */
export interface SimpleBrowserHost {
  /** Absent: this host has no saved logins, and the sign-in tools say so. */
  signIn?: SignInHost;
  openPayment?(checkout:PaymentCheckout):Promise<{id:string}>;
  releasePayment?(id:string,checkout:PaymentCheckout):Promise<{pending?:boolean;released?:boolean}>;
  paymentReceipt?(id:string,checkout:PaymentCheckout):Promise<{pending?:boolean;challenge?:boolean;receipt?:string}>;
  start(): Promise<void>;
  /**
   * May the browser go on? Each call of the agent asks this first, and whatever it asks after that waits for tm8
   * together with this, once (`OpenCall`). Without a call it is a page that asks: that does not wait, or the action it
   * belongs to would run out of time. Throws `NoAnswer` when tm8 is away: that is no "no".
   */
  authorize(call?: OpenCall): Promise<boolean>;
  /** It is over, whether tm8 is there to hear it or not. The next browser of this session takes its place in the journal. */
  finish(): Promise<void>;
  requestInput(input: { origin: string; purpose: 'private-field' }): Promise<{ id: string; url: string }>;
  takeInput(id: string, signal: AbortSignal): Promise<Buffer>;
  inputComplete(id: string): Promise<void>;
}

/** Loopback server transport, authenticated by the launch boundary's existing runtime grant. `starts`: the call of the agent that has this browser started. */
export function simpleBrowserHost(env: NodeJS.ProcessEnv, starts?: OpenCall): SimpleBrowserHost {
  if(!env.TM8_BROWSER_HOST_URL)throw new Error('Browser requester/restart host is unavailable');
  const base=new URL(env.TM8_BROWSER_HOST_URL);
  if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||!base.port||base.username||base.password||base.pathname!=='/'||base.search||base.hash||!env.TM8_BROWSER_HOST_TOKEN)throw new Error('Browser requester/restart host is unavailable');
  const token=env.TM8_BROWSER_HOST_TOKEN;
  const jobId=randomUUID();
  /** The call of the agent that all this is asked for. There is one at a time. */
  let current:Pick<OpenCall,'until'>&Partial<OpenCall>=starts??{until:Date.now()+patienceMs(env)};
  async function post(operation:string,input:Record<string,unknown>,until:number,signal?:AbortSignal):Promise<any>{
    const {status,text}=await postToTm8(new URL('/v2/browser-simple',base),{headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({operation,jobId,...input}),redirect:'error'},
      {until,timeoutMs:15000,twice:TWICE.has(operation),signal});
    if(status>=200&&status<=299)return JSON.parse(text);
    let error:unknown;try{error=(JSON.parse(text) as {error?:unknown}|null)?.error;}catch{/* it said nothing */}
    throw new Error(typeof error==='string'&&/^Payment (blocked|receipt blocked):/.test(error)?error:'Browser host refused or unavailable');
  }
  const call=(operation:string,input:Record<string,unknown>={},signal?:AbortSignal)=>post(operation,input,current.until,signal);
  /**
   * The sign-in operations answer a refusal in the body, with a reason the agent can act on. Once the agent waits no
   * longer nothing more of a sign-in begins: it may have asked for the same again.
   */
  async function ask(operation:string,input:Record<string,unknown>,signal?:AbortSignal):Promise<any>{
    const signals=[signal,current.givenUp].filter(one=>one!==undefined);
    const answer=await call(operation,input,signals.length?AbortSignal.any(signals):undefined);
    if(answer.refused)throw new SignInRefused(String(answer.refused.code),String(answer.refused.message));
    return answer;
  }
  const signIn:SignInHost={
    find:site=>ask('login-find',{site}),
    open:async(id,site)=>(await ask('login-open',{id,site})).login,
    ask:(site,kind)=>ask('login-ask',{site,kind}),
    async wait(id,signal,ms){
      for(const until=Date.now()+ms;;){
        const answer=await ask('login-wait',{id},signal);
        if(!answer.pending)return answer;
        if(signal.aborted)throw new Error('Browser closed');
        if(Date.now()>=until)return null;
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    },
    code:async useId=>(await ask('login-code',{id:useId})).code,
    async finish(useId,outcome){await call('login-finish',{id:useId,outcome});},
  };
  return {
    signIn,
    openPayment:checkout=>call('payment-open',{checkout}),
    releasePayment:(id,checkout)=>call('payment-release',{id,checkout}),
    paymentReceipt:(id,checkout)=>call('payment-receipt',{id,checkout}),
    async start(){await call('start',{},current.givenUp);},
    async authorize(asks){
      if(asks)current=asks;
      try{return (await post('authorize',{},asks?.until??0,asks?.givenUp)).ok===true;}catch(error){if(error instanceof NoAnswer)throw error;return false;}
    },
    async finish(){try{await post('finish',{},0);}catch(error){if(!(error instanceof NoAnswer))throw error;}},
    requestInput:input=>call('input-open',input),
    async takeInput(id,signal){
      for(;;){
        const result=await call('input-take',{id},signal);
        if(typeof result.value==='string')return Buffer.from(result.value,'utf8');
        await new Promise<void>((resolve,reject)=>{
          if(signal.aborted)return reject(new Error('Browser closed'));
          const abort=()=>{clearTimeout(timer);reject(new Error('Browser closed'));};
          const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},500);
          signal.addEventListener('abort',abort,{once:true});
        });
      }
    },
    async inputComplete(id){await call('input-complete',{id});},
  };
}
