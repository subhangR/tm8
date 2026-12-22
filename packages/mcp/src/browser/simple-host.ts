import { randomUUID } from 'node:crypto';
import type {PaymentCheckout} from '@tm8/contract';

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
  authorize(): Promise<boolean>;
  finish(): Promise<void>;
  requestInput(input: { origin: string; purpose: 'private-field' }): Promise<{ id: string; url: string }>;
  takeInput(id: string, signal: AbortSignal): Promise<Buffer>;
  inputComplete(id: string): Promise<void>;
}

/** Loopback server transport, authenticated by the launch boundary's existing runtime grant. */
export function simpleBrowserHost(env: NodeJS.ProcessEnv): SimpleBrowserHost {
  if(!env.TM8_BROWSER_HOST_URL)throw new Error('Browser requester/restart host is unavailable');
  const base=new URL(env.TM8_BROWSER_HOST_URL);
  if(base.protocol!=='http:'||base.hostname!=='127.0.0.1'||!base.port||base.username||base.password||base.pathname!=='/'||base.search||base.hash||!env.TM8_BROWSER_HOST_TOKEN)throw new Error('Browser requester/restart host is unavailable');
  const token=env.TM8_BROWSER_HOST_TOKEN;
  const jobId=randomUUID();
  async function call(operation:string,input:Record<string,unknown>={},signal?:AbortSignal):Promise<any>{
    const response=await fetch(new URL('/v2/browser-simple',base),{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body:JSON.stringify({operation,jobId,...input}),redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(15000)]):AbortSignal.timeout(15000)});
    if(!response.ok){const body=await response.json().catch(()=>null) as {error?:unknown}|null;throw new Error(typeof body?.error==='string'&&/^Payment (blocked|receipt blocked):/.test(body.error)?body.error:'Browser host refused or unavailable');}
    return response.json();
  }
  /** The sign-in operations answer a refusal in the body, with a reason the agent can act on. */
  async function ask(operation:string,input:Record<string,unknown>,signal?:AbortSignal):Promise<any>{
    const answer=await call(operation,input,signal);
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
    async finish(useId,outcome){await ask('login-finish',{id:useId,outcome});},
  };
  return {
    signIn,
    openPayment:checkout=>call('payment-open',{checkout}),
    releasePayment:(id,checkout)=>call('payment-release',{id,checkout}),
    paymentReceipt:(id,checkout)=>call('payment-receipt',{id,checkout}),
    async start(){await call('start');},
    async authorize(){try{return (await call('authorize')).ok===true;}catch{return false;}},
    async finish(){await call('finish');},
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
