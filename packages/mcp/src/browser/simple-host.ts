import { randomUUID } from 'node:crypto';
import type {PaymentCheckout} from '@tm8/contract';

/** Host-only capabilities. No secret value or identity assertion is accepted from MCP arguments. */
export interface SimpleBrowserHost {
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
  return {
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
