/** Separate raw private-input transport: never use the catalog JSON/audit/message path. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { IdentityResolver, RequestIdentity } from '../http/types.js';
import { readRawBody, readJsonBody } from '../http/body.js';
import { BrowserSimpleService, type BrowserJobBinding } from './simple-service.js';
export interface SimpleBrowserRouteOptions {
  service:BrowserSimpleService; resolveIdentity:IdentityResolver; captureOrigin?:string;
  /** Resolve from authenticated current inbound turn. Never trust a caller's chat/member/owner. */
  binding(identity:RequestIdentity,jobId:string):Promise<BrowserJobBinding|null>;
}
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
/**
 * What a SESSION-scoped job may do: look at pages, and nothing that needs a
 * human. Payment handoff and private no-save entry both work by messaging the
 * requester on their WhatsApp bridge and waiting for them to act; a spawned
 * worker has no requester chat, so there is no one to approve, no one to type
 * the secret, and no one to warn afterwards. Refusing here, on the binding's
 * own shape, keeps that explicit instead of leaving it to a `!b.bridgeId`
 * throw deeper in the service.
 */
const SESSION_SCOPED_OPERATIONS=new Set(['start','authorize','finish']);
const headers={ 'cache-control':'no-store, max-age=0', 'pragma':'no-cache', 'referrer-policy':'no-referrer', 'x-content-type-options':'nosniff', 'content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'" };
// Capability lives in the fragment, then is removed from browser history. Identity is the existing HttpOnly session cookie.
const page=`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Private browser entry</title><h1>Private browser entry</h1><p>Sign in to sadhan in another tab as the person who requested this task. Enter only the requested value. This one-time entry is not saved to chat or the task log.</p><form autocomplete="off"><label>Private value <input id="value" type="password" autocomplete="off" required maxlength="4096"></label><button>Use once and resume</button></form><p id="status" role="status"></p><script>const id=location.hash.slice(1);history.replaceState(null,'','/browser-input');document.querySelector('form').onsubmit=async e=>{e.preventDefault();const input=document.getElementById('value'),status=document.getElementById('status');const value=input.value;input.value='';try{const r=await fetch('/browser-input/submit',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-tm8-client':'browser-private-entry'},body:JSON.stringify({id,value}),cache:'no-store',redirect:'error'});status.textContent=r.ok?'Entry sent. Your browser task resumes automatically. Close this tab.':'Entry refused or expired. Sign in as the requester and ask for a new link.';if(r.ok)document.querySelector('form').remove();}catch{status.textContent='Entry unavailable. Ask for a new link.'}};</script>`;
export function createSimpleBrowserRoute(d:SimpleBrowserRouteOptions){
  return async(req:IncomingMessage,res:ServerResponse):Promise<boolean>=>{
    const path=new URL(req.url??'/','http://local.invalid').pathname;
    if(!['/v2/browser-simple','/browser-input','/browser-input/submit'].includes(path))return false;
    const send=(status:number,value:unknown)=>{res.writeHead(status,{...headers,'content-type':'application/json'});res.end(JSON.stringify(value));};
    try{
      if(path==='/browser-input'&&req.method==='GET'){
        if(!d.captureOrigin)return send(503,{error:'Secure capture unavailable'}),true;
        res.writeHead(200,{...headers,'content-type':'text/html; charset=utf-8'});res.end(page);return true;
      }
      if(req.method!=='POST')return send(405,{error:'Method unavailable'}),true;
      const identity=await d.resolveIdentity(req.headers,{remoteAddress:req.socket.remoteAddress,disableAutoOwner:true});
      if(identity.kind!=='bearer'||!identity.identityId||identity.viaLinkId)return send(403,{error:'Authenticated requester required'}),true;
      if(path==='/browser-input/submit'){
        if(!d.captureOrigin||req.headers.origin!==d.captureOrigin||(identity.authKind!=='browser'||identity.apiScope==='read'))return send(403,{error:'Authenticated requester required'}),true;
        let raw:Buffer|undefined;
        try{
          raw=await readRawBody(req,8192);const input=JSON.parse(raw.toString('utf8')) as Record<string,unknown>;
          if(typeof input.id!=='string'||!/^[-_A-Za-z0-9]{43}$/.test(input.id)||typeof input.value!=='string')throw new Error();
          await d.service.submit(input.id,identity.identityId,input.value,identity.sessionSpaceId);
          input.value='';send(200,{ok:true});
        }finally{raw?.fill(0);}
        return true;
      }
      // `agent_runtime` is a chat turn; `agent` is a spawned work session. Both are
      // agents acting for a human, and neither is trusted here: the binding resolver
      // below still has to find a live requester (a running chat turn, or a live work
      // session) before any job exists. A read-scoped credential never browses.
      if((identity.authKind!=='agent_runtime'&&identity.authKind!=='agent')||identity.apiScope==='read')return send(403,{error:'Runtime required'}),true;
      const {value}=await readJsonBody(req,8192);const input=value as Record<string,unknown>;
      if(!input||typeof input.jobId!=='string'||!UUID.test(input.jobId))throw new Error();
      const teardown=input.operation==='finish'&&identity.identityId;
      const binding=teardown&&identity.runtimeChatId?d.service.bindingForRuntime(input.jobId,identity.identityId!,identity.runtimeChatId)
        :teardown&&identity.workSessionId?d.service.bindingForSession(input.jobId,identity.identityId!,identity.workSessionId)
        :await d.binding(identity,input.jobId);if(!binding)throw new Error();
      if(!binding.chatId&&!SESSION_SCOPED_OPERATIONS.has(String(input.operation)))
        return send(403,{error:'Browser payment and private entry need a requester chat; this is a spawned session'}),true;
      if(input.operation==='start'){await d.service.start(binding);send(200,{ok:true});}
      else if(input.operation==='finish'){await d.service.finish(binding);send(200,{ok:true});}
      else if(input.operation==='authorize')send(200,{ok:await d.service.allowed(binding)});
      else if(input.operation==='payment-open')send(200,await d.service.openPayment(binding,input.checkout));
      else if(input.operation==='payment-release'&&typeof input.id==='string')send(200,await d.service.releasePayment(binding,input.id,input.checkout));
      else if(input.operation==='payment-receipt'&&typeof input.id==='string')send(200,await d.service.paymentReceipt(binding,input.id,input.checkout));
      else if(input.operation==='input-open'&&typeof input.origin==='string'&&input.purpose==='private-field')send(200,await d.service.openInput(binding,input.origin));
      else if(input.operation==='input-take'&&typeof input.id==='string'){
        const secret=await d.service.takeInput(binding,input.id);
        try{send(200,secret?{value:secret.toString('utf8')}:{pending:true});}finally{secret?.fill(0);}
      }
      else if(input.operation==='input-complete'&&typeof input.id==='string'){await d.service.inputComplete(binding,input.id);send(200,{ok:true});}
      else throw new Error();
    }catch(error){const message=error instanceof Error&&/^Payment (blocked|receipt blocked):/.test(error.message)?error.message:'Browser requester, input or session unavailable';if(!res.headersSent)send(403,{error:message});else res.destroy();}
    return true;
  };
}
